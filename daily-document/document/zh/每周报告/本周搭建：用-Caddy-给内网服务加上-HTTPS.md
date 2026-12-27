> 原文链接：[本周搭建：用 Caddy 给内网服务加上 HTTPS - 码日新 · 每日文章](https://daily.xplanc.org/zh/每周报告/本周搭建：用-Caddy-给内网服务加上-HTTPS.md)

---

# 本周搭建：用 Caddy 给内网服务加上 HTTPS

这周的目标很具体：给内网里的几个后台服务统一加上 HTTPS，并顺手把证书续期这件事彻底交给软件。最后选了 Caddy，原因不是它比 Nginx 强，而是它在“自建 CA、签发证书、自动续期”这一整套流程上几乎不用写额外配置。整个过程不到一个晚上，踩到的坑倒有四个，都记在下面，方便下次重装时照着走。

## 起因：内网也不能一直使用 HTTP

路由器后台、NAS 管理页、自建的笔记服务，之前都用 `http://192.168.x.x:端口` 访问，密码在局域网里以明文传输。虽然平时只在家里的网络里用，但手机连上公共 Wi-Fi 再切回内网时，浏览器可不会替你判断当前网络，因此出现了一堆“不安全”提示。

自签证书当然可以手动生成，但每签一张就要手动导入一次，服务一多就记不清哪张对应哪个域名，过期了还得逐个节点重新安装。Caddy 的做法是：自己维护一个本地根 CA，需要证书时自动签发，快到期前自动续签，客户端只在最开始信任一次根证书。

## 装一个 Caddy

以 Debian/Ubuntu 为例，用官方源安装，比手写 systemd 单元省事：

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
  | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
  | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg \
  /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install caddy
```

装完服务默认就会启动，配置在 `/etc/caddy/Caddyfile`。先确认一下版本，后面用到的 `basic_auth` 是 2.8 之后的新写法，老版本里叫 `basicauth`。

```bash
caddy version
```

## 一份够用的 Caddyfile

先给内网服务起一个像样的主机名，比如 `nas.home.arpa`，在路由器的 DHCP 里绑定，或者写到各台电脑的 hosts。Caddy 不会去验证这个域名是否属于你，但浏览器访问时必须能解析到它。

```caddyfile
nas.home.arpa {
	tls internal
	encode zstd gzip

	reverse_proxy 127.0.0.1:8080 {
		header_up X-Real-IP {remote_host}
	}

	log {
		output file /var/log/caddy/nas.log {
			roll_size 10mb
			roll_keep 5
		}
	}
}
```

几个关键点：

- `tls internal` 明确要求使用 Caddy 自带的内部 CA，而不是去 Let's Encrypt 申请，避免内部域名解析不通时 Caddy 反复重试。
- `reverse_proxy` 会自动带上 `X-Forwarded-For` 和 `X-Forwarded-Proto`，后端程序如果原本是解析 `X-Real-IP` 的，再补上那一行即可。前提是后端只监听 `127.0.0.1`，不要直接暴露在局域网上。
- 日志目录得提前建好，否则 Caddy 启动后会因为没权限写文件而报错：

```bash
sudo install -d -o caddy -g caddy /var/log/caddy
sudo caddy fmt --overwrite /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

`reload` 会检查新配置，如果语法有问题就保留旧配置继续运行，比直接 `restart` 安全。改完记得访问一次，确认浏览器地址栏真的出现了锁。

## 让设备信任根证书

这是整个流程中最绕的一步。`tls internal` 发出的证书本身没有问题，问题在于客户端不认识 Caddy 自己创建的根证书。证书和根私钥都放在 Caddy 的数据目录里，用官方包启动的服务，这个目录通常是 `/var/lib/caddy/.local/share/caddy`。

```bash
ls /var/lib/caddy/.local/share/caddy/pki/authorities/local/
# root.crt  root.key  intermediate.crt  intermediate.key
```

在服务器本机安装信任时，要注意让 `caddy trust` 使用服务所用的那个数据目录，而不是 root 用户自己的目录；否则它会新建一个 CA 并信任它，而服务仍在用原来的 CA：

```bash
sudo XDG_DATA_HOME=/var/lib/caddy/.local/share caddy trust
```

其他电脑和手机则需要手动导入 `root.crt`。只复制证书文件，**不要**把 `root.key` 复制出去。Android 在“设置 → 安全 → 加密与凭据 → 安装 CA 证书”里操作，iOS 需要先安装描述文件，再到“关于本机 → 证书信任设置”里手动打开完全信任。Firefox 这类自带证书库的浏览器，可能还要在设置里单独导入一次。

## 上线后踩到的四个坑

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 用 IP 访问提示证书不匹配 | 证书是按主机名签发的 | 老老实实用域名访问，或在路由器里固定解析 |
| 启动时报 bind: permission denied | 1024 以下端口需要权限 | 使用官方包自带的 systemd 单元即可，不必手动 `setcap` |
| 服务重启后手机又不信任了 | 整个数据目录被清掉了 | 备份 `/var/lib/caddy`，重建时一并恢复 |
| 浏览器提示连接被重置 | 443 端口被旧的 Web 服务占用 | `sudo ss -ltnp | grep :443` 找出占用的进程并停掉 |

第二条和第三条值得展开说。官方 systemd 单元已经通过 `AmbientCapabilities` 给了 Caddy 绑定 80、443 的权限，如果自己下载二进制文件并手写 unit，很容易漏掉这一项。而数据目录里同时装着根 CA 的私钥和服务证书，删掉之后 Caddy 会重新生成一套，之前所有信任过它的设备都得重新导入。正确做法是给它单独做一份权限严格的备份，最好加密后再存到别处。

## 顺便加一个文件目录

除了反向代理，Caddy 直接当静态文件服务器也很省事。下面这段会生成一个带密码保护的目录列表，适合放一些临时的安装包和文档：

```caddyfile
files.home.arpa {
	tls internal
	basic_auth {
		admin $2a$14$替换成哈希
	}
	root * /srv/files
	file_server browse
}
```

密码哈希用 `caddy hash-password` 交互式生成，不要把明文密码写在命令参数里，这样会留在 shell 历史中。

## 本周小结

现在内网里对外提供的服务都统一由 Caddy 接收流量，后端只要监听本地端口就行。证书续期、HTTP 到 HTTPS 的跳转、压缩和访问日志，都由同一份配置文件处理，不必再为每个服务分别拼一套 Nginx 配置。

还有两件事没做：一是内部证书的吊销策略还没想清楚，目前只要求根本不会把根证书的私钥泄露出去；二是内网服务的 DNS 仍然依赖路由器的静态记录，之后可能换成本地 DNS 服务统一管理。下周再看。

## 相关文章

- [本周实验：用 WireGuard 把两台机器连成一张内网](https://daily.xplanc.org/zh/每周报告/本周实验：用-WireGuard-把两台机器连成一张内网.md)
- [本周保养：给日志装一个自动修剪器](https://daily.xplanc.org/zh/每周报告/本周保养：给日志装一个自动修剪器.md)
- [本周替换：crontab 退休，systemd timer 上岗](https://daily.xplanc.org/zh/每周报告/本周替换：crontab-退休，systemd-timer-上岗.md)
- [本周整理：让 Git 钩子跟着仓库走](https://daily.xplanc.org/zh/每周报告/本周整理：让-Git-钩子跟着仓库走.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
