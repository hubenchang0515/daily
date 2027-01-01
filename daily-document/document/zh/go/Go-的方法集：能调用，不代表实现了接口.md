> 原文链接：[Go 的方法集：能调用，不代表实现了接口 - 码日新 · 每日文章](https://daily.xplanc.org/zh/go/Go-的方法集：能调用，不代表实现了接口.md)

---

# Go 的方法集：能调用，不代表实现了接口

给计数器写一个 `Inc` 方法，然后在变量上调用，代码能编译；可一旦把它放进接口变量，编译器就会报错。问题通常不在接口定义，而在于：`T` 和 `*T` 的方法集并不相同。

## 先看一个最小例子

```go
package main

import "fmt"

type Counter struct {
    n int
}

func (c *Counter) Inc() {
    c.n++
}

type Incer interface {
    Inc()
}

func main() {
    var c Counter
    c.Inc() // 可以调用

    var i Incer = &c // 可以
    i.Inc()

    // var bad Incer = c // 编译错误
    fmt.Println(c.n) // 2
}
```

取消最后一行的注释，会得到类似这样的错误：

```text
Counter does not implement Incer (method Inc has pointer receiver)
```

`c.Inc()` 明明也能调用，为什么 `Counter` 却不满足 `Incer`？

## 规则藏在方法集里

Go 规定：

| 方法声明 | 属于 `T` 的方法集 | 属于 `*T` 的方法集 |
| --- | --- | --- |
| `func (T) M()` | 是 | 是 |
| `func (*T) M()` | 否 | 是 |

接口赋值检查的是类型的方法集。`Inc` 的接收者是指针，所以它只属于 `*Counter`，不属于 `Counter`。`var bad Incer = c` 因此不成立。

注意，即使 `c` 是一个可以直接取地址的变量，接口赋值也不会帮你隐式取地址：

```go
var c Counter
var i Incer = c  // 错
var j Incer = &c // 对
```

`&c` 和 `c` 指向的是同一份数据，所以通过 `j.Inc()` 修改后，`c.n` 也会变。

## 能调用，是因为另一条规则

普通方法调用允许一种简写：

```go
c.Inc()
// 等价于
(&c).Inc()
```

前提是 `c` 可寻址。下面的代码就不行：

```go
func newCounter() Counter {
    return Counter{}
}

newCounter().Inc() // 编译错误：返回值不可寻址
```

所以，“能写 `c.Inc()`”和“`Counter` 实现了 `Incer`”是两件事：前者依赖表达式可寻址，后者只看类型的方法集。

## 换了值接收者，改的又是副本

另一个方向的坑更隐蔽：

```go
func (c Counter) Inc() {
    c.n++
}

func main() {
    var c Counter
    c.Inc()
    fmt.Println(c.n) // 0
}
```

值接收者拿到的是副本，方法里改的是副本。通过接口调用也一样：

```go
var i Incer = c
i.Inc()
fmt.Println(c.n) // 0
```

接口里存的是赋值那一刻的副本，和原来的 `c` 已经分开。需要修改状态时，应该使用指针接收者，并让构造出来的对象以指针形式流动。

## 两个高频现场

### 1. map 里的值不能直接调用指针方法

```go
counters := map[string]Counter{
    "a": {},
}

counters["a"].Inc() // 编译错误：map 元素不可寻址
```

map 元素不能取地址，因此无法使用 `(&counters["a"]).Inc()` 这种简写。可以改存指针：

```go
counters := map[string]*Counter{
    "a": {},
}

counters["a"].Inc() // 编译通过，修改的是同一个对象
```

切片元素则是可寻址的，`s[0].Inc()` 可以工作。但要注意：

```go
for _, c := range s {
    c.Inc() // 改的是循环变量副本
}
```

要修改原元素，应写成：

```go
for i := range s {
    s[i].Inc()
}
```

### 2. 嵌入字段也会影响方法集

```go
type Base struct{}

func (*Base) Ping() {}

type Child struct {
    Base
}

type Pinger interface {
    Ping()
}

var _ Pinger = &Child{} // 可以
// var _ Pinger = Child{} // 编译错误
```

`Child` 嵌入了 `Base`，指针方法 `Ping` 被提升到了 `*Child`，但没有提升到 `Child`。如果写成 `struct{ *Base }`，值类型和指针类型都会获得 `Ping`，不过零值的 `Child` 里那个嵌入指针是 `nil`，调用前要先初始化。

## 实际写代码时怎么选

- 方法会修改接收者：用指针接收者，构造函数也返回指针。
- 方法只读且结构体较小：可以用值接收者，这样 `T` 和 `*T` 都能满足接口。
- 需要修改容器里的对象：map 存指针，切片注意 `range` 副本。
- 用编译期断言检查接口实现：

```go
var _ Incer = (*Counter)(nil) // 检查 *Counter
// var _ Incer = Counter{}    // 检查 Counter
```

第二行是否保留，取决于你到底希望哪个类型实现接口。方法调用能不能通过，和类型有没有实现接口，是编译器分别检查的两件事。

## 相关文章

- [Go 的 close：关掉 channel 之后发生的事](https://daily.xplanc.org/zh/go/Go-的-close：关掉-channel-之后发生的事.md)
- [Go 的 defer：return 之后发生的事](https://daily.xplanc.org/zh/go/Go-的-defer：return-之后发生的事.md)
- [Go 发 HTTP 请求后，忘了关 Body 会发生什么](https://daily.xplanc.org/zh/go/Go-发-HTTP-请求后，忘了关-Body-会发生什么.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
