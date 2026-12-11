> 原文链接：[Go 的 close：关掉 channel 之后发生的事 - 码日新 · 每日文章](https://daily.xplanc.org/zh/go/Go-的-close：关掉-channel-之后发生的事.md)

---

# Go 的 close：关掉 channel 之后发生的事

凌晨收到一条告警：服务退出时 panic，堆栈里只有一行刺眼的 `send on closed channel`。代码不长，问题也不复杂——有人在接收端顺手把 channel 关了，而另一端还在往里发。

`close` 看起来只是个收尾动作，但它表达的含义很窄：**不会再有新的值被发送**。它不代表“清空”，不代表“释放”，更不代表“我要退出了”。把这几件事混在一起，panic 就来了。

## close 之后，读出来的是什么

先看一段能直接跑的代码：

```go
package main

import "fmt"

func main() {
    ch := make(chan int, 3)
    ch <- 1
    ch <- 2
    close(ch)

    fmt.Println("len:", len(ch)) // 2，缓冲区里还有值

    for v := range ch {
        fmt.Println("range:", v) // 1、2
    }

    v, ok := <-ch
    fmt.Println(v, ok) // 0 false
}
```

三个事实值得记牢：

1. **关闭不会丢掉缓冲区里的值**。接收方会先把剩下的值读完，之后才拿到零值。
2. **读一个已关闭且已排空的 channel 不会阻塞**，而是立刻返回元素类型的零值和 `ok == false`。
3. **关闭是一次广播**。所有阻塞在该 channel 上的接收者会同时被唤醒。

所以 `close` 真正的用途是“告诉接收方：数据到头了”。`for v := range ch` 能干净地退出，靠的就是这个信号。

## 三个 panic 和两个永久阻塞

channel 在 nil 和已关闭两种状态下，行为完全不同，混用是事故高发区：

| 操作 | nil channel | 已关闭的 channel |
| --- | --- | --- |
| 发送 `ch <- v` | 永久阻塞 | panic |
| 接收 `<-ch` | 永久阻塞 | 立即返回零值 |
| `close(ch)` | panic | panic |
| `len(ch)` / `cap(ch)` | 0 / 0 | 剩余缓冲数 / 容量不变 |

nil channel 的“永久阻塞”不是缺陷，反而常被用来关掉 `select` 的某个分支：

```go
var timeout <-chan time.Time // nil，这个 case 永远不会就绪
if d > 0 {
    timeout = time.After(d)
}

select {
case v := <-ch:
    fmt.Println(v)
case <-timeout: // d <= 0 时这一行等于不存在
    fmt.Println("timeout")
}
```

而已关闭的 channel 在 `select` 里**永远就绪**，这一点下面还会再提。

## 谁有权 close

一条几乎不会错的规则：**由发送方关闭，并且只关一次**。

Go 的类型系统已经帮你挡了一半：`close` 不能作用于只接收 channel，下面这行连编译都过不了。

```go
func consume(ch <-chan int) {
    for range ch {
    }
    // close(ch) // 编译错误：cannot close receive-only channel
}
```

但只要函数签名写成双向的 `chan int`，编译器就管不住了：

```go
func consume(ch chan int) {
    for range ch {
    }
    close(ch) // 能编译，但如果还有人在发，就轮到对方 panic
}
```

所以更稳妥的做法是：接收方一律用 `<-chan T`，从类型上断掉“接收方关 channel”的念头。

有多个发送者时，让“最后一个发送者”来关。常见写法是加一个只负责关闭的 goroutine：

```go
func main() {
    jobs := make(chan int)
    results := make(chan int)

    var wg sync.WaitGroup
    for i := 0; i < 3; i++ {
        wg.Add(1)
        go func() {
            defer wg.Done()
            for j := range jobs {
                results <- j * j
            }
        }()
    }

    // 等所有发送者退出，再关闭 results
    go func() {
        wg.Wait()
        close(results)
    }()

    go func() {
        for i := 0; i < 10; i++ {
            jobs <- i
        }
        close(jobs) // jobs 只有一个发送者，由它关闭
    }()

    for r := range results {
        fmt.Println(r)
    }
}
```

注意这里的分工：`jobs` 的发送者是那个循环，它关 `jobs`；`results` 的发送者是三个 worker，所以关闭动作交给 `wg.Wait()` 之后的协调者。谁发谁关，责任才清晰。

如果确实有多个 goroutine 直接往同一个 channel 写，又想在最后一个写完后关闭，可以用 `sync.Once` 包一层，但更推荐上面的“协调者”写法，逻辑更直白。

## 不必为了“释放”而 close

很多人带着文件句柄的直觉，觉得 channel 不关就会泄漏。其实不是：**只要 channel 不再被任何 goroutine 引用，它就会被 GC 回收**。真正会泄漏的是“还有 goroutine 阻塞在它上面”，那是 goroutine 泄漏，不是 channel 泄漏。

因此有两种场景要分开：

- **传数据**：用 `close` 告诉接收方“没有下一个了”，接收方用 `range` 或 `v, ok` 收尾。
- **发信号**：用 `close(done)` 做广播，比往 channel 里塞 N 个值简单得多，也不受接收者数量影响。

如果只是取消，优先用 `context`：

```go
ctx, cancel := context.WithCancel(context.Background())
defer cancel()

go func() {
    select {
    case <-ctx.Done():
        return
    case v := <-ch:
        handle(v)
    }
}()
```

`context` 管的是“这件事还要不要继续”，channel 管的是“数据流有没有结束”。两者职责不同，别用一个硬凑另一个。

## 已关闭的 channel 在 select 里永远就绪

这是最隐蔽的一类问题。看下面这段：

```go
for {
    select {
    case v, ok := <-ch:
        if !ok {
            return // 少了这一句
        }
        process(v)
    default:
        doSomethingElse()
    }
}
```

一旦 `ch` 被关闭，`case` 分支每次都就绪，`default` 再也轮不到，循环变成忙等，CPU 直接拉满。更麻烦的版本是关闭后忘记 `return`，程序看起来还在跑，其实一直在处理零值。

同理，`case <-done:` 在 `done` 关闭后永远就绪。如果它和别的分支放在一起，可能把其他分支“饿死”。要么在就绪后立刻退出，要么把 `done` 从 `select` 里摘掉。

排查这类问题，`go test -race` 只能发现数据竞争，发现不了忙等。更有效的手段是看 CPU profile：如果热点集中在一个空转的 `select` 上，基本就是它。

## 一张检查清单

写 channel 相关代码时，按顺序过一遍：

- 这个 channel 有几个发送者？关闭动作是否明确落在某一个发送者或协调者身上？
- 接收方是否用了 `<-chan T`，从类型上禁止它 close？
- 读取结束是否统一用 `range` 或 `v, ok` 判断，而不是靠“读不到就重试”？
- 关闭后用到的 `select` 分支，是否处理了“永远就绪”的情况？
- 这个 `close` 是为了结束数据流，还是为了取消？如果是后者，换成 `context` 是否更合适？

`close` 的语义只有一句话，但围绕它的约定不少。把“谁发送、谁关闭、谁负责退出”这三件事在代码里写清楚，`send on closed channel` 这类 panic 基本就不会再出现了。

## 相关文章

- [Go 切片实战：append 之后，原数组为什么变了](https://daily.xplanc.org/zh/go/Go-切片实战：append-之后，原数组为什么变了.md)
- [Go 的 goroutine 泄漏：没人接收的消息去哪了](https://daily.xplanc.org/zh/go/Go-的-goroutine-泄漏：没人接收的消息去哪了.md)
- [Go 切片实战：扩容、共享底层数组与隐藏的内存泄漏](https://daily.xplanc.org/zh/go/Go-切片实战：扩容、共享底层数组与隐藏的内存泄漏.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
