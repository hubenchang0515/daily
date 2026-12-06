> 原文链接：[本周实验：用 WireGuard 把两台机器连成一张内网 - 码日新 · 每日文章](https://daily.xplanc.org/zh/每周报告/本周实验：用-WireGuard-把两台机器连成一张内网.md)

---

# 本周实验：用 WireGuard 把两台机器连成一张内网

这周想解决一个拖了很久的小问题：家里的机器在 NAT 后面，没有公网 IP，出门在外想 SSH 回去，只能绕一圈。之前用过现成的组网工具，能用，但总想知道它到底做了什么。于是花了三个晚上，用一台有公网 IP 的 VPS 做中转，把家里的机器和笔记本连进了同一个 `10.8.0.0/24` 网段。最后 `ping` 延迟 38 ms，`ssh` 直接连内网地址，配置总共不到四十行。

这篇记录一下过程、踩到的坑，以及最后留下来的配置。

## 先画清楚网络

目标很小：三台机器，一张网。

| 角色 | 地址 | 说明 |
| --- | --- | --- |
| VPS | `10.8.0.1` | 有公网 IP，做中转 |
| 家里机器 | `10.8.0.2` | 在 NAT 后，主动向外建立连接 |
| 笔记本 | `10.8.0.3` | 经常换网络，同样在 NAT 后 |

VPS 只负责转发，不做 NAT，也不做默认出口。这样结构最简单：任意两台机器通信，流量都经过 VPS，但源地址和目的地址始终是 `10.8.0.x`，排查时一眼就能看懂。

## 密钥和地址先规划好

WireGuard 没有证书链，每台机器一对密钥，公钥互相登记。私钥不要离开本机，也不要用同一个私钥复制到多台机器。

在三台机器上分别执行：

```bash
umask 077
wg genkey | tee privatekey | wg pubkey > publickey
cat publickey
```

`umask 077` 很重要，否则私钥文件可能是 `0644`。`wg-quick` 启动时会检查权限，权限不对会直接拒绝。

把三个公钥记下来，后面配置里只出现公钥。私钥用 `cat privatekey` 读出来填进配置，填完就可以把临时文件删掉。

## VPS：做中转，不开 NAT

VPS 上的 `/etc/wireguard/wg0.conf`：

```ini
[Interface]
Address = 10.8.0.1/24
ListenPort = 51820
PrivateKey = <VPS 私钥>

[Peer]
# 家里机器
PublicKey = <家里机器公钥>
AllowedIPs = 10.8.0.2/32

[Peer]
# 笔记本
PublicKey = <笔记本公钥>
AllowedIPs = 10.8.0.3/32
```

这里没有写 `Endpoint`。WireGuard 会从对端发来的第一个握手包中学习地址，所以客户端换网络、换端口都不需要改服务端配置。

中转需要打开转发：

```bash
sudo sysctl -w net.ipv4.ip_forward=1
echo 'net.ipv4.ip_forward=1' | sudo tee /etc/sysctl.d/99-wireguard.conf
```

如果 VPS 开了 UFW，还要放行 UDP 端口和转发链：

```bash
sudo ufw allow 51820/udp
sudo ufw route allow in on wg0 out on wg0
```

云厂商的安全组也要单独放行 UDP 51820。这一步最容易漏，现象是服务端 `wg show` 里永远没有握手。

## 两台客户端：主动连出去

家里机器的 `/etc/wireguard/wg0.conf`：

```ini
[Interface]
Address = 10.8.0.2/24
PrivateKey = <家里机器私钥>
MTU = 1280

[Peer]
PublicKey = <VPS 公钥>
Endpoint = vps.example.com:51820
AllowedIPs = 10.8.0.0/24
PersistentKeepalive = 25
```

笔记本只需要把 `Address` 换成 `10.8.0.3/24`，其余一样。

`AllowedIPs` 在这里有两个作用：一是告诉内核哪些目标地址走 `wg0`，二是告诉 WireGuard 允许哪些源地址从这条隧道进来。它既是路由表，也是访问控制列表，不要把它只当成“路由”。

`PersistentKeepalive = 25` 只加在 NAT 后面的机器上。它让机器每 25 秒发一个空包，维持 NAT 映射，否则闲置几分钟后，VPS 就找不到回家的路。

## 启动与验证

三台机器都执行：

```bash
sudo systemctl enable --now wg-quick@wg0
sudo wg show
```

正常的话，`wg show` 里能看到 `latest handshake` 和收发字节数。然后在笔记本上：

```bash
ping -c 3 10.8.0.2
ssh -o ConnectTimeout=5 user@10.8.0.2
```

第一次没通，我盯着 `wg show` 看了很久，最后发现是 VPS 的 UFW 默认丢弃了 `FORWARD`，握手成功但数据包过不去。加上 `ufw route allow` 之后才通。

## 卡住的三个地方

把症状和原因记下来，下次能少走弯路：

| 症状 | 原因 | 处理 |
| --- | --- | --- |
| `wg show` 没有握手 | UDP 端口没放行，或 `Endpoint` 写错 | 查安全组、`ufw status`、`nc -u` 试探 |
| 能 ping 通 VPS，ping 不通另一台 | VPS 没开 `ip_forward`，或转发链被防火墙挡住 | 开转发，放行 `wg0` 之间的转发 |
| 小包能通，`ssh` 卡在登录 | MTU 太大，大包被丢弃 | 客户端加 `MTU = 1280` 再试 |

MTU 这个问题最隐蔽。`ping` 默认包很小，看起来一切正常；一旦 SSH 开始协商加密算法，几个大包发不出去，终端就停在那里不动。把两端接口的 MTU 降到 1280 之后，问题消失。

## 收尾：让它自己活着

配置好之后，把下面几件事做完：

- `systemctl enable wg-quick@wg0`，确保重启后自动拉起；
- 用 `journalctl -u wg-quick@wg0 -n 50` 看启动日志，确认没有权限或配置错误；
- 在 VPS 上定期看一次 `wg show`，握手时间超过几分钟就说明链路断了；
- 配置文件权限保持 `600`，私钥不要进 Git，也不要贴到聊天窗口里。

我没有把 SSH 完全收到内网，仍然保留公网入口作为退路。等这张网稳定跑上两周，再考虑把 `sshd` 的监听地址改成只绑 `10.8.0.1`。顺序反过来的话，一旦隧道起不来，就只能去机房了。

## 这周学到的事

WireGuard 的配置少，不代表它简单。真正花时间的不是写配置，而是理解三件事：`AllowedIPs` 同时承担路由和 ACL，`PersistentKeepalive` 是给 NAT 续命的，MTU 问题只会在大包上暴露。

另一个收获是排查顺序。先看握手，再看转发，最后看 MTU，基本能覆盖大部分“连不上”。比一上来就改配置有效得多。

下周打算试试把它当成出口节点，让笔记本在公共 Wi-Fi 下把所有流量都送回 VPS。那会涉及 NAT 和 MSS clamping，估计又是另一个晚上了。

## 相关文章

- [本周迁移实录：把 pip 换成 uv](https://daily.xplanc.org/zh/每周报告/本周迁移实录：把-pip-换成-uv.md)
- [本周记录：把 SSH 登录收紧了一圈](https://daily.xplanc.org/zh/每周报告/本周记录：把-SSH-登录收紧了一圈.md)
- [本周实验：备份只有恢复过才算数](https://daily.xplanc.org/zh/每周报告/本周实验：备份只有恢复过才算数.md)
- [本周清单：让终端活得久一点](https://daily.xplanc.org/zh/每周报告/本周清单：让终端活得久一点.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
