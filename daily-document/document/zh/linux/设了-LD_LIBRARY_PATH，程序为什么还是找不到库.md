> 原文链接：[设了 LD_LIBRARY_PATH，程序为什么还是找不到库 - 码日新 · 每日文章](https://daily.xplanc.org/zh/linux/设了-LD_LIBRARY_PATH，程序为什么还是找不到库.md)

---

# 设了 LD_LIBRARY_PATH，程序为什么还是找不到库

编译的时候一切正常，`gcc main.c -L/opt/foo/lib -lfoo` 通过，二进制也生成了。换到另一台机器上运行，却只得到一行：

```bash
$ ./app
./app: error while loading shared libraries: libfoo.so.1: cannot open shared object file: No such file or directory
```

于是你很自然地补上一句 `export LD_LIBRARY_PATH=/opt/foo/lib`，再运行——还是同一行报错。库明明在那儿，`ls` 得到的结果也对，问题出在一个常见的误解上：**加载共享库的不是你的 shell，也不是编译器，而是动态链接器（`ld.so`），它有一整套自己的规则。**

## 编译期和运行期是两套东西

先把两个阶段分开：

| 阶段 | 谁在工作 | 用什么找库 |
| --- | --- | --- |
| 编译/链接 | `ld`（链接器） | `-L` 指定的目录、`-l` 指定的库名 |
| 运行 | `ld.so`（动态链接器） | RPATH/RUNPATH、`LD_LIBRARY_PATH`、`ld.so.cache`、默认目录 |

`-L/opt/foo/lib` 只影响链接那一刻，它不会被写进二进制里（除非你用 `-Wl,-rpath` 显式固化）。所以“编译能过”完全不能说明“运行能找到”。

真正被写进二进制的是 `DT_NEEDED` 字段，里面通常只有库的 **soname**，比如 `libfoo.so.1`，不带任何路径。运行时的任务就是：拿着这个名字，按固定顺序去各个地方找。

## 动态链接器真正的搜索顺序

`man ld.so` 里写得很清楚，简化后是这样：

1. `DT_RPATH`（仅当二进制没有 `DT_RUNPATH` 时）
2. `LD_LIBRARY_PATH` 环境变量（安全执行模式下跳过）
3. `DT_RUNPATH`
4. `/etc/ld.so.cache`
5. `/lib`、`/usr/lib` 等默认目录（64 位系统上是 `lib64` 变体）

注意第 1 条和第 3 条：`RPATH` 和 `RUNPATH` 看着像同一个东西，位置却一个在 `LD_LIBRARY_PATH` 之前、一个在之后。这就是很多人“设了变量却没反应”的根源。

想直接看它到底找了哪些目录，不要靠猜：

```bash
LD_DEBUG=libs ./app 2>&1 | head -40
```

输出里会逐条打印 `trying file=/opt/foo/lib/libfoo.so.1` 这样的行，顺序一目了然。

## 坑一：变量没有真正传进去

最常见也最容易被忽略的一条。下面三种写法只有后两种有效：

```bash
LD_LIBRARY_PATH=/opt/foo/lib          # 只是给当前 shell 设了个变量，没导出
export LD_LIBRARY_PATH=/opt/foo/lib   # 有效
LD_LIBRARY_PATH=/opt/foo/lib ./app    # 有效，只作用于这一个进程
```

还有脚本场景：`systemd` 服务、`cron` 任务、`docker exec` 都不会继承你登录 shell 里的变量。给 systemd 单元要写在 `Environment=` 里：

```ini
[Service]
Environment=LD_LIBRARY_PATH=/opt/foo/lib
ExecStart=/opt/foo/bin/app
```

## 坑二：sudo 和 setuid 会把变量拿走

`sudo` 默认 `env_reset`，会把 `LD_*` 这类危险变量清掉。这不是 bug，而是安全设计：否则任何能执行 `sudo` 的人都可以用自己写的 `libc.so.6` 顶替系统的。

```bash
$ sudo LD_LIBRARY_PATH=/opt/foo/lib ./app     # 大概率无效
$ sudo -E ./app                                # 需要 env_keep 里允许 LD_*
```

同理，带 setuid 位的程序在 **安全执行模式** 下会直接忽略 `LD_LIBRARY_PATH`。这种场景只能靠 RPATH、`/etc/ld.so.conf.d/` 或把库装到默认目录来解决。

## 坑三：RPATH 排在 LD_LIBRARY_PATH 前面

这是最隐蔽的一个。检查二进制里到底有什么：

```bash
$ readelf -d ./app | grep -E 'RPATH|RUNPATH|NEEDED'
 0x0000000000000001 (NEEDED)   Shared library: [libfoo.so.1]
 0x000000000000000f (RPATH)    Library rpath: [/usr/local/lib]
```

看到 `RPATH`（而不是 `RUNPATH`），就意味着 `/usr/local/lib` 会在 `LD_LIBRARY_PATH` **之前**被搜索。于是 `/usr/local/lib` 下那个旧版本的 `libfoo.so.1` 永远先被选中，你把环境变量指到天涯海角也没用。

为什么会生成 `RPATH`？因为 `--enable-new-dtags` 不是所有工具链的默认值，一些较老的发行版打包的 binutils 生成的就是老式 `DT_RPATH`。链接时显式要求新式标签即可：

```bash
gcc main.c -L/opt/foo/lib -lfoo -Wl,--enable-new-dtags -Wl,-rpath,'$ORIGIN/../lib'
```

`$ORIGIN` 表示“二进制自身所在目录”，这样整套程序可以整体搬走而不用改路径。想改造已经编译好的二进制，用 `patchelf`：

```bash
patchelf --set-rpath '$ORIGIN/../lib' ./app
patchelf --force-rpath --set-rpath /opt/foo/lib ./app   # 强制写成老式 RPATH
```

## 坑四：改了配置却没刷新缓存

`/etc/ld.so.cache` 是搜索顺序里的第 4 步，它由 `ldconfig` 生成。往 `/etc/ld.so.conf.d/` 里加了目录却不跑 `ldconfig`，等于没加：

```bash
echo /opt/foo/lib | sudo tee /etc/ld.so.conf.d/foo.conf
sudo ldconfig
ldconfig -p | grep libfoo
```

`ldconfig -p` 打印的是缓存内容，能立刻确认“系统认为这个库在哪”。如果这里显示的路径是旧的，那问题就在缓存，不在你的环境变量。

## 坑五：名字对不上，库在也白搭

`DT_NEEDED` 里是 soname，而目录里可能只有带完整版本号的文件：

```bash
$ ls /opt/foo/lib
libfoo.so.1.2.3
$ readelf -d /opt/foo/lib/libfoo.so.1.2.3 | grep SONAME
 0x000000000000000e (SONAME)  Library soname: [libfoo.so.1]
```

动态链接器要找的是 `libfoo.so.1`，它不会自动把 `libfoo.so.1.2.3` 当成同一个东西。正规做法是让 `ldconfig` 建链接（它认得 soname），临时救急可以手工补：

```bash
ln -s libfoo.so.1.2.3 /opt/foo/lib/libfoo.so.1
```

顺带一提，`libfoo.so`（不带版本号）只在链接期用，运行时根本不需要它。所以“只有 `.so` 没有 `.so.1`”同样会失败。

## 一次按顺序的排查

把上面的东西收拢成一套动作，遇到 `cannot open shared object file` 就照着走：

```bash
# 1. 看它到底需要什么名字
readelf -d ./app | grep NEEDED

# 2. 看它自己带了什么路径，以及是老式 RPATH 还是新式 RUNPATH
readelf -d ./app | grep -E 'RPATH|RUNPATH'

# 3. 看动态链接器实际的搜索过程
LD_DEBUG=libs ./app 2>&1 | grep -i 'trying file\|search path'

# 4. 看缓存里这个名字指向哪
ldconfig -p | grep libfoo

# 5. 看真实打开的文件（最可靠，绕过所有推断）
strace -f -e trace=openat ./app 2>&1 | grep '\.so'
```

第 5 步尤其值得记住：`ldd` 的输出有时会误导人（它靠环境变量模拟加载，对 setuid 程序不可信，甚至可能执行不安全的二进制），而 `strace` 看到的是内核层面真实的 `openat` 调用。

## 结论

遇到这类问题，不要先怀疑 `LD_LIBRARY_PATH` 写错了。它只是一个搜索项，前面可能还排着 `RPATH`，后面可能挂着一个过期的缓存，中途还可能被 `sudo` 或 setuid 清掉，最后还可能因为 soname 和文件名不匹配而落空。

**先确认二进制自己想要什么名字、自己带了什么路径，再确认链接器按什么顺序找，最后才轮到调环境变量。** 顺序搞反了，就容易陷入反复修改却没效果的循环。

长期来看，与其依赖环境变量，不如在构建时用 `$ORIGIN` 把相对路径固化进 `RUNPATH`：程序搬到哪都能跑，也不怕谁在登录脚本里改了一个全局变量。

## 相关文章

- [Linux 磁盘空间突然满了怎么办：从 df 到 inode 的排查](https://daily.xplanc.org/zh/linux/Linux-磁盘空间突然满了怎么办：从-df-到-inode-的排查.md)
- [程序崩了，core 文件却不见了](https://daily.xplanc.org/zh/linux/程序崩了，core-文件却不见了.md)
- [Linux 内存去哪了：一次 OOM Killer 排查实录](https://daily.xplanc.org/zh/linux/Linux-内存去哪了：一次-OOM-Killer-排查实录.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
