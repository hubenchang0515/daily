> 原文链接：[命令装好了，shell 却在跑旧的那份 - 码日新 · 每日文章](https://daily.xplanc.org/zh/linux/命令装好了，shell-却在跑旧的那份.md)

---

# 命令装好了，shell 却在跑旧的那份

明明把新版本装进了 `/usr/local/bin`，`python -V` 打印的还是旧数字；`ls` 看得见新文件，直接敲命令却像没装过。问题多半不在安装包，而在 shell 的命令缓存：bash、zsh 会把「命令名 → 完整路径」记进一张 hash 表，之后跳过 PATH 搜索。再叠上别名、函数和 PATH 顺序，就变成了「装了却没换」的怪事。这篇把查找顺序、缓存边界和一套固定排查动作讲清楚。

## 文件是新的，跑起来是旧的

先看一个能原样复现的场景。PATH 里 `/usr/local/bin` 本来就排在 `/usr/bin` 前面，但起初那个目录没有 `python`：

```bash
$ echo $PATH
/usr/local/bin:/usr/bin:/bin

$ python -V                 # 第一次按 PATH 找到 /usr/bin/python，顺便记进缓存
Python 3.8.10

$ ln -s python3.12 /usr/local/bin/python   # 新版本装进更靠前的目录

$ python -V
Python 3.8.10               # 还是旧路径

$ /usr/local/bin/python -V
Python 3.12.4               # 绝对路径是对的

$ hash -t python
/usr/bin/python             # 缓存里记的仍然是它
```

绝对路径是新的、简写是旧的，这是命令缓存最典型的信号。PATH 这个字符串没变，shell 就没有理由重新搜索。

## 缓存里到底存了什么

`hash` 看表，`hash -t` 看单项，`hash -r` 清空：

```bash
$ hash
hits    command
   7    /usr/bin/python
   2    /usr/bin/git

$ hash -t python
/usr/bin/python

$ hash -r
$ python -V
Python 3.12.4
```

缓存存的是路径字符串，不是文件内容，也不是 inode。所以在同一个路径上替换二进制（比如包管理器覆盖安装）通常没事；一旦「哪个目录先命中」变了，旧记录就会挡路。zsh 用户更熟悉这件事：装完新命令要 `rehash`（等价于 `hash -r`），否则敲半天都没反应。

缓存是优化，不是状态：它只属于当前 shell 进程，不会 export，也不会被子进程继承。所以「终端里是新的、脚本里是旧的」一般不是缓存的锅，而是 PATH 或登录方式不同。

## 别只盯缓存：查找顺序长这样

| 顺序 | 参与者 | 查看方式 |
| --- | --- | --- |
| 1 | 别名 alias | `alias python` |
| 2 | 函数 function | `type -t python` |
| 3 | shell 内建 | `type -t cd` |
| 4 | hash 表里的路径 | `hash -t python` |
| 5 | 按 PATH 逐目录搜索 | `type -P python` |

`type -a` 会按顺序列出所有候选，`command -v` 告诉你当前究竟会执行谁，`type -t` 只看类型。想绕过别名、函数和缓存，直接拿到 PATH 里的那个文件，用 `type -P`：

```bash
$ type -a python
python is /usr/bin/python          # 缓存命中
python is /usr/local/bin/python    # PATH 里的真实位置

$ type -P python
/usr/local/bin/python

$ "$(type -P python)" -V
Python 3.12.4
```

`which` 有历史包袱：不同实现里有的是函数、有的不认函数，别拿它当唯一依据。

## 缓存什么时候会失效

- 修改 PATH 后，shell 通常会丢掉旧记录；但安装、升级、切软链只动文件，不动 PATH，缓存继续生效。别指望它自动兜底。
- 缓存里的旧文件被删掉时，不同 shell 表现不同：有的重新搜索，有的直接报 `No such file or directory`。无论哪种，`hash -r` 都是确定的解法。
- 脚本每次新起进程，不继承交互式 shell 的缓存；脚本跑出旧版本，先比 `echo "$PATH"`。
- cron、systemd 基本不读 `~/.bashrc`、`~/.bash_profile`，这里的问题是环境不同，不是缓存没刷新（cron 的坑另有一堆，此处不展开）。

## 排查动作，按顺序敲

```bash
type -a python        # 有哪些候选，谁在前
type -t python        # alias / function / builtin / file
hash -t python        # 缓存里记的是哪条路径
command -v python     # 当前会执行谁
hash -r               # 清缓存，再跑一次
```

`hash -r` 之后还是旧的，就别再怀疑缓存了：回到 PATH、别名和函数上去看。`type -a` 的输出顺序就是 shell 的回答。

## 让它别再发生

- nvm、pyenv、asdf 这类版本切换工具会在切换后刷新缓存；自己写的 `use-xxx` 脚本，末尾补一句 `hash -r`（zsh 用 `rehash`）。
- 装完新命令立刻验证：先 `command -v` 看路径，再 `hash -r`，最后跑 `-V` 或 `--version` 确认版本。
- 脚本里用绝对路径，或拿 `type -P` 的结果执行，并对关键命令做一次版本断言。
- 调试时以 `type -a` 为准，不要只信 `which`。

缓存本身不是 bug，它省掉了每次敲命令都扫一遍 PATH 的开销；只是它把「PATH 的顺序」凝固在了某个瞬间。下次遇到「装了却没生效」，先问 shell 记的是哪条路径，再谈版本。

## 相关文章

- [Linux 的时间为什么会被拨回去](https://daily.xplanc.org/zh/linux/Linux-的时间为什么会被拨回去.md)
- [删掉的大文件，空间为什么没回来](https://daily.xplanc.org/zh/linux/删掉的大文件，空间为什么没回来.md)
- [僵尸进程：死了，但还没走](https://daily.xplanc.org/zh/linux/僵尸进程：死了，但还没走.md)
- [DNS 又变了：谁在偷偷改写 resolv.conf](https://daily.xplanc.org/zh/linux/DNS-又变了：谁在偷偷改写-resolv.conf.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
