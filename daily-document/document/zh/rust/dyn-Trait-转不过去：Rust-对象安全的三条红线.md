> 原文链接：[dyn Trait 转不过去：Rust 对象安全的三条红线 - 码日新 · 每日文章](https://daily.xplanc.org/zh/rust/dyn-Trait-转不过去：Rust-对象安全的三条红线.md)

---

# dyn Trait 转不过去：Rust 对象安全的三条红线

写图形编辑器或插件系统时，`Vec<Box<dyn Shape>>` 几乎是第一反应：圆、矩形、三角形都能塞进同一个集合，循环里统一调用 `area()`。直到某天你给 `Shape` 加了一个复制方法，或者一个泛型方法，编译器突然抛出一串 `E0038`：

```text
error[E0038]: the trait `Shape` cannot be made into an object
  = note: method `duplicate` has a `Self` return type
```

这是 Rust 的“对象安全”（现在更常叫 dyn 兼容性）在起作用。它不是在为难你，而是 `dyn Trait` 的底层表示决定了：**有些方法根本放不进虚函数表**。

## 从一个编译错误说起

先看能正常工作的版本：

```rust
trait Shape {
    fn area(&self) -> f64;
}

struct Circle(f64);

impl Shape for Circle {
    fn area(&self) -> f64 {
        std::f64::consts::PI * self.0 * self.0
    }
}

fn total_area(shapes: &[Box<dyn Shape>]) -> f64 {
    shapes.iter().map(|s| s.area()).sum()
}
```

现在给 `Shape` 加一个返回 `Self` 的方法：

```rust
trait Shape {
    fn area(&self) -> f64;
    fn duplicate(&self) -> Self;
}
```

`Vec<Box<dyn Shape>>` 立刻编译失败。原因很直接：集合里每个元素的实际类型不同，`Circle` 和 `Rect` 的大小也不同，而调用方只有 `&dyn Shape`，并不知道 `duplicate()` 会返回多大的值，也就不知道该在栈上留多少空间。

## vtable 里能放什么

`dyn Trait` 是一个“胖指针”：一个指针指向数据，另一个指针指向虚函数表。在 64 位平台上可以验证：

```rust
use std::mem::size_of;

fn main() {
    println!("{}", size_of::<&dyn Shape>());   // 16
    println!("{}", size_of::<Box<dyn Shape>>()); // 16
}
```

虚函数表是编译期生成的固定函数指针表，里面通常包括析构函数、大小、对齐方式，以及每个对象安全方法的地址。调用 `shape.area()` 时，实际执行的是“从 vtable 取出 `area` 的地址，再调用它”。

这张表有两个前提：

- 每个槽位对应一个确定的函数签名；
- 返回值和参数的大小必须在编译期已知。

泛型方法会按具体类型单态化出很多份函数，返回 `Self` 的方法则依赖具体类型的大小。它们都无法用“一个固定槽位”表示，所以只能被排除在 vtable 之外。

## 对象安全的三条红线

判断一个 trait 能不能变成 `dyn Trait`，主要看下面几类问题。

### 1. 方法签名里出现无法确定的 `Self`

典型例子是返回 `Self`：

```rust
trait Shape {
    fn area(&self) -> f64;
    fn duplicate(&self) -> Self;          // 不行
    fn combine(&self, other: &Self) -> f64; // 也不行，参数里出现了 Self
}
```

没有接收者的关联函数同样不行：

```rust
trait Shape {
    fn create() -> Self; // 没有 self，无法通过 dyn 分发
}
```

`PartialEq` 这类 trait 不能直接写成 `dyn PartialEq`，也是因为 `eq(&self, other: &Self)` 的参数里出现了 `Self`。

### 2. 方法本身带类型级泛型参数

```rust
use std::str::FromStr;

trait Parser {
    fn parse<T: FromStr>(&self, input: &str) -> Option<T>;
}
```

编译器需要为每个 `T` 生成不同版本的 `parse`，而 vtable 只能放一个固定地址。生命周期参数则不受影响，比如 `fn find<'a>(&self, s: &'a str) -> &'a str` 可以正常进入 vtable。

### 3. 关联常量与未指定的关联类型

关联常量没有统一的运行时取值，不能出现在虚函数表里。关联类型则必须在 `dyn` 类型中写清楚：

```rust
trait Producer {
    type Item;
    fn next(&mut self) -> Self::Item;
}

// 必须指定 Item
fn consume(mut p: Box<dyn Producer<Item = u32>>) -> u32 {
    p.next()
}
```

写成 `Box<dyn Producer>` 会报错，因为编译器不知道 `Item` 是什么。

## 用 `where Self: Sized` 把方法请出 vtable

有些方法在具体类型上很有用，但不需要通过 trait object 调用。可以给它们加上 `where Self: Sized`：

```rust
trait Shape {
    fn area(&self) -> f64;
    fn duplicate(&self) -> Self
    where
        Self: Sized;
}
```

这样 `duplicate` 不会进入 vtable，`Box<dyn Shape>` 可以继续使用，但只能调用 `area()`。`duplicate()` 只在具体类型上可用：

```rust
let c = Circle(2.0);
let copy = c.duplicate(); // 可以

let shape: Box<dyn Shape> = Box::new(Circle(2.0));
// shape.duplicate();     // 编译错误：dyn Shape 不满足 Sized
```

标准库里的 `Clone::clone` 返回 `Self`，所以 `Box<dyn Clone>` 不能直接使用。如果确实需要克隆 trait object，可以手写一个对象安全的包装 trait：

```rust
trait DynClone {
    fn clone_box(&self) -> Box<dyn DynClone>;
}

impl<T> DynClone for T
where
    T: Clone + 'static,
{
    fn clone_box(&self) -> Box<dyn DynClone> {
        Box::new(self.clone())
    }
}
```

更省事的做法往往是不克隆对象本身，而是用 `Arc<dyn Shape>` 共享所有权；克隆 `Arc` 只是增加引用计数，和 `Shape` 是否实现 `Clone` 无关。

## 泛型还是 dyn Trait

两者不是替代关系，而是各有适用场景：

| | 泛型 `T: Shape` | `dyn Shape` |
|---|---|---|
| 分发方式 | 静态分发，单态化 | 动态分发，查 vtable |
| 性能 | 容易内联和优化 | 有一次间接调用开销 |
| 二进制体积 | 每种类型生成一份代码 | 只保留一份调用路径 |
| 异构集合 | 不支持 | 支持 |
| 方法限制 | 几乎没有 | 必须满足对象安全 |

日常函数参数用 `impl Shape` 或 `<T: Shape>` 就够了；只有需要把不同类型放进同一个容器、或者需要在运行时决定行为时，才值得付出 `dyn` 的成本。

下次再遇到 `E0038`，可以按这个顺序排查：方法是否返回了 `Self` 或带类型级泛型？关联类型是否在 `dyn` 中写明？这个方法是否真的需要从 trait object 调用？如果答案是不需要，加上 `where Self: Sized` 即可；如果确实需要，就把它拆成另一个职责更单一、签名更固定的 trait。对象安全不是限制表达力，而是要求接口在擦除具体类型之后仍然能够被明确调用。

## 相关文章

- [一个下划线，让锁提前松开了](https://daily.xplanc.org/zh/rust/一个下划线，让锁提前松开了.md)
- [写给线程的闭包，为什么带不走一个借用](https://daily.xplanc.org/zh/rust/写给线程的闭包，为什么带不走一个借用.md)
- [&String 凭什么能传给 &str](https://daily.xplanc.org/zh/rust/&String-凭什么能传给-&str.md)
- [Rust 闭包的三张面孔：Fn、FnMut 与 FnOnce](https://daily.xplanc.org/zh/rust/Rust-闭包的三张面孔：Fn、FnMut-与-FnOnce.md)
- [Rust 错误处理实战：? 运算符到底替你做成了什么](https://daily.xplanc.org/zh/rust/Rust-错误处理实战：-运算符到底替你做成了什么.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
