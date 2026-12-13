> 原文链接：[本周替换：crontab 退休，systemd timer 上岗 - 码日新 · 每日文章](https://daily.xplanc.org/zh/每周报告/本周替换：crontab-退休，systemd-timer-上岗.md)

---

# 本周替换：crontab 退休，systemd timer 上岗

这周三台机器上的定时任务从 crontab 迁到了 systemd timer。起因很具体：笔记本合盖休眠的那两天，凌晨三点的备份一次都没跑，而 cron 不会告诉你它跳过了——它只是安静地什么都不做。迁移之后，错过的任务会在开机后补跑一次，每次执行都有日志可查，失败还能单独触发一个告警单元。下面是这一周的迁移记录，包括四个事先没想到的坑。

## 起因：三次静默的跳过

翻记录才发现不是偶发：

- 9 月 12 日，笔记本合盖过夜，凌晨 3:15 的备份没有执行。
- 9 月 14 日，台式机晚上断电，同一条任务再次跳过。
- 同一周里，日志清理脚本报错退出，但没人知道，因为 cron 的输出默认走本地邮件，而这台机器根本没装 MTA。

12 条任务分散在三台机器上，`crontab -l` 是唯一的“配置”，没有版本管理，也没人说得清哪条最后一次成功。迁移的动机与其说是追新，不如说是想回答一个问题：**这条任务上次到底跑没跑？**

## 先抄一张表

第一步不是写单元文件，而是把现有任务摊开：

```bash
crontab -l > ~/crontab-$(date +%F).bak
cat ~/crontab-$(date +%F).bak
```

然后逐条填四列：频率、预计耗时、**能否重复执行**、失败要不要人管。

第三列是这次迁移里最有价值的一列。systemd 的补跑会把错过的任务补一次，如果脚本是“追加”语义——往文件末尾写一行、给计数器加一——补跑就等于写重复数据。备份脚本用 rsync 带 `--delete`，重复执行无害；那个每天往 CSV 里 append 一行的统计脚本，最后改成先写临时文件再覆盖。

频率映射大致是这样：

| cron | systemd |
| --- | --- |
| `*/15 * * * *` | `OnCalendar=*:0/15` |
| `0 3 * * *` | `OnCalendar=*-*-* 03:00:00` |
| `30 4 * * 1` | `OnCalendar=Mon 04:30` |
| `0 2 1 * *` | `OnCalendar=*-*-01 02:00:00` |
| `@reboot` | `OnBootSec=2min` |

注意两处不同：systemd 的星期用 `Mon`…`Sun`，cron 里的 `0` 和 `7` 都表示周日；`*:0/15` 里的 `0` 是秒，不是分。

## 一个最小可用的 timer

```ini
# ~/.config/systemd/user/nightly-backup.service
[Unit]
Description=Nightly backup to NAS
OnFailure=failure-notify@%N.service

[Service]
Type=oneshot
ExecStart=%h/bin/nightly-backup.sh
```

```ini
# ~/.config/systemd/user/nightly-backup.timer
[Unit]
Description=Run nightly backup at 03:15

[Timer]
OnCalendar=*-*-* 03:15:00
Persistent=true
RandomizedDelaySec=5min
AccuracySec=1min

[Install]
WantedBy=timers.target
```

启用之前先让 systemd 自己算一遍，比人眼可靠：

```bash
systemd-analyze calendar --iterations=3 '*-*-* 03:15:00'
systemctl --user daemon-reload
systemctl --user enable --now nightly-backup.timer
systemctl --user list-timers --all
journalctl --user -u nightly-backup.service -n 30 --no-pager
```

要 `enable` 的是 `.timer`，不是 `.service`——后者没有 `[Install]`，`enable` 会直接报错，而手动 `start` 只会立刻跑一次，和定时无关。

## 坑一：用户级 timer 不登录就不跑

用户单元挂在 `user@1000.service` 下，人一登出，用户管理器跟着退出，timer 自然也没了。第一次测试时我锁屏走开，回来发现 `list-timers` 里空空如也。

```bash
loginctl show-user "$USER" --property=Linger
loginctl enable-linger "$USER"
```

`Linger=yes` 之后用户管理器常驻，单元才真正独立于登录会话。

## 坑二：`%` 要写两次

`ExecStart` 里的 `%` 是说明符前缀，`%h`、`%n`、`%i` 都由 systemd 展开。从 cron 直接抄 `date +%F` 过去，加载时会因为未知说明符直接失败：

```ini
# 错：%F 被当成说明符
ExecStart=/usr/bin/date +%F

# 对：写成 %%
ExecStart=/usr/bin/date +%%F
```

排查时 `systemctl --user cat <unit>` 看不出问题，得看 `systemctl --user status` 或 `journalctl --user -u <unit>` 里那句 “Failed to resolve specifier”。

## 坑三：ExecStart 不经过 shell

cron 的命令行是交给 `/bin/sh` 的，管道、重定向、`&&` 都能用。`ExecStart` 是直接 `execve`，这些字符只会变成普通参数：

```ini
# 错：> 会被当成一个参数传给 gzip
ExecStart=/usr/bin/gzip -c %h/log/app.log > %h/log/app.log.gz

# 对：显式交给 shell
ExecStart=/bin/sh -c 'gzip -c %h/log/app.log > %h/log/app.log.gz'
```

顺带一个好处：不经过 shell 就没有 glob 展开和变量替换，脚本里的 `$` 不会被提前吃掉；坏处是以前靠 shell 兜底的写法全都得显式补上。

## 坑四：环境变量不是你的 shell

用户管理器的环境是登录时捕获的那一份，之后你在终端里 `export` 的东西它一概不知。我的脚本依赖 `~/.local/bin` 里的工具，手动跑正常，timer 一跑就 `command not found`。

```bash
systemctl --user show-environment | head
```

两个办法：单元里写死，或者用环境文件。

```ini
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
EnvironmentFile=-%h/.config/nightly-backup.env
```

`EnvironmentFile` 前面的 `-` 表示文件不存在也不报错。`systemctl --user set-environment` 只影响当前这次运行，重启后又回到原样，别拿它当长期方案。

## 补跑、精度与抖动

`Persistent=true` 会把上次触发的时间戳存在 `~/.local/share/systemd/timers/`，开机后如果发现错过了，补一次。有两个容易误解的地方：

- **只补一次**。机器关了一周，不会把七天的备份依次补上，只会跑一次。
- **补跑仍然受条件限制**。如果单元里写了 `ConditionACPower=true`，开机时还在用电池，任务会被判为 “condition failed” 而跳过——它不算失败，所以 `OnFailure` 也不会触发。

`AccuracySec` 默认是 1 分钟，意味着实际执行可能比 `OnCalendar` 晚最多一分钟；`RandomizedDelaySec=5min` 再叠一层随机延迟。三台机器都定在 03:15 打同一个 NAS，加上抖动后不至于同时挤上去。要准点就把 `AccuracySec=1s`，代价是唤醒次数变多。

## 日志与失败告警

迁完之后查历史只需要一条命令：

```bash
journalctl --user -u nightly-backup.service --since '7 days ago' -o short-iso
```

脚本开头加 `set -euo pipefail`，别在末尾用 `|| true` 把退出码吞掉，否则 `OnFailure` 永远等不到。失败通知用一个模板单元接住：

```ini
# ~/.config/systemd/user/failure-notify@.service
[Unit]
Description=Notify failure of %i

[Service]
Type=oneshot
ExecStart=%h/bin/notify-failure.sh %i
```

`OnFailure=failure-notify@%N.service` 里的 `%N` 是去掉类型后缀的单元名，实例传进去正好是 `nightly-backup`，脚本据此决定发到哪个频道。

## 资源与条件

几个顺手加的约束：

```ini
Nice=10
IOSchedulingClass=idle
ConditionACPower=true
```

`IOSchedulingClass=idle` 让备份在磁盘上永远排在别人后面，白天补跑也不影响交互。`CPUQuota`、`MemoryMax` 在用户单元上是否生效，取决于发行版有没有把 cgroup 委托给用户管理器，拿 `systemctl --user status` 里的 `CGroup:` 行确认一下再写。

## 一周后的数字

| 指标 | 迁移前 30 天 | 迁移后 7 天 |
| --- | --- | --- |
| 应执行次数 | 约 360 | 87 |
| 实际执行 | 约 354 | 87 |
| 静默跳过 | 6 | 0 |
| 可查日志 | 无 | 87 条 |
| 平均启动延迟 | 未知 | 8 秒 |

数字不大，但“静默跳过”从 6 变成 0 是这次迁移唯一真正的目标。剩下那些执行失败的任务，现在至少能在 `systemctl --user --failed` 里看见。

## 留在边界上的东西

- 一次性延迟任务不必写单元：`systemd-run --user --on-active=45min --unit=delayed-task %h/bin/task.sh`。
- 容器里没有 systemd，PID 1 是应用本身，那边继续用 cron 或应用内调度。
- 机器 7×24 从不断电、任务只有一两条的话，迁移收益有限，但日志这一项仍然值得。
- crontab 先留一周再 `crontab -r`，删之前对着 `systemctl --user list-timers --all` 数一遍，12 条要一条不少。

下周三做一次验证：合盖睡一整晚，早上开机后看备份有没有自己补上，以及告警有没有在该沉默的时候沉默。

## 相关文章

- [本周迁移实录：把 pip 换成 uv](https://daily.xplanc.org/zh/每周报告/本周迁移实录：把-pip-换成-uv.md)
- [本周整理：让 Git 钩子跟着仓库走](https://daily.xplanc.org/zh/每周报告/本周整理：让-Git-钩子跟着仓库走.md)
- [本周实验：用 WireGuard 把两台机器连成一张内网](https://daily.xplanc.org/zh/每周报告/本周实验：用-WireGuard-把两台机器连成一张内网.md)
- [本周折腾：监控装好了，告警却没响](https://daily.xplanc.org/zh/每周报告/本周折腾：监控装好了，告警却没响.md)
- [本周实验：备份只有恢复过才算数](https://daily.xplanc.org/zh/每周报告/本周实验：备份只有恢复过才算数.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
