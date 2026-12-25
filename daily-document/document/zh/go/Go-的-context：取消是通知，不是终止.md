> 原文链接：[Go 的 context：取消是通知，不是终止 - 码日新 · 每日文章](https://daily.xplanc.org/zh/go/Go-的-context：取消是通知，不是终止.md)

---

# Go 的 context：取消是通知，不是终止

线上常见一幕：接口设置了 2 秒超时，日志里也确实打印了 `context deadline exceeded`，可后台的 goroutine 仍在跑，数据库查询还在继续，甚至往一个早已关闭的连接里写数据。问题通常不在 `context` 本身，而在于把“取消”理解成了“强行终止”。

`context.Context` 传递的只是一个信号：该停了。至于谁停下来、多快停下来，取决于代码有没有监听这个信号。

## 一条取消链长什么样

`context` 包的核心接口很小：

```go
type Context interface {
	Deadline() (deadline time.Time, ok bool)
	Done() <-chan struct{}
	Err() error
	Value(key any) any
}
```

`Done()` 返回一个只读 channel，取消发生时它被关闭；`Err()` 在取消后返回原因，手动取消是 `context.Canceled`，超时是 `context.DeadlineExceeded`。`context.Background()` 和 `context.TODO()` 是根节点，永远不会被取消。

下游节点由 `WithCancel`、`WithTimeout`、`WithDeadline`、`WithValue` 创建。取消方向是单向的：父节点取消，所有子节点跟着取消；子节点取消，父节点不受影响。`WithTimeout` 本质上就是 `WithDeadline(now + timeout)`，如果父节点已经有更早的截止时间，子节点继承更早的那个。

下面这个例子让生产者和消费者共享同一个 250 毫秒超时的上下文：

```go
package main

import (
	"context"
	"fmt"
	"time"
)

func worker(ctx context.Context, jobs <-chan int, done chan<- struct{}) {
	defer close(done)
	for {
		select {
		case <-ctx.Done():
			fmt.Println("worker 退出:", ctx.Err())
			return
		case job, ok := <-jobs:
			if !ok {
				return
			}
			select {
			case <-time.After(100 * time.Millisecond):
				fmt.Println("处理完成:", job)
			case <-ctx.Done():
				fmt.Println("处理中断:", job, ctx.Err())
				return
			}
		}
	}
}

func main() {
	ctx, cancel := context.WithTimeout(context.Background(), 250*time.Millisecond)
	defer cancel()

	jobs := make(chan int)
	done := make(chan struct{})
	go worker(ctx, jobs, done)

loop:
	for i := 0; i < 10; i++ {
		select {
		case jobs <- i:
		case <-ctx.Done():
			fmt.Println("停止投递:", ctx.Err())
			break loop
		}
	}

	<-done
	fmt.Println("主函数结束")
}
```

运行后大约在第 250 毫秒，生产者的发送操作和 worker 的等待会同时被 `<-ctx.Done()` 唤醒，各自退出。注意，取消并没有让 goroutine 强行终止；它只是关闭了 Done 返回的 channel。worker 是因为在 `select` 里监听了 `ctx.Done()` 才停下来的。

## 为什么 Done 关了，程序还在跑

这是 `context` 最容易踩的坑：**取消是协作式的**。`Done()` 关闭后，如果某段代码正阻塞在一个不接收 `context` 的调用上，它不会自己醒过来。

| 阻塞操作 | 会响应取消的写法 |
| --- | --- |
| `time.Sleep(5 * time.Second)` | `select` 等待 `time.After` 和 `ctx.Done()` |
| `http.Get(url)` | `http.NewRequestWithContext(ctx, ...)` 后调用 `Do` |
| `db.Query(sql)` | `db.QueryContext(ctx, sql)` |
| `exec.Command("tool")` | `exec.CommandContext(ctx, "tool")` |
| `net.Dial("tcp", addr)` | `(&net.Dialer{}).DialContext(ctx, "tcp", addr)` |
| `ch <- v` / `<-ch` | 和 `<-ctx.Done()` 一起放进 `select` |

`http.Get` 内部用的是 `context.Background()`，在外面套一层 `WithTimeout` 对它毫无影响。正确做法是把请求和上下文绑在一起：

```go
ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
defer cancel()

req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
if err != nil {
	return err
}
resp, err := http.DefaultClient.Do(req)
```

`exec.CommandContext` 在取消时会杀掉子进程，但读取其输出管道的 goroutine 仍可能短暂存在，需要等 `Wait` 返回才算真正清理完。`sync.Mutex.Lock`、磁盘 IO 等少数操作没有可取消版本，只能靠缩短临界区或拆分任务来控制影响范围。

## cancel 不调用，漏的是资源

`WithCancel`、`WithTimeout`、`WithDeadline` 返回的 `cancel` 函数不只是“取消”：它还负责把子节点从父节点上注销、停止定时器。函数提前返回时如果忘了调用，子节点会一直挂在父节点上，直到父节点被取消；而 `context.Background()` 永远不会取消，这部分内存和定时器就一直留着。

常见写法是 `defer cancel()`，但放进循环里要小心：

```go
for _, u := range urls {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel() // 整个函数返回时才执行，不是每轮结束执行
	fetch(ctx, u)
}
```

改成每轮显式清理，或者用一个小函数包起来：

```go
for _, u := range urls {
	func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		fetch(ctx, u)
	}()
}
```

`go vet ./...` 会检查 `lostcancel`，但只覆盖直接丢弃 `cancel` 的情况；循环里延迟释放这种更隐蔽的问题，还是得靠人看。

## Value 的用途：传递元数据，不能替代参数

`context.Value` 常被拿来传各种业务参数，最后函数签名变成了 `func Do(ctx context.Context)`，而真正的入参藏在上下文里。官方定位很明确：`Value` 用于请求范围内的元数据，例如 trace ID、认证信息，不应该替代函数参数，也不应该用来传递可选配置或依赖对象。

键的类型也有讲究。`ctx.Value` 用 `==` 比较键，如果两个包都用了字符串 `"userID"` 作键，值会互相覆盖，`go vet` 也会对内置类型键报警。惯例是定义未导出的类型：

```go
type userIDKey struct{}

func WithUserID(ctx context.Context, id int) context.Context {
	return context.WithValue(ctx, userIDKey{}, id)
}

func UserID(ctx context.Context) (int, bool) {
	id, ok := ctx.Value(userIDKey{}).(int)
	return id, ok
}
```

查找 `Value` 会沿着父节点一路向上，层级越深、调用越频繁，成本越高。塞进去的值也应当视为只读，放入指针并在别处修改，很容易变成数据竞争。

## 取消原因，不止一种错误

Go 1.20 增加了 `context.WithCancelCause` 和 `context.Cause`。`ctx.Err()` 仍然只返回固定的 `context.Canceled` 或 `context.DeadlineExceeded`，而 `Cause` 可以带上自定义原因：

```go
ctx, cancel := context.WithCancelCause(context.Background())
cancel(errors.New("库存不足"))
fmt.Println(ctx.Err())           // context canceled
fmt.Println(context.Cause(ctx))  // 库存不足
```

需要注意两点：`Cause` 在未取消时返回 `nil`；父节点取消时，子节点的 `Cause` 返回父节点传播下来的原因。它适合在超时和主动取消之外区分“为什么取消”，但不建议用它传播业务错误，业务错误仍应通过返回值传递。

另外，Go 1.21 提供了 `context.WithoutCancel`：它保留原有 `Value`，但不再跟随父上下文取消。如果处理完请求后还要异步写审计日志，又不想被客户端断开打断，可以用它把这段任务从请求生命周期里摘出来。

## 几条落地规则

- `context.Context` 作为第一个参数传入，命名为 `ctx`，不要塞进 struct 字段。
- `main`、测试入口用 `context.Background()`；不确定该用哪个时用 `context.TODO()`，不要传 `nil`。
- 每个 `cancel` 都要有归宿：`defer cancel()`，循环中每轮结束就调用。
- 下游函数不要偷偷换成 `context.Background()`；`net/http` 处理器直接用 `r.Context()`。
- 收到 `<-ctx.Done()` 后尽早返回，错误返回 `ctx.Err()`，不要返回 `nil` 假装成功。
- `Value` 只放请求范围的元数据，键使用未导出类型，业务参数老老实实写进函数签名。

`context` 不是终止按钮，而是一份协作约定。把这份约定一路传到最底层的阻塞点，并让每一层都真的响应它，超时和断开才会按预期生效。

## 相关文章

- [Go 的 goroutine 泄漏：没人接收的消息去哪了](https://daily.xplanc.org/zh/go/Go-的-goroutine-泄漏：没人接收的消息去哪了.md)
- [nil 指针，为什么不等于 nil](https://daily.xplanc.org/zh/go/nil-指针，为什么不等于-nil.md)
- [Go 发 HTTP 请求后，忘了关 Body 会发生什么](https://daily.xplanc.org/zh/go/Go-发-HTTP-请求后，忘了关-Body-会发生什么.md)
- [循环变量只有一个：读懂 Go 的 for range](https://daily.xplanc.org/zh/go/循环变量只有一个：读懂-Go-的-for-range.md)
- [Go 的 defer：return 之后发生的事](https://daily.xplanc.org/zh/go/Go-的-defer：return-之后发生的事.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
