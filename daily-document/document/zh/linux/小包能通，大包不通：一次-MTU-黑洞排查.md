> 原文链接：[小包能通，大包不通：一次 MTU 黑洞排查 - 码日新 · 每日文章](https://daily.xplanc.org/zh/linux/小包能通，大包不通：一次-MTU-黑洞排查.md)

---

# 小包能通，大包不通：一次 MTU 黑洞排查

新装的跳板机，`ssh` 能连上、密码也验证过了，但敲一条 `ls` 就没反应；`curl` 一个小接口立刻返回，拉一个几 MB 的包却停在 0%；`ping` 网关通，`ping` 外网也通。这种“握手成功、数据一多就卡死”的现象，通常不是防火墙拦了连接，而是链路上有一段吞不下大包——MTU 黑洞。

## 连得上，不代表传得动

TCP 三次握手只交换几十字节的报文，`ssh` 的版本协商、密码认证也一样。这些都能顺利通过一条实际可用 MTU 只有 1400 的链路。等到开始传密钥、传文件、传大段输出，单个报文超过链路能承载的上限，问题才暴露出来。

所以“能连上”只能证明双向的小包通路是好的，证明不了路径能过 1500 字节。

## MTU 与 MSS：被吃掉的字节

以太网的 MTU 是 1500，指的是一个帧里 IP 包的最大长度。IP 头最少 20 字节，TCP 头最少 20 字节，于是 TCP 单个报文能携带的数据上限就是 MSS = 1500 − 40 = 1460。

隧道和封装会在外面再套一层头，把可用空间挤小：

| 链路类型 | 额外开销 | 常见 MTU |
| --- | --- | --- |
| 以太网 | 0 | 1500 |
| PPPoE | 8 | 1492 |
| GRE | 24 | 1476 |
| VXLAN | 50 | 1450 |
| WireGuard | 60 | 1420 |
| IPsec ESP | 50～73（视算法） | 1400 左右 |

如果两端都以为 MTU 是 1500，中间那段隧道只能过 1420，超出的报文就会被丢掉。

## PMTUD 依赖 ICMP，而 ICMP 常被关掉

Linux 默认给 TCP 报文打上 DF（Don't Fragment）位，并做路径 MTU 发现：中间路由器收到一个超长又不能分片的包时，应该回一个 ICMP type 3 code 4（fragmentation needed），并带上下一跳的 MTU。发送方据此把 MSS 调小，连接就自己恢复了。

这套机制唯一的弱点是它依赖 ICMP。只要有一台设备把 ICMP 全部丢掉——安全组只放 TCP、防火墙默认拒绝、云负载均衡不回错误报文——发送方就永远收不到通知，只能一遍遍重传，表现成“卡住”或者“极慢”。

## 确认：从 1472 往下二分

`ping` 的 `-s` 是 ICMP 载荷长度，加上 8 字节 ICMP 头和 20 字节 IP 头正好 1500。`-M do` 表示禁止分片：

```bash
# 1472 + 8 + 20 = 1500
ping -M do -s 1472 203.0.113.10
ping -M do -s 1400 203.0.113.10
```

如果 1472 不通、1400 通，基本就坐实了。写个循环找边界更省事：

```bash
for s in 1472 1450 1420 1400 1380 1300; do
    if ping -M do -s "$s" -c1 -W1 203.0.113.10 >/dev/null 2>&1; then
        echo "$((s + 28)) 字节可通"
    fi
done
```

`tracepath` 会直接把每一跳的 pmtu 打出来，省去手工试：

```bash
tracepath -n 203.0.113.10
#  1?: [LOCALHOST]                      pmtu 1500
#  2:  10.0.0.1                          0.412ms
#  3:  10.0.3.1                         pmtu 1400
```

再看内核自己认为的路径 MTU：

```bash
ss -tin dst 203.0.113.10
# ... mss:1460 pmtu:1500 advmss:1460 ... retrans:0/23
```

`retrans` 的分母一直涨、`pmtu` 还停在 1500，说明 ICMP 根本没回来。抓包验证一下：

```bash
tcpdump -ni any 'icmp and icmp[icmptype] == 3'
```

一条 frag-needed 都看不到，就去查中间设备和安全组的 ICMP 策略。注意 `-M do` 是 Linux iputils 的参数，macOS 上用 `-D`。

## 三种修法，优先级不同

### 放行 ICMP：治本

```bash
iptables -A INPUT -p icmp --icmp-type fragmentation-needed -j ACCEPT
```

nftables 写法：

```bash
nft add rule inet filter input icmp type destination-unreachable \
    icmp code frag-needed accept
```

ICMP 不是只有 `ping`，把整类协议一律拒绝，代价往往就是这种难以定位的卡顿。

### 调小 MTU：最直接，但只管本机

```bash
ip link set dev eth0 mtu 1400
```

持久化按发行版选一种：

```bash
# NetworkManager
nmcli connection modify "Wired connection 1" 802-3-ethernet.mtu 1400

# systemd-networkd：/etc/systemd/network/10-eth0.network
# [Link]
# MTUBytes=1400

# Debian：/etc/network/interfaces
# iface eth0 inet static
#     mtu 1400
```

要注意，改接口 MTU 只影响本机发出的报文。如果这台机器在做转发或 NAT，转发出去的流量不会跟着变小。

### MSS clamping：网关和 NAT 上最常用

```bash
iptables -t mangle -A FORWARD -p tcp --tcp-flags SYN,RST SYN \
    -j TCPMSS --clamp-mss-to-pmtu
```

nftables 版本：

```bash
nft add rule inet filter forward tcp flags syn \
    tcp option maxseg size set rt mtu
```

它只改 SYN 报文里通告的 MSS 选项，不动包本身，也不影响 UDP，副作用最小。

## 几个容易忽略的场景

- **容器**：Docker 默认继承宿主 MTU，overlay 网络下通常要写 `"mtu": 1450` 到 `/etc/docker/daemon.json`，或者启动时加 `--mtu=1450`。
- **WireGuard**：默认 MTU 是 1420，如果底层还是 PPPoE，还得再减 8。
- **IPv6**：路由器不分片，PMTUD 是强制的。ICMPv6 的 type 2（packet too big）必须放行，否则表现是 IPv6 完全不通而 IPv4 正常。
- **DNS**：EDNS0 推荐缓冲 1232 字节，正是 IPv6 最小 MTU 1280 减去各层头部的结果。UDP 大响应被丢时，解析会随机超时，或者悄悄回退到 TCP。
- **反向**：`ip link set mtu` 对已经建立的连接不一定立刻生效，最稳妥的做法是断开重连再验证。

## 排查顺序

1. 小包 `ping` 通不通，先把纯连通性问题排掉。
2. 用 `ping -M do -s` 二分出路径真正能过的最大尺寸。
3. `tracepath` 看 pmtu 在哪一跳开始变小，锁定隧道或中间设备。
4. `tcpdump` 确认有没有 ICMP type 3 code 4 回来。
5. 能修 ICMP 就修 ICMP；修不了就在边界上降 MTU 或 clamp MSS。

下次再遇到“登录成功但一操作就卡”“小文件正常、大文件超时”，别急着怀疑应用层，先把 `ping -M do` 拿出来量一量。

## 相关文章

- [权限看着没问题，文件却改不了：查查 lsattr](https://daily.xplanc.org/zh/linux/权限看着没问题，文件却改不了：查查-lsattr.md)
- [Linux 文件描述符泄漏排查：从 Too many open files 说起](https://daily.xplanc.org/zh/linux/Linux-文件描述符泄漏排查：从-Too-many-open-files-说起.md)
- [连接早就关了，端口为什么还占着](https://daily.xplanc.org/zh/linux/连接早就关了，端口为什么还占着.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
