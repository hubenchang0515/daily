> 原文链接：[Rust 的字符串长度，为什么不是字符数 - 码日新 · 每日文章](https://daily.xplanc.org/zh/rust/Rust-的字符串长度，为什么不是字符数.md)

---

# Rust 的字符串长度，为什么不是字符数

```rust
fn main() {
    let s = "你好";
    println!("{}", s.len());            // 6
    println!("{}", s.chars().count());  // 2
}
```

同一个字符串，两个“长度”差了 3 倍。这不是 Rust 的怪癖，而是它把一件常被其他语言藏起来的事摆到了台面上：**字节、字符、用户看到的字，本来就是三样东西**。

## 一个字符串，三种长度

Rust 的 `String` 和 `&str` 保证是 UTF-8 编码。UTF-8 是变长编码：ASCII 占 1 字节，拉丁字母和常见符号多为 2 字节，汉字通常 3 字节，emoji 往往 4 字节。

| 字符串 | 字节数 | `char` 数 | 字形簇 |
| --- | --- | --- | --- |
| `"hello"` | 5 | 5 | 5 |
| `"你好"` | 6 | 2 | 2 |
| `"café"`（é 为单个码位） | 5 | 4 | 4 |
| `"café"`（e + 组合重音） | 6 | 5 | 4 |
| `"🇨🇳"` | 8 | 2 | 1 |
| `"👨‍👩‍👧‍👦"` | 25 | 7 | 1 |

- **字节**：内存里的 `u8` 序列，网络传输、文件存储、哈希计算面对的都是它。
- **`char`**：一个 Unicode 标量值，在 Rust 里占 4 字节，但它表示的是一个码位，不是“一个字”。
- **字形簇**：人眼感知的一个字符。国旗是两个码位，家庭 emoji 由四个 emoji 加三个零宽连接符拼成，它们都只算“一个”。

`len()` 返回第一列，`chars().count()` 返回第二列，而用户口中的“字数”通常是第三列。

## len() 数的是字节

`str` 在内存里就是一段 UTF-8 字节，外加一个长度。`len()` 直接返回这个长度，O(1)，不需要扫描。

```rust
fn main() {
    let s = "你好，Rust";
    println!("{}", s.len());             // 13
    println!("{}", s.chars().count());   // 7
    println!("{}", s.as_bytes().len());  // 13
    println!("{}", s.is_ascii());        // false
}
```

“你好，Rust” 是 3 + 3 + 3 + 4 = 13 字节，7 个码位。

这个设计是有意的。UTF-8 的每个字节都能判断自己是不是某个字符的起始字节，因此可以零拷贝地切片、可以在任意字节位置安全地做校验，也可以在网络协议里直接按字节限长。代价是：**“第 n 个字符在哪”没有 O(1) 答案**，必须从头数。

顺带一提，`String::with_capacity(n)` 和 `reserve(n)` 里的 `n` 也是字节数：

```rust
let mut s = String::with_capacity(10);
s.push_str("你好");       // 写入 6 字节，不会重新分配
println!("{}", s.capacity()); // 至少 10
```

## 下标取字符：编译不过，或者运行时崩

```rust
let s = String::from("你好，Rust");

// let c = s[0];      // 编译错误：String 不能用 usize 下标
// let c = &s[0..1];  // 运行时 panic：byte index 1 is not a char boundary
```

Rust 不允许用整数下标取字符，因为那会让人误以为代价是 O(1)。切片语法 `&s[a..b]` 只接受字节区间，而且必须落在字符边界上，否则直接 panic。

有两种安全写法：

```rust
let head = &s[0..3];                       // "你"
let third = s.chars().nth(2).unwrap();     // '，'
println!("{head} {third}");
```

`chars().nth(k)` 会从头跳过 k 个码位，复杂度 O(k)。如果在循环里对每个位置都调用一次，整体就是 O(n²)。要按位置遍历，用 `char_indices()`：

```rust
for (byte_pos, ch) in s.char_indices() {
    println!("{byte_pos}: {ch}");
}
// 0: 你
// 3: 好
// 6: ，
// 9: R
// ...
```

不想 panic 时用 `get`，它返回 `Option`：

```rust
assert!(s.get(0..1).is_none());
assert_eq!(s.get(0..3), Some("你"));
```

`find` 返回的也是字节位置，不是字符下标。把 `find` 的结果直接喂给 `chars().nth()` 是很常见的错误。

## 截断：先找边界，再切

`String::truncate` 同样要求新长度落在字符边界上，否则 panic：

```rust
let mut s = String::from("你好");
// s.truncate(1); // panic
```

按“字符数”截断，可以借助 `char_indices`：

```rust
fn truncate_chars(s: &str, max_chars: usize) -> &str {
    match s.char_indices().nth(max_chars) {
        Some((idx, _)) => &s[..idx],
        None => s,
    }
}

fn ellipsis(s: &str, max_chars: usize) -> String {
    match s.char_indices().nth(max_chars) {
        Some((idx, _)) => format!("{}…", &s[..idx]),
        None => s.to_string(),
    }
}
```

`nth(max_chars)` 拿到的是第 `max_chars + 1` 个字符的起始字节，切在它前面，正好保留 `max_chars` 个字符。如果字符串本来就不够长，`nth` 返回 `None`，原样返回。

如果限制来自字节数（比如协议字段只有 100 字节），就按字节截，但要往回退到边界：

```rust
fn head_bytes(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}
```

UTF-8 一个字符最多 4 字节，所以这个循环最多退 3 次。

## 反转与大小写：长度会变

按码位反转很直接：

```rust
let s = "abc你好";
let r: String = s.chars().rev().collect();
assert_eq!(r, "好你cba");
```

但如果字符串里有组合字符，按码位反转会把重音符号甩到前面：

```rust
let s = "e\u{301}xyz"; // e + 组合尖音符
let bad: String = s.chars().rev().collect();
// 组合符号跑到了 e 前面，显示效果不再是一个 é
```

大小写转换也不是原地改几个字节。德语 `ß` 转大写是 `SS`，字符数从 1 变成 2：

```rust
let s = "ß";
assert_eq!(s.chars().count(), 1);

let up = s.to_uppercase();
assert_eq!(up, "SS");
assert_eq!(up.chars().count(), 2);
```

因此 `to_uppercase` / `to_lowercase` 返回新的 `String`，而不是原地修改。任何声称“大小写转换不改变长度”的假设，在 Unicode 面前都不成立。

## 用户眼里的“一个字”

到了 emoji 和国旗这里，`chars()` 也不够用了。`"🇨🇳"` 是两个区域指示符，`"👨‍👩‍👧‍👦"` 是四个 emoji 用零宽连接符串起来，按码位截断会把一个家庭拆成几个人。

需要按字形簇处理时，用 `unicode-segmentation`：

```toml
[dependencies]
unicode-segmentation = "1"
```

```rust
use unicode_segmentation::UnicodeSegmentation;

fn main() {
    let flag = "🇨🇳";
    println!(
        "bytes={} chars={} graphemes={}",
        flag.len(),
        flag.chars().count(),
        flag.graphemes(true).count(),
    );
    // bytes=8 chars=2 graphemes=1

    let family = "👨‍👩‍👧‍👦";
    assert_eq!(family.graphemes(true).count(), 1);
}
```

在终端里对齐表格，又是另一个维度：汉字的显示宽度是 2 列，emoji 的宽度则因终端而异。这时用 `unicode-width`：

```rust
use unicode_width::UnicodeWidthStr;

assert_eq!("你好".width(), 4);
assert_eq!("hello".width(), 5);
```

## 该用哪个 API

| 需求 | 用法 | 代价 |
| --- | --- | --- |
| 协议、存储、哈希限长 | `s.len()`、`s.as_bytes()` | O(1) |
| 逐字节处理 | `s.bytes()` | O(n) |
| 逐码位处理 | `s.chars()` | O(n) |
| 码位 + 字节位置 | `s.char_indices()` | O(n) |
| 安全切片 | `s.get(a..b)` | O(1) |
| 按字节区间切片 | `&s[a..b]`，需在边界 | O(1) |
| 查找子串 | `s.find(pat)`，返回字节位置 | 视算法而定 |
| 按用户感知字符切分 | `unicode-segmentation` | O(n) |
| 终端显示宽度 | `unicode-width` | O(n) |

写代码前先问一句：这里的“长度”到底是谁的长度？

- 数据库字段、HTTP 头、定长二进制协议，通常按**字节**；
- 输入框的字数提示、按字符截断的标题，至少按**码位**；
- 面向用户的“最多显示 20 个字”，应该按**字形簇**；
- 终端对齐、进度条、表格排版，要按**显示宽度**。

另一个容易忽略的点是 Unicode 等价性。`"é"` 可以是一个码位，也可以是 `e` 加组合重音，两者看起来一样，字节不同，比较也不相等。如果用户名、搜索关键词需要去重，存储前统一做一次 NFC 规范化（`unicode-normalization` crate），比事后比较可靠得多。

`len()` 返回字节不是缺陷，而是把成本摆明了：想知道“有几个字”，就得付出扫描的代价；想零成本拿长度，就只能接受它数的是字节。把这两件事混为一谈，才是 bug 的来源。

## 相关文章

- [Rust 的整数溢出：debug 会崩，release 为什么不会](https://daily.xplanc.org/zh/rust/Rust-的整数溢出：debug-会崩，release-为什么不会.md)
- [Rust 的 Drop 顺序：谁先走，谁后走](https://daily.xplanc.org/zh/rust/Rust-的-Drop-顺序：谁先走，谁后走.md)
- [Rust 错误处理实战：? 运算符到底替你做成了什么](https://daily.xplanc.org/zh/rust/Rust-错误处理实战：-运算符到底替你做成了什么.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
