> 原文链接：[Go 发 HTTP 请求后，忘了关 Body 会发生什么 - 码日新 · 每日文章](https://daily.xplanc.org/zh/go/Go-发-HTTP-请求后，忘了关-Body-会发生什么.md)

---

# Go 发 HTTP 请求后，忘了关 Body 会发生什么

写 Go 的 HTTP 客户端时，很多人都见过这样的模式：`defer resp.Body.Close()`。它看起来像样板代码，删掉似乎也不会立刻出事，于是偶尔被遗忘，或者被放在了错误的位置。问题在于，`resp.Body` 不是一个普通的返回值。它背后连着一条真实的网络连接，而连接能不能被复用，取决于你有没有把它正确收尾。

这篇文章把这件事拆开讲清楚：为什么要关闭 Body，只调用 `Close()` 够不够，遗漏它时会发生什么，以及在真实代码里应该怎么写。

## 一个看起来没问题的请求

先看一段常见代码：

```go
package main

import (
	"fmt"
	"net/http"
)

func main() {
	resp, err := http.Get("https://example.com")
	if err != nil {
		panic(err)
	}

	fmt.Println(resp.Status)
}
```

这段代码能跑，状态码也能正常打印。短程序里它甚至不会暴露任何问题：进程退出后，连接自然被操作系统回收。但如果同样的写法出现在长期运行的服务里，比如每秒发起几十次请求的爬虫、调用下游 API 的网关、定时轮询的任务，麻烦就会慢慢积累。

Go 的 `http.Client` 默认会复用连接。HTTP/1.1 的 keep-alive 允许同一个 TCP 连接连续处理多个请求，这能省掉重复建立连接、TLS 握手的开销。连接复用的前提是：上一条响应已经被完整消费，连接可以回到空闲池，等待下一次请求。

`resp.Body` 没有被读完、也没有被关闭时，Transport 无法确认这条连接还能不能安全复用。结果通常是连接不能回池，只能被丢弃。请求越多，打开的连接越多，文件描述符、内存和对端资源也跟着涨。

## 连接为什么没有被复用

可以把 `http.Transport` 想象成一个连接管理员。每次请求结束后，它会问一个问题：这条连接还能继续用吗？

能继续用的条件很直接：

| 条件 | 原因 |
| --- | --- |
| 响应体被读到 `io.EOF` | Transport 知道这条响应的数据已经完整收完 |
| 响应体被关闭 | 调用方明确表示不再读取 |
| 连接状态仍然正常 | 没有超时、协议错误或对端异常关闭 |

如果你既不读完，也不关闭，Transport 就拿不到“这条连接已经干净”的信号。为了避免把残留数据混进下一次响应，它宁愿放弃这条连接。

下面这个例子可以观察到连接复用的差异。它启动一个本地服务器，并用自定义 Transport 限制每个主机的空闲连接数：

```go
package main

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
)

func newClient() *http.Client {
	return &http.Client{
		Transport: &http.Transport{
			MaxIdleConnsPerHost:   1,
			MaxConnsPerHost:       2,
			DisableKeepAlives:     false,
			ForceAttemptHTTP2:     false,
			ResponseHeaderTimeout: 0,
		},
	}
}

func main() {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		fmt.Fprintln(w, "hello")
	}))
	defer srv.Close()

	client := newClient()

	for i := 1; i <= 3; i++ {
		resp, err := client.Get(srv.URL)
		if err != nil {
			fmt.Println("request", i, "err:", err)
			continue
		}
		fmt.Println("request", i, resp.Status, "proto:", resp.Proto)
		// 故意不处理 resp.Body
	}
}
```

这个例子本身不会每次都戏剧性地报错，因为 Go 的运行时、连接池状态和服务器行为都会影响结果。重点不在“立刻崩溃”，而在于：你把连接复用这件事交给了运气。服务负载一高，或者下游响应体更大、请求更频繁时，未回收的连接就会变成真实故障。

## 不只是 Close：不读完也会出事

很多人知道要 `Close()`，但还有一个容易忽略的细节：**关闭之前，最好把剩余响应体读完**。

原因是 HTTP/1.1 连接要复用，必须把当前响应的剩余字节从连接里消费掉。否则下一次从同一条连接读取时，读到的可能是上一条响应的尾巴。

Go 的 Transport 在你关闭 Body 时会尝试帮你处理：如果剩余数据不多，它会尝试读掉一小部分，让连接还能回池。但这不是无限制的承诺。响应体很大、你读了一半就关闭，或者服务端还在持续发送数据时，连接往往无法复用。

正确的做法是：不需要响应内容时，主动丢弃剩余数据，再关闭。

```go
resp, err := client.Get(url)
if err != nil {
	return err
}
defer resp.Body.Close()

_, err = io.Copy(io.Discard, resp.Body)
if err != nil {
	return err
}
```

`io.Discard` 是一个写入黑洞，实现了 `io.Writer`，任何写入都会被丢弃。把响应体拷贝到它里面，就等于把剩余数据读完，但不会在内存里额外保留内容。

这段代码看起来多了一步，但它表达的意图很明确：我不关心内容，但我关心连接能干净地回到池里。

## 正确的处理方式

实际项目里，可以把 HTTP 响应处理固定成一个模板。关键不在模板本身，而在每一步都有明确理由。

```go
package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"time"
)

func fetchText(ctx context.Context, client *http.Client, url string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", fmt.Errorf("build request: %w", err)
	}

	resp, err := client.Do(req)
	if err != nil {
		return "", fmt.Errorf("do request: %w", err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", fmt.Errorf("read body: %w", err)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return "", fmt.Errorf("unexpected status: %s: %s", resp.Status, string(body))
	}

	return string(body), nil
}

func main() {
	client := &http.Client{Timeout: 5 * time.Second}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()

	text, err := fetchText(ctx, client, "https://example.com")
	if err != nil {
		fmt.Println("error:", err)
		return
	}

	fmt.Println(len(text))
}
```

这段代码里有几个值得保留的习惯：

- **先检查 `err`，再碰 `resp`**。请求失败时，`resp` 可能是 `nil`，不要急着 `defer resp.Body.Close()`。
- **拿到 `resp` 后立即 `defer resp.Body.Close()`**。把关闭放在错误检查之后、读取之前，能避免中途返回时遗漏。
- **读取 Body**。即使你只关心状态码，也至少把 Body 读完或丢弃。
- **检查状态码**。`http.Get` 和 `client.Do` 只在网络层或协议层失败时返回错误，`404`、`500` 这类 HTTP 错误不会作为 `err` 返回。
- **给请求加超时**。没有超时的请求可能长时间挂住，连接也会一直占着。

如果你不需要 Body 内容，模板可以更轻：

```go
resp, err := client.Do(req)
if err != nil {
	return err
}
defer resp.Body.Close()

_, _ = io.Copy(io.Discard, resp.Body)

if resp.StatusCode != http.StatusOK {
	return fmt.Errorf("unexpected status: %s", resp.Status)
}
```

这里即使丢弃内容，也保留了状态码检查。很多接口在错误时会把诊断信息放在响应体里，如果你要记录日志，可以把 `io.Discard` 换成 `io.LimitReader`，避免把超大错误响应全部读进内存：

```go
limit := io.LimitReader(resp.Body, 1<<20) // 最多读取 1MB
msg, err := io.ReadAll(limit)
if err != nil {
	return fmt.Errorf("read error body: %w", err)
}
_, _ = io.Copy(io.Discard, resp.Body) // 继续排空，便于连接复用
```

## 容易踩坑的几个边界

### 1. 关闭的是 Body，不是连接本身

`resp.Body.Close()` 的语义是“我不再读取这个响应体”。它不等于强制关闭底层 TCP 连接。连接是否复用，由 Transport 根据读取状态、协议、配置和连接健康状况决定。你能做的是把连接交还时保持干净，而不是手动管理每条 TCP 连接。

### 2. 不要在 Close 后再读 Body

这听起来显然，但在重构后很常见：前面已经 `defer resp.Body.Close()`，后面又在另一个函数里读取 `resp.Body`。关闭后的读取会失败，问题往往表现为偶发的空数据或错误。Body 的生命周期应该和单次响应处理保持一致。

### 3. 重定向和错误响应也要处理

使用默认客户端时，某些重定向会自动跟随，最终你拿到的是最后一次响应。只要 `Do` 返回了非 `nil` 的 `resp`，即使你不喜欢这个状态码，也应该正常关闭它的 Body。

一个容易出错的写法是：

```go
resp, err := client.Do(req)
if err != nil {
	return err
}
if resp.StatusCode != http.StatusOK {
	return fmt.Errorf("bad status: %d", resp.StatusCode) // Body 没关
}
defer resp.Body.Close()
```

当状态码不是 200 时，这个函数直接返回，Body 没有关闭。正确顺序应该是先 `defer resp.Body.Close()`，再判断状态码。

### 4. 自定义 Transport 时别忘了全局后果

`http.DefaultClient` 使用 `http.DefaultTransport`，它有合理的默认值。自己创建 `Transport` 时，`MaxIdleConns`、`MaxIdleConnsPerHost`、`IdleConnTimeout` 等参数会影响连接池行为。即使你正确关闭了 Body，不合理的连接池配置也可能导致连接频繁新建，或者空闲连接堆积。排查问题时，要把“是否正确读完关闭”和“连接池如何配置”分开看。

## 一个简单的排查清单

遇到 HTTP 客户端连接数上涨、文件描述符增长、下游出现大量短连接时，可以按这个顺序检查：

```text
1. 每个返回 resp != nil 的请求，是否都执行了 resp.Body.Close()？
2. Close 之前，是否把不需要的响应体读完或丢弃？
3. 状态码异常分支是否也关闭了 Body？
4. client 是否设置了合理的 Timeout 或请求 Context？
5. Transport 的连接池参数是否符合实际并发？
```

这五项里，前两项最常见，也最容易在代码评审中被忽略。它们不会让程序立刻崩溃，所以经常在压测、夜间任务或者线上流量高峰才露面。

## 结尾前再看一眼那行 defer

`defer resp.Body.Close()` 不是仪式感代码。它是在告诉 HTTP Transport：这个响应我已经处理完了，连接可以回收或者复用。少了读取和关闭，Go 不是不会帮你做任何事，而是只能在有限条件下帮你兜底；一旦请求量上来，这点不确定性就会变成连接泄漏。

下次写 HTTP 请求时，可以把顺序记成一句话：**先判断错误，再关闭 Body；不需要内容，也要读完再走。**

## 相关文章

- [Go 切片实战：append 之后，原数组为什么变了](https://daily.xplanc.org/zh/go/Go-切片实战：append-之后，原数组为什么变了.md)
- [Go 切片实战：扩容、共享底层数组与隐藏的内存泄漏](https://daily.xplanc.org/zh/go/Go-切片实战：扩容、共享底层数组与隐藏的内存泄漏.md)
- [循环变量只有一个：读懂 Go 的 for range](https://daily.xplanc.org/zh/go/循环变量只有一个：读懂-Go-的-for-range.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
