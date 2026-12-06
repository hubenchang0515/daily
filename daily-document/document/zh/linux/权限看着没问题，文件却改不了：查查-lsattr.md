> 原文链接：[权限看着没问题，文件却改不了：查查 lsattr - 码日新 · 每日文章](https://daily.xplanc.org/zh/linux/权限看着没问题，文件却改不了：查查-lsattr.md)

---

# 权限看着没问题，文件却改不了：查查 lsattr

线上要改一份配置，你已经切到了 root：

```bash
# echo "nameserver 1.1.1.1" > /etc/resolv.conf
-bash: /etc/resolv.conf: Operation not permitted

# rm -f /etc/resolv.conf
rm: cannot remove '/etc/resolv.conf': Operation not permitted
```

第一反应通常是查权限：

```bash
# ls -l /etc/resolv.conf
-rw-r--r-- 1 root root 52 Jun  6 09:00 /etc/resolv.conf
```

所有者是 root，权限是 `644`，连写权限都在。再看目录也没问题，`sudo` 也用上了。权限位没有撒谎，但文件就是动不了。遇到这种“权限之外”的拦截，下一步该看的是文件属性。

## 先确认不是权限问题

权限位回答的是“谁可以读、写、执行”。排查时先把常见项过一遍，免得误判：

```bash
# 身份与权限
id
ls -ld /etc /etc/resolv.conf

# 进程有没有被受限的能力集（容器里常见）
grep Cap /proc/$$/status
```

如果是普通用户改 root 文件，报错通常是 `Permission denied`；如果是挂载成只读，写入会得到 `Read-only file system`，用 `findmnt -T /etc/resolv.conf` 能看到 `ro`。而“明明有写权限，却 Operation not permitted”，往往意味着内核还有别的规则在生效：文件系统属性、挂载选项，或者 SELinux/AppArmor 之类的强制访问控制。本文只盯最容易被忽略的一层：ext4/xfs/btrfs 等文件系统自带的属性位。

## 真正的拦路虎：文件属性

Linux 文件除了 `rwx`，还有一组存在 inode 里的属性标志（flags）。它们不在 `ls -l` 的九宫格里，要用 `lsattr` 看，用 `chattr` 改。

先做一个可复现的小实验：

```bash
$ sudo touch /tmp/secret.conf
$ sudo chattr +i /tmp/secret.conf

$ echo "hello" | sudo tee /tmp/secret.conf
tee: /tmp/secret.conf: Operation not permitted

$ sudo rm -f /tmp/secret.conf
rm: cannot remove '/tmp/secret.conf': Operation not permitted

$ sudo mv /tmp/secret.conf /tmp/secret.conf.bak
mv: cannot move '/tmp/secret.conf' to '/tmp/secret.conf.bak': Operation not permitted
```

写入、删除、重命名、建立硬链接，统统被拦下。注意这里连 root 也一样，`sudo` 只是把你变成 root，并不会绕过这层属性检查。

## 用 lsattr 看见隐藏属性

```bash
$ lsattr /tmp/secret.conf
----i---------e------- /tmp/secret.conf
```

输出里每个字母代表一个属性，`-` 表示未设置。`e` 表示文件使用 extent 存储块映射，在 ext4 上几乎总是存在，可以忽略；真正起作用的是 `i`。

常见的几个属性：

| 属性 | 含义 | 典型用途 |
| --- | --- | --- |
| `i` | immutable，不可变 | 防止配置被误改或被程序覆盖 |
| `a` | append-only，只能追加 | 保护日志，只允许追加写入 |
| `A` | 不更新 atime | 减少频繁读带来的元数据写入 |
| `d` | dump 程序跳过该文件 | 配合 `dump` 备份工具 |
| `e` | 使用 extents | ext4 默认行为，一般无需关心 |

去掉 `i` 属性后，文件立刻恢复正常：

```bash
$ sudo chattr -i /tmp/secret.conf
$ lsattr /tmp/secret.conf
--------------e------- /tmp/secret.conf
$ sudo rm -f /tmp/secret.conf
```

`chattr` 的基本语法是 `chattr +属性 文件`、`chattr -属性 文件`、`chattr =属性 文件`（把属性精确设为指定集合，慎用）。想一次看目录下所有文件的属性，可以用 `lsattr -l` 显示长名字，或 `lsattr -a` 包含隐藏文件。

## 常见的两把锁：`i` 与 `a`

`i` 是最硬的一把锁：不能修改内容，不能截断，不能删除，不能重命名，不能创建指向它的硬链接。适合保护“几乎永远不该变”的文件，例如某些系统模板或固定配置的基线副本。

`a` 稍微温和，只禁止覆盖和截断，但允许在末尾追加：

```bash
$ sudo touch /tmp/audit.log
$ sudo chattr +a /tmp/audit.log

$ echo "first line" | sudo tee -a /tmp/audit.log   # 追加，允许
first line

$ echo "oops" | sudo tee /tmp/audit.log            # 覆盖，拒绝
tee: /tmp/audit.log: Operation not permitted

$ sudo rm -f /tmp/audit.log                          # 删除也不允许
rm: cannot remove '/tmp/audit.log': Operation not permitted
```

这也是为什么有些日志文件明明磁盘没满、权限也对，却报 `Operation not permitted`：它可能被设成了只能追加。需要轮转或清空这类文件时，要先和设置属性的人确认策略，再临时解除：

```bash
sudo chattr -a /tmp/audit.log
```

## 目录上的属性更容易踩坑

属性不只作用于普通文件。给目录加 `i`，限制的是“目录项的变更”：

```bash
$ mkdir -p /tmp/demo && touch /tmp/demo/a.txt
$ sudo chattr +i /tmp/demo

$ touch /tmp/demo/b.txt
touch: cannot touch '/tmp/demo/b.txt': Operation not permitted

$ rm -f /tmp/demo/a.txt
rm: cannot remove '/tmp/demo/a.txt': Operation not permitted
```

目录里的 `a.txt` 本身没有 `i` 属性，内容依然可以修改，但你不能在这个目录里新增、删除或重命名文件。排查目录类问题时记得单独看目录本身：

```bash
lsattr -d /tmp/demo
```

不加 `-d` 时，`lsattr` 会列出目录里的内容，而不是目录自己的属性，这也是一个常见误会。

## 谁把锁加上的

属性不会自己长出来。常见来源有几类：

- 运维脚本为了防止配置被覆盖，顺手执行了 `chattr +i`；
- 云主机镜像里的初始化程序锁住了 `/etc/resolv.conf`，导致你改 DNS 不生效；
- 安全加固基线把关键文件设为不可变；
- 误操作：把 `chmod` 打成了 `chattr`，或者复制了别人的“加固命令”。

回到开头的 `resolv.conf`，排查路径可以这样走：

```bash
$ lsattr /etc/resolv.conf
----i---------e------- /etc/resolv.conf

$ sudo chattr -i /etc/resolv.conf
$ sudoedit /etc/resolv.conf
```

如果改完过一会儿内容又被刷回去，那问题就不在属性，而在上层写入者，比如 `systemd-resolved`、`NetworkManager`、`dhclient` 或云厂商的网络 agent。这时该去看是谁在管理这个文件，而不是反复和属性较劲。

## 解锁之前先想清楚

`chattr -i` 很容易，但它只是摘掉了症状上的锁。动手前建议确认三件事：

1. 这个属性是谁、出于什么目的加的？先查脚本、镜像文档或加固记录。
2. 去掉之后会不会被自动化流程再次加回，或者造成审计缺口？
3. 你真正要改的是这个文件，还是应该修改生成它的上游配置？

另外要知道它的边界：`lsattr/chattr` 主要在 ext2/ext3/ext4、xfs、btrfs 等本地文件系统上可用；在 tmpfs、procfs、NFS、某些容器叠加文件系统上可能不支持或表现不同。遇到不支持的情况，`chattr` 会直接报错，比如 `Inappropriate ioctl for device`，那就说明你找错了层次。

下次再遇到“root 也 Operation not permitted”，别急着怀疑权限模型坏了。先 `ls -l` 看权限位，再 `lsattr` 看属性位，很多看起来玄乎的问题，一条命令就能露出原形。

## 相关文章

- [管道里的 count，出了循环就归零](https://daily.xplanc.org/zh/linux/管道里的-count，出了循环就归零.md)
- [tail -f 跟着跟着就跟丢了：日志轮转后发生了什么](https://daily.xplanc.org/zh/linux/tail--f-跟着跟着就跟丢了：日志轮转后发生了什么.md)
- [Argument list too long：参数撞上的那堵墙](https://daily.xplanc.org/zh/linux/Argument-list-too-long：参数撞上的那堵墙.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
