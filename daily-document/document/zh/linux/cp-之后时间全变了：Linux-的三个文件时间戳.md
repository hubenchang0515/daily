> 原文链接：[cp 之后时间全变了：Linux 的三个文件时间戳 - 码日新 · 每日文章](https://daily.xplanc.org/zh/linux/cp-之后时间全变了：Linux-的三个文件时间戳.md)

---

# cp 之后时间全变了：Linux 的三个文件时间戳

把一个文件从 A 目录复制到 B 目录，内容一模一样，`ls -l` 显示的时间却变成了现在。用 `find -mtime` 写的清理脚本因此漏掉文件，`rsync` 每次都在重复传输，`tar` 解开备份后 `make` 又把整个项目重编了一遍。

这些问题大多不是工具坏了，而是没分清 Linux 给每个文件记的**三个时间**。

## 三个时间，各管一件事

`stat` 会把它们全部列出来：

```bash
$ stat notes.md
  File: notes.md
  Size: 1024        Blocks: 8          IO Block: 4096   regular file
Device: 10302h/66306d   Inode: 1234567     Links: 1
Access: 2026-12-20 09:12:03.418392117 +0800
Modify: 2026-12-19 22:40:11.902331004 +0800
Change: 2026-12-20 09:12:03.418392117 +0800
 Birth: 2026-12-01 10:00:00.000000000 +0800
```

| 字段 | 名称 | 什么时候变 |
| --- | --- | --- |
| `Access` | atime | 读文件内容时（受挂载选项限制） |
| `Modify` | mtime | 文件内容被写入、截断时 |
| `Change` | ctime | inode 元数据变化：权限、属主、链接数、改名 |
| `Birth` | btime | 文件创建时间，需要文件系统与内核支持 |

最容易误会的是 **ctime 不是创建时间**，它是“inode 变更时间”。所以下面这条命令不会碰 mtime，却一定会改 ctime：

```bash
$ chmod 600 notes.md
$ stat -c '%n mtime=%y ctime=%z' notes.md
notes.md mtime=2026-12-19 22:40:11.902331004 +0800 ctime=2026-12-21 10:03:55.120041332 +0800
```

同分区内 `mv` 一个文件也一样：mtime 原封不动，ctime 变成现在，因为目录项和链接关系变了。

`Birth` 不是所有组合都能看到。ext4、xfs 配合较新的内核与 coreutils 可以显示；老文件系统或某些网络文件系统会显示 `-`，这不是文件损坏。

## 为什么 atime 经常不动：relatime

按最早的语义，每读一次文件都要写一次 atime，机械盘上这意味着大量额外的元数据写入。于是内核默认改成了 `relatime`：

```bash
$ findmnt -no TARGET,OPTIONS /
/  rw,relatime,errors=remount-ro
```

`relatime` 的规则是：只有 atime 早于 mtime 或 ctime，或者距上次更新超过 24 小时，才真正更新 atime。其余读取一律不写盘。

这带来一个常见后果：**基于 atime 的清理策略不可靠**。

```bash
# 不可靠：很多文件的 atime 根本没被更新
find /var/cache -type f -atime +7 -delete
```

`noatime` 更彻底，读文件完全不更新 atime；`strictatime` 才是每次都更新。如果业务真的依赖访问时间（比如邮件 spool 的“已读”判断），要么显式 `touch -a`，要么别用 atime 做判断依据。

## cp、tar、rsync 谁保留时间

同样是“复制”，不同工具对时间的处理完全不同：

| 命令 | mtime | atime | ctime |
| --- | --- | --- | --- |
| `cp file dst` | 变成现在 | 变成现在 | 现在 |
| `cp -p file dst` | 保留 | 保留 | 现在 |
| `cp -a src dst` | 保留 | 保留 | 现在 |
| `tar -xf` | 保留归档中的值 | 通常为现在 | 现在 |
| `rsync -t` | 保留 | 不保留 | 现在 |
| `rsync -a` | 保留 | 部分保留 | 现在 |
| `scp`（不带 `-p`） | 不保留 | 不保留 | 现在 |

注意最后一列：**没有任何普通工具能设置 ctime**。ctime 只能由内核在 inode 发生变化时写入，用户态程序没有对应的系统调用。想伪造它，只能改系统时间或者直接动文件系统，这已经不属于正常运维手段了。

这也是 `rsync` 必须带 `-t` 的原因。不带 `-t` 时，目标文件的 mtime 是传输完成的时刻；下一次运行，`rsync` 用“大小 + mtime”做快速比对，发现时间不一致，于是又传一遍。文件没变，流量却每天都在跑。

```bash
# 错误：每天全量重传
rsync -r src/ backup/

# 正确：保留 mtime，增量才生效
rsync -a src/ backup/
```

反过来，如果只想同步内容、不想让时间影响判断，可以用 `--checksum`，代价是要读完两边所有文件。

## chmod 不会触发重编，touch 会

`make` 判断是否需要重建，只看依赖文件与目标文件的 mtime。所以：

- `chmod`、`chown`、改名：只改 ctime，`make` 认为没变化；
- 编辑保存：mtime 变新，触发重建；
- `touch`：即使内容没变，也会触发重建。

`git clone` 之后整个项目重新编译，也是这个原因：Git 不保存 mtime，检出时所有文件都是“现在”，于是所有目标看起来都过期了。想避免，只能靠 `ccache`、增量构建缓存，或者干脆接受第一次全量编译。

还有一个反向的坑：**mtime 在未来的文件**。从别的机器拷贝、或系统时间被拨回之后，`make` 会报：

```text
warning: Clock skew detected. Your build may be incomplete.
```

`rsync` 也会因为“源比目标新”而反复传输。修正方法很直接：

```bash
# 把未来时间拉回现在
find . -newermt 'now' -exec touch {} +
```

## find 的时间参数没你想的那么精确

`-mtime` 的单位是天，而且是向下取整：

```bash
find . -name '*.log' -mtime -1    # 24 小时内
find . -name '*.log' -mtime +1    # 48 小时以前
```

注意中间那段：修改时间在 24 到 48 小时之间的文件，既不被 `-1` 匹配，也不被 `+1` 匹配。要精确控制，用分钟或绝对时间：

```bash
find . -type f -mmin -30
find . -type f -newermt '2026-12-20 00:00:00'
find . -type f -newermt '-1 hour'
```

`-newermt` 接受 `date` 能解析的格式，比 `-mtime` 直观得多，也是排查“文件到底改没改”时更稳的写法。

## 精度问题：不是所有文件系统都记纳秒

ext4、xfs 的 mtime 精度到纳秒，但 FAT 的 mtime 只有 2 秒粒度，atime 甚至只记到天；部分 NFS 实现和旧版归档格式也会截断精度。

这会造成两类现象：

1. 在 U 盘上改两次文件，`stat` 显示的时间一样，构建工具认为“没变”；
2. 归档再解开后，mtime 被向下取整，与源文件不再相等，校验脚本报差异。

跨文件系统同步时，别用“时间完全相等”作为判断条件，用内容哈希更可靠。

## 需要可复现构建时，主动固定时间

打包、发布产物时，时间戳会让同样的输入产生不同的压缩包。GNU 工具支持用固定时间消除这个变量：

```bash
# 固定文件时间
find dist -exec touch -d @1700000000 {} +

# 固定 tar 内记录的时间，并排序保证顺序稳定
tar --sort=name --mtime='@1700000000' --owner=0 --group=0 \
    -czf dist.tar.gz dist
```

`gzip`、`zip` 等工具也识别 `SOURCE_DATE_EPOCH` 环境变量，配合使用可以让两次构建的产物逐字节一致。

## 一份排查清单

遇到“时间不对”的问题，按顺序确认：

1. `stat` 看三个时间，先分清是 atime、mtime 还是 ctime 的问题；
2. `findmnt -no OPTIONS /` 确认挂载选项，是不是 `relatime` 或 `noatime`；
3. 查工具手册里保留时间的开关：`cp -p`、`rsync -t`、`scp -p`、`tar -p`；
4. 判断逻辑是否依赖 ctime——如果是，方案本身就不成立；
5. 跨文件系统时考虑精度，别拿时间做唯一判据；
6. 构建或备份出现“反复重做”，先找 mtime 在未来的文件。

三个时间戳看起来只是 `ls -l` 里的一列，实际决定了备份是否增量、构建是否重跑、清理脚本是否漏文件。把它们的更新条件搞清楚，很多“工具不听话”的问题会自己消失。

## 相关文章

- [负载 12，CPU 却在摸鱼：读懂 Linux 的 load average](https://daily.xplanc.org/zh/linux/负载-12，CPU-却在摸鱼：读懂-Linux-的-load-average.md)
- [Linux 文件描述符泄漏排查：从 Too many open files 说起](https://daily.xplanc.org/zh/linux/Linux-文件描述符泄漏排查：从-Too-many-open-files-说起.md)
- [Linux 磁盘空间突然满了怎么办：从 df 到 inode 的排查](https://daily.xplanc.org/zh/linux/Linux-磁盘空间突然满了怎么办：从-df-到-inode-的排查.md)
- [权限看着没问题，文件却改不了：查查 lsattr](https://daily.xplanc.org/zh/linux/权限看着没问题，文件却改不了：查查-lsattr.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
