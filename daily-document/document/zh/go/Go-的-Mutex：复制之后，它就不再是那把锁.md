> 原文链接：[Go 的 Mutex：复制之后，它就不再是那把锁 - 码日新 · 每日文章](https://daily.xplanc.org/zh/go/Go-的-Mutex：复制之后，它就不再是那把锁.md)

---

# Go 的 Mutex：复制之后，它就不再是那把锁

一段代码里 `Lock`、`Unlock`、`defer` 一个不缺，跑起来却稳定地少算一半；另一段代码加锁加得更认真，却直接报出 `fatal error: concurrent map writes`。这两类问题的根源通常相同：**代码里的锁被悄悄复制了**。`sync.Mutex` 的文档第一句就写着 “must not be copied after first use”，但 Go 的赋值、传参、值接收者、接口装箱都在做复制，而且不会报错。这篇文章从两个真实的失败现场出发，说明复制之后到底发生了什么，以及怎么让工具替你抓住它。

## 第一现场：值接收者

```go
package main

import (
	"fmt"
	"sync"
)

type Counter struct {
	mu sync.Mutex
	n  int
}

// 值接收者：每次调用都会复制一份 Counter，连那把锁一起复制
func (c Counter) Inc() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.n++
}

func main() {
	var c Counter
	var wg sync.WaitGroup
	for i := 0; i < 1000; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			c.Inc()
		}()
	}
	wg.Wait()
	fmt.Println(c.n) // 0
}
```

1000 个 goroutine 各加一次，输出是 `0`。原因很直接：`Inc` 的接收者是值，`c.n++` 改的是副本里的 `n`，外面那个 `c.n` 从头到尾没人碰过。锁也一样，锁住的是副本里的 `mu`。

这段代码还有一个更隐蔽的特点：**`go run -race` 不会报警**。所有 goroutine 都只读外层的 `c`、只写自己的副本，没有并发访问同一块内存，竞态检测器无事可做。加锁的语法完全正确，错误却在类型签名上。

改成指针接收者即可：

```go
func (c *Counter) Inc() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.n++
}

// 调用方也要拿地址
c := &Counter{}
```

## 第二现场：字段是引用类型时

把计数器换成 map，问题就从“算错”升级成“崩溃”：

```go
type Registry struct {
	mu sync.Mutex
	m  map[string]int
}

func (r Registry) Set(k string, v int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.m[k] = v // m 是 map，副本和外层指向同一个 hmap
}
```

map 是引用类型，副本里的 `r.m` 和外层指向同一份数据，所以写入确实落到了共享的 map 上；但 `r.mu` 是各自一份，锁根本没有起到互斥作用。多个 goroutine 同时写同一个 map，运行时通常直接以：

```text
fatal error: concurrent map writes
```

结束，这个错误由运行时主动 `throw`，`recover` 接不住。加 `-race` 时，也可能先看到一份 `WARNING: DATA RACE` 报告，取决于哪个检查先撞上。

**值接收者并不会让字段变成副本，它只复制结构体本身**。指针、map、slice、channel 这些字段复制后仍指向同一份底层数据，值类型字段才是真正的副本。这解释了为什么有的复制“看起来能用”，直到并发上来才炸。

## 复制一把锁的时候，复制了什么

`sync.Mutex` 的内部只有两个字段：

```go
type Mutex struct {
	state int32
	sema  uint32
}
```

`state` 里除了锁定位，还有唤醒标志和等待者计数。复制一个**未使用过**的锁是安全的，零值就是未加锁状态，这也是 `var mu sync.Mutex` 能直接用的原因。但复制一个**已经加锁**的锁，副本的 `state` 里同样带着“已锁定”这一位：

```go
func main() {
	var mu sync.Mutex
	mu.Lock()

	cp := mu    // 复制一把锁着的锁
	cp.Unlock() // 解开的是 cp
	cp.Unlock() // fatal error: sync: unlock of unlocked mutex
}
```

如果反过来对副本再加一次锁，就会直接卡死：

```go
var mu sync.Mutex
mu.Lock()
cp := mu
cp.Lock() // 副本认为自己已被持有，永久阻塞
```

等待者的情况更糟：阻塞在信号量上的 goroutine 等的是原来那个 `sema` 地址，而解锁可能发生在副本上，于是唤醒丢失，双方一起挂住。这类问题没有固定表现，只保证一件事：**行为不可预期**。

## 复制藏在哪些地方

| 场景 | 是否复制 | 典型后果 |
| --- | --- | --- |
| 值接收者方法 | 是 | 锁的是副本，修改丢失 |
| 结构体按值传参 | 是 | 被调函数里的锁形同虚设 |
| 从函数按值返回结构体 | 是 | 锁未用过则安全，用过则分裂 |
| `for _, v := range []T` | 是 | 对 `v` 的修改不写回 |
| 存入 `interface{}` / `any` | 是 | 断言取回的是另一份 |
| 匿名嵌入 `sync.Mutex` 后复制外层 | 是 | 锁和公开的 `Lock` 一起被带走 |

`sync.WaitGroup` 同理，而且失败方式更安静：

```go
func work(wg sync.WaitGroup) { // 传值
	defer wg.Done()
	// ...
}

var wg sync.WaitGroup
wg.Add(1)
go work(wg)
wg.Wait() // 永远等下去：计数减在了副本上
```

外层的计数器始终是 1，`Wait` 不会返回。这类 bug 在测试里表现为“偶尔超时”，很容易被当成环境问题。

匿名嵌入还有个 API 层面的副作用：

```go
type Cache struct {
	sync.Mutex // 不推荐
	data map[string]string
}
```

`Cache` 从此对外暴露 `Lock` 和 `Unlock`，调用方可以绕过你的方法直接改内部状态；复制 `Cache` 时锁也跟着复制。改成命名字段 `mu sync.Mutex`，把加锁收进自己的方法里。

## 让工具替你抓

第一道防线是 `go vet` 的 copylocks 分析器，它专门检查“含 `Lock` 方法的类型被按值传递”：

```text
$ go vet ./...
./main.go:15:16: Inc passes lock by value: main.Counter contains sync.Mutex
```

值接收者、按值传参、`fmt.Println(c)` 这类调用都会被点出来。把它放进 CI，成本几乎为零：

```bash
go vet ./... && go test -race ./...
```

第二道防线是 `-race`，但它只能发现“同一块内存被并发读写”，抓不到“各锁各的副本”这种逻辑错误，所以两者不能互相替代。

第三道是类型设计上的约定，写代码时就能避免：

- 含锁的类型，方法一律用指针接收者，构造函数返回 `*T` 而不是 `T`；
- 需要值语义时，提供显式的 `Clone()`，并在文档里写清“复制前锁必须空闲”；
- `WaitGroup`、`Once`、`RWMutex`、`sync.Map` 一律当指针用，别放进按值传递的结构体；
- 结构体里放锁时用命名字段，不要匿名嵌入；
- 代码评审时看到 `func (x T)` 且 `T` 里有 `sync.` 开头的字段，先停下来看一眼。

## 小结

`sync.Mutex` 是一个普通的结构体值，Go 的复制语义对它一视同仁。值接收者、按值传参、接口装箱都会复制它，而复制之后的两把锁互不相识：该互斥的地方没有互斥，该唤醒的等待者没人唤醒。判断标准很简单：**一个类型只要带 `Lock` 方法，就应该以指针的形式存在**；剩下的交给 `go vet` 和 `-race` 守住。

## 相关文章

- [Go 的 map 被并发写时，为什么连 recover 都救不了](https://daily.xplanc.org/zh/go/Go-的-map-被并发写时，为什么连-recover-都救不了.md)
- [Go 的 defer：return 之后发生的事](https://daily.xplanc.org/zh/go/Go-的-defer：return-之后发生的事.md)
- [Go 切片实战：append 之后，原数组为什么变了](https://daily.xplanc.org/zh/go/Go-切片实战：append-之后，原数组为什么变了.md)
- [Go 的 close：关掉 channel 之后发生的事](https://daily.xplanc.org/zh/go/Go-的-close：关掉-channel-之后发生的事.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
