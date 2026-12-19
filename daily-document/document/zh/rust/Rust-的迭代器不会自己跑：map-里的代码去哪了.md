> 原文链接：[Rust 的迭代器不会自己跑：map 里的代码去哪了 - 码日新 · 每日文章](https://daily.xplanc.org/zh/rust/Rust-的迭代器不会自己跑：map-里的代码去哪了.md)

---

# Rust 的迭代器不会自己跑：map 里的代码去哪了

先看一段能编译、能运行、但输出会让人愣一下的代码：

```rust
fn main() {
    let nums = vec![1, 2, 3];

    nums.iter().map(|n| {
        println!("处理 {n}");
        n * 2
    });

    println!("结束");
}
```

运行结果只有一行 `结束`。`map` 里的 `println!` 一次都没执行。编译器倒是会提醒一句：

```text
warning: unused `Map` that must be used
```

很多人第一次遇到会以为是优化把代码删了，其实不是。`map` 从来就没有“执行”过，它只是造了一个值。

## 适配器搭管道，消费者才开水阀

Rust 的迭代器是惰性的。`iter()` 返回一个迭代器，`map`、`filter`、`take` 这些方法返回的是另一个迭代器，它们只描述“如果被推进，应该怎么算”，并不会主动推进。

真正让迭代器往前走的是 `next()`。所有消费者方法，最终都在替你调用 `next()`：

```rust
fn main() {
    let nums = vec![1, 2, 3];
    let mut doubled = nums.iter().map(|n| n * 2);

    assert_eq!(doubled.next(), Some(2));
    assert_eq!(doubled.next(), Some(4));
    assert_eq!(doubled.next(), Some(6));
    assert_eq!(doubled.next(), None);
}
```

每调一次 `next()`，`map` 才会从上游取一个元素、跑一次闭包。取完了返回 `None`，之后再调还是 `None`。

可以用一张表把常见方法分清楚：

| 类别 | 代表方法 | 是否推进迭代器 |
| --- | --- | --- |
| 适配器 | `map`、`filter`、`take`、`skip`、`chain`、`zip`、`enumerate`、`rev` | 否 |
| 消费者 | `collect`、`sum`、`count`、`fold`、`for_each`、`find`、`any`、`all`、`max`、`last` | 是 |

所以 `nums.iter().map(...)` 单独写一行，等价于把一段计算逻辑打包好放在桌上，然后转身走了。

顺带一提，用下划线接住也没用：

```rust
let _ = nums.iter().map(|n| n * 2); // 仍然不会执行
```

`let _ =` 只是压掉了 `must_use` 警告，不代表消费。

## for 循环就是不停调用 next

`for` 看起来像语法，其实也是消费者。下面两段是等价的：

```rust
let nums = vec![1, 2, 3];

for n in nums.iter().map(|n| n * 2) {
    println!("{n}");
}
```

```rust
let nums = vec![1, 2, 3];
let mut iter = nums.iter().map(|n| n * 2);

while let Some(n) = iter.next() {
    println!("{n}");
}
```

`for` 会先对右边的表达式调用 `IntoIterator::into_iter`，然后反复 `next()`，直到拿到 `None`。因此把 `map` 放进 `for` 的头部，管道就接上了水阀，代码立刻开始跑。

这也解释了一个常见困惑：`for` 循环结束后迭代器去哪了？被 `for` 消耗掉了。循环内部持有它的所有权，出了循环就没了。

## 惰性带来的三个真实坑

### 坑一：副作用放错位置

想在链式调用中间打印调试信息，正确的位置是 `inspect`，不是随手塞进 `map`：

```rust
let nums = vec![1, 2, 3];

let total: i32 = nums.iter()
    .inspect(|n| println!("看到 {n}"))
    .map(|n| n * 2)
    .sum();

assert_eq!(total, 12);
```

`inspect` 也是适配器，但它会在元素流经时执行闭包，前提仍然是整条链被消费。如果只写 `inspect` 不接消费者，一样什么都不打印。

### 坑二：提前终止，副作用只跑一半

消费者不一定会把迭代器走完。`find`、`any`、`all` 找到答案就停：

```rust
let nums = vec![1, 2, 3, 4, 5];

let first = nums.iter()
    .copied()
    .inspect(|n| println!("检查 {n}"))
    .find(|&n| n > 2);

assert_eq!(first, Some(3));
```

输出只有 `检查 1`、`检查 2`、`检查 3`。如果你在 `map` 里做的是“记录所有元素”这类副作用，后面两个元素根本没被处理。副作用应该放在最终消费者里，或者干脆用 `for` 写清楚。

### 坑三：无限迭代器接上 collect

惰性让无限序列成为可能，但前提是有人负责喊停：

```rust
let squares: Vec<u64> = (1u64..).map(|n| n * n).take(5).collect();
assert_eq!(squares, vec![1, 4, 9, 16, 25]);
```

`(1u64..)` 永远不会返回 `None`。去掉 `take(5)`，`collect` 会一直要元素，直到内存撑不住。写无限序列时，`take`、`find`、`any` 这类“会停”的操作必须出现在链上。

## 迭代器被 move 走之后

适配器方法大多接收 `self`，调用一次就把迭代器移走了：

```rust
let iter = 1..=10;
let head: Vec<i32> = iter.take(3).collect();
// let tail: Vec<i32> = iter.collect(); // 编译错误：iter 已被移走
```

如果只想取一部分、剩下的接着用，用 `by_ref()` 借一下：

```rust
let mut iter = 1..=10;

let head: Vec<i32> = iter.by_ref().take(3).collect();
let tail: Vec<i32> = iter.collect();

assert_eq!(head, [1, 2, 3]);
assert_eq!(tail, [4, 5, 6, 7, 8, 9, 10]);
```

`by_ref()` 返回 `&mut Self`，`take(3)` 消耗的是这个可变借用，借用结束，`iter` 还在。

## 惰性也是性能来源

适配器链不会为每一步生成中间 `Vec`。`map`、`filter`、`take` 都是零大小的包装，编译后通常被内联成一个循环，和手写 `for` 差别很小。真正分配内存的是 `collect`、`to_vec` 这类消费者。

惰性还带来短路。下面这个函数在遇到第一个解析失败时就返回，不会继续处理后面的字符串：

```rust
fn parse_all(input: &[&str]) -> Result<Vec<i32>, std::num::ParseIntError> {
    input.iter().map(|s| s.parse::<i32>()).collect()
}

fn main() {
    assert_eq!(parse_all(&["1", "2", "3"]), Ok(vec![1, 2, 3]));
    assert!(parse_all(&["1", "x", "3"]).is_err());
}
```

`collect::<Result<Vec<_>, _>>()` 背后是 `Result` 的 `FromIterator`：一旦拿到 `Err`，立刻停止收集并返回。这正是惰性加消费者组合出来的效果。

## 什么时候别硬写链式

链式调用适合“对每个元素做同样的变换，最后汇总”。遇到下面这些情况，`for` 往往更清楚：

- 循环体里有 `break`、`continue`，或者要同时更新多个外部变量；
- 需要在中间步骤打印日志、做 `?` 之外的错误处理；
- 逻辑分支多，闭包里再套闭包，读起来比命令式代码更累；
- 需要按索引访问前后元素，`windows`、`chunks` 又不合适。

链式不是“更 Rust”，只是另一种表达方式。编译器对两者的优化差不多，可读性才是选择标准。

## 判断准则

看到“代码写了却没执行”，先沿着链找消费者：有没有 `collect`、`sum`、`for`、`for_each`？如果没有，整条链只是被构造出来的一个值。

反过来，想延迟计算、想短路、想处理无限序列时，惰性就是特性而不是陷阱。记住一句话：**适配器负责描述，`next()` 负责推进，消费者负责开水阀。** 三者缺一，代码就停在原地。

## 相关文章

- [Rust 的 Drop 顺序：谁先走，谁后走](https://daily.xplanc.org/zh/rust/Rust-的-Drop-顺序：谁先走，谁后走.md)
- [Rust 闭包的三张面孔：Fn、FnMut 与 FnOnce](https://daily.xplanc.org/zh/rust/Rust-闭包的三张面孔：Fn、FnMut-与-FnOnce.md)
- [Rust 的整数溢出：debug 会崩，release 为什么不会](https://daily.xplanc.org/zh/rust/Rust-的整数溢出：debug-会崩，release-为什么不会.md)
- [写给线程的闭包，为什么带不走一个借用](https://daily.xplanc.org/zh/rust/写给线程的闭包，为什么带不走一个借用.md)
- [Rust 智能指针实战：Rc、RefCell 与循环引用](https://daily.xplanc.org/zh/rust/Rust-智能指针实战：Rc、RefCell-与循环引用.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
