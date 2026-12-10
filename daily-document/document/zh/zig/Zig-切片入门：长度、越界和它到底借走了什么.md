> 原文链接：[Zig 切片入门：长度、越界和它到底借走了什么 - 码日新 · 每日文章](https://daily.xplanc.org/zh/zig/Zig-切片入门：长度、越界和它到底借走了什么.md)

---

# Zig 切片入门：长度、越界和它到底借走了什么

刚接触 Zig 时，最容易把“数组”和“切片”混在一起：写法看着差不多，传参也都能过，但一旦涉及越界、返回值或字符串，就会出现莫名其妙的崩溃或悬垂引用。Zig 的设计刻意让边界和所有权变得显眼——切片不是容器，而是一段连续内存的“视图”。理解这一点，后面的代码会稳很多。

本文聚焦日常最常用的部分：数组与切片的区别、切片语法、长度与越界、切片不拥有内存意味着什么，以及几个可直接运行的例子。示例以较新的 Zig 写法为主（`std.debug.print`、`for` 遍历等），你可以保存为 `.zig` 文件用 `zig run` 试跑。

## 先分清：数组、切片、哨兵切片

先用一张表把概念压实。

| 形式 | 典型写法 | 关键特征 |
|---|---|---|
| 数组 | `[5]i32`、`[_]i32{...}` | 长度是类型的一部分，大小在编译期已知（对字面量推断时用 `[_]`） |
| 切片 | `[]i32`、`[]const u8` | 运行时长度，表示“某段连续元素的视图”；不拥有内存 |
| 哨兵切片 | `[:0]u8`、`[:0]const u8` | 切片末尾有一个哨兵值（常见是 `0`），便于与 C 风格字符串交互 |

数组是“真正的一块存储”（栈上或作为其它聚合的一部分）。切片更像一个胖指针：内部可以理解为指向起始元素的指针加上长度。你传递的是这份视图，而不是拷贝整段数据。

## 切片怎么切出来

从数组或另一段内存切片，最常见的是范围语法：

```zig
const std = @import("std");

pub fn main() void {
    const arr = [_]i32{ 10, 20, 30, 40, 50 };

    const s1: []const i32 = arr[0..3]; // 10,20,30
    const s2: []const i32 = arr[2..];  // 从下标 2 到末尾
    const s3: []const i32 = arr[0..];  // 整段视图

    std.debug.print("s1.len={d}\n", .{s1.len});
    std.debug.print("s2[0]={d}\n", .{s2[0]});
    std.debug.print("s3.len={d}\n", .{s3.len});
}
```

要点：
- `start..end` 是左闭右开：包含 `start`，不包含 `end`。
- 省略 `end` 表示到结尾；省略 `start` 表示从 0 开始。
- 切片元素类型要和底层一致（这里都是 `i32`，用 `[]const i32` 表示只读视图很常见）。

也可以从指针上下文得到切片（例如很多标准库函数返回切片）。但初学阶段，先把“从数组切”练熟最重要。

### 哨兵切片：带终止符的视图

当你需要和以 `0` 结尾的 C 字符串打交道时，哨兵切片会出现：

```zig
const std = @import("std");

pub fn main() void {
    // 字符串字面量在 Zig 中是以 0 结尾的数组（类型上带哨兵信息）
    const lit = "hello"; // 类型大致是 *const [5:0]u8 语义的常量
    const view: [:0]const u8 = lit; // 转为哨兵切片视图

    std.debug.print("{s}\n", .{view});
}
```

这里的 `:0` 表示“在逻辑结尾处有一个哨兵值 0”。这对调用 C API 很有用：你能更明确地表达“这是以 NUL 结尾的字符串”。日常纯 Zig 逻辑里，普通 `[]const u8` 已经够用；遇到 FFI 再重点关注哨兵。

## 长度、越界，和“没有 capacity”的切片

切片有 `.len`，表示当前视图包含多少个元素：

```zig
const std = @import("std");

pub fn main() void {
    const arr = [_]u8{ 1, 2, 3 };
    const s = arr[0..2];
    std.debug.print("{d}\n", .{s.len}); // 2
}
```

容易混淆的一点：**切片没有 `capacity`**。`capacity` 是“已分配缓冲区还能塞多少”的概念，属于动态数组（如 `std.ArrayList`）的管理信息。切片只描述“从这里到那里有多少个元素”。如果你手里只有 `[]T`，你不知道它后面有没有预留空间，也不应该假设可以越过 `.len` 继续写。

### 越界会怎样

在安全检查开启的构建模式下，越界访问通常会触发安全检查导致 panic（程序中止并报告）。例如：

```zig
const std = @import("std");

pub fn main() void {
    const arr = [_]i32{ 1, 2, 3 };
    const s: []const i32 = arr[0..2];
    // s[2] 在逻辑上超出 s 的长度（s 只有 2 个元素）
    std.debug.print("{d}\n", .{s[2]});
}
```

运行这段代码会在安全模式下报越界。实战里更推荐“先判断再访问”，或用循环遍历：

```zig
const std = @import("std");

fn sum(nums: []const i32) i32 {
    var total: i32 = 0;
    for (nums) |v| {
        total += v;
    }
    return total;
}

pub fn main() void {
    const arr = [_]i32{ 1, 2, 3, 4 };
    std.debug.print("{d}\n", .{sum(arr[0..3])});
}
```

关于 `@setRuntimeSafety(false)`：它可以在局部关闭运行时安全检查，可能换来一点性能，但也会把越界这类错误从“可诊断的 panic”变成未定义行为。除非你非常清楚在做什么并已充分测试，否则不要为了“看起来快”到处关闭。

## 切片不拥有内存：它借的到底是谁的

这是最容易踩坑的部分。**切片只是视图，不负责分配和释放内存**。它指向的那段数据可能在：
- 栈上的数组/变量里
- 堆上（由分配器分配）
- 静态/全局存储里

只要切片还在用，那段底层内存就必须保持有效。

### 反例：返回局部数组的切片（悬垂）

```zig
const std = @import("std");

fn bad() []const u8 {
    var buf = [_]u8{ 'z', 'i', 'g' };
    return buf[0..]; // buf 在函数返回后被释放，切片指向无效内存
}

pub fn main() void {
    const s = bad();
    // 这里读取 s 是未定义行为：可能“看起来正常”，也可能崩溃
    std.debug.print("{s}\n", .{s});
}
```

这类问题在 C 里也常见。Zig 不会替你延长局部变量的生命周期，编译器在一些简单场景能提示，但不能指望它抓住所有情况。原则很简单：**不要把指向栈上临时数据的切片带出作用域**。

### 正确思路一：由调用者提供缓冲区

让调用者准备好内存，函数只负责往里写并返回“有效部分”的切片：

```zig
const std = @import("std");

fn makeTag(buf: []u8, id: u32) []u8 {
    // 简单示例：把 "id=" 和数字写进 buf（不追求高性能，只演示所有权）
    const prefix = "id=";
    if (buf.len < prefix.len) return buf[0..0];

    var i: usize = 0;
    for (prefix) |c| {
        buf[i] = c;
        i += 1;
    }
    // 手动写一个很小的十进制（仅演示）
    var n: u32 = id;
    if (n == 0) {
        if (i < buf.len) {
            buf[i] = '0';
            i += 1;
        }
        return buf[0..i];
    }
    var tmp: [10]u8 = undefined;
    var tlen: usize = 0;
    while (n > 0) : (n /= 10) {
        tmp[tlen] = @intCast('0' + (n % 10));
        tlen += 1;
    }
    while (tlen > 0) {
        tlen -= 1;
        if (i >= buf.len) break;
        buf[i] = tmp[tlen];
        i += 1;
    }
    return buf[0..i];
}

pub fn main() void {
    var storage: [32]u8 = undefined;
    const result = makeTag(storage[0..], 42);
    std.debug.print("{s}\n", .{result});
}
```

这种风格在 Zig 标准库和系统代码里很常见：**分配/存储由外层决定，函数返回的是对那块存储的切片视图**。好处是没有隐藏分配，生命周期也清晰。

### 正确思路二：堆分配并明确所有权

如果数据确实要活得比当前作用域长，就需要分配器（如 `GeneralPurposeAllocator`）。此时切片指向堆内存，**谁分配谁负责释放**：

```zig
const std = @import("std");

pub fn main() !void {
    var gpa = std.heap.GeneralPurposeAllocator(.{}){};
    defer _ = gpa.deinit();
    const alloc = gpa.allocator();

    const text = try alloc.dupe(u8, "hello zig");
    defer alloc.free(text);

    std.debug.print("{s} len={d}\n", .{ text, text.len });
}
```

注意：`alloc.dupe` 返回的是切片（这里是 `[]u8`）。你必须在合适的时机 `free` 它。切片本身不帮你释放。

## 字符串：`[]const u8` 和哨兵的常见坑

Zig 里“字符串”通常就是字节切片：`[]const u8`（只读）或 `[]u8`（可写缓冲）。字符串字面量如 `"abc"` 是编译期常量，带哨兵 `0`，因此它可以隐式转换成 `[:0]const u8`，也常能用在期望 `[]const u8` 的地方（会退化为普通切片视图，不强制你用到哨兵）。

实践建议：
- 函数参数优先写 `[]const u8`，除非你确实要修改内容。
- 需要传给 C 函数且要求 NUL 结尾时，再考虑 `[:0]const u8` 或确保缓冲区以 0 结尾。
- 不要假设“切片里一定有结尾 0”；普通切片就是按 `.len` 走。

遍历字节时用 `for` 很直接：

```zig
const std = @import("std");

fn countDigitLike(s: []const u8) usize {
    var n: usize = 0;
    for (s) |c| {
        if (c >= '0' and c <= '9') n += 1;
    }
    return n;
}

pub fn main() void {
    std.debug.print("{d}\n", .{countDigitLike("v1.2.3")});
}
```

## 传参习惯：接受切片，而不是死板的数组

写库或工具函数时，参数尽量用切片会更灵活：

```zig
const std = @import("std");

fn maxOf(slice: []const i32) ?i32 {
    if (slice.len == 0) return null;
    var m: i32 = slice[0];
    for (slice[1..]) |v| {
        if (v > m) m = v;
    }
    return m;
}

pub fn main() void {
    const a = [_]i32{ 3, 9, 1 };
    if (maxOf(a[0..])) |m| {
        std.debug.print("{d}\n", .{m});
    }
}
```

调用时可以传数组切片，也可以传另一段切片，接口不用为固定长度写很多重载。需要固定长度时再用 `[N]T`，这在协议、定长头部等场景很有用。

## 一个小例子：在缓冲区里拼接（不隐藏分配）

下面演示“用传入缓冲区工作”，并返回有效切片：

```zig
const std = @import("std");

fn joinWithDash(out: []u8, a: []const u8, b: []const u8) ![]u8 {
    const total = a.len + 1 + b.len;
    if (out.len < total) return error.NoSpaceLeft;

    var i: usize = 0;
    for (a) |c| {
        out[i] = c;
        i += 1;
    }
    out[i] = '-';
    i += 1;
    for (b) |c| {
        out[i] = c;
        i += 1;
    }
    return out[0..i];
}

pub fn main() !void {
    var buf: [64]u8 = undefined;
    const s = try joinWithDash(buf[0..], "2026", "zig");
    std.debug.print("{s}\n", .{s});
}
```

这个例子刻意不做任何堆分配：空间从调用方来，错误用 `error.NoSpaceLeft` 表达。你能清楚看到内存从哪来、到哪去。

## 常见误区小结

- 把切片当成“会自动扩容的数组”：切片不会扩容，扩容是 `ArrayList` 一类结构的事。
- 忘记切片是视图：底层数据被释放或移动后继续使用，导致悬垂。
- 把局部数组切片返回出去：函数结束栈帧销毁，切片失效。
- 以为 `[]const u8` 一定以 `0` 结尾：只有哨兵切片或你自己保证时才成立。
- 越界依赖“运气”：安全模式能帮你尽早发现，发布构建也应优先修复逻辑而不是关闭保护。

## 收个尾

切片的核心就三句话：它带着长度的视图，不拥有内存，越界在安全模式下会被揪出来。写代码时养成两个习惯会省很多事：函数参数优先用切片表达意图；内存生命周期谁创建谁负责，必要时用“调用者提供缓冲区”或“明确分配并 defer 释放”。把这层边界想清楚，Zig 里很多看似诡异的问题都会变成很直接的工程选择。

## 相关文章

- [errdefer：把清理代码钉在错误路径上](https://daily.xplanc.org/zh/zig/errdefer：把清理代码钉在错误路径上.md)
- [Zig 没有隐藏的 malloc](https://daily.xplanc.org/zh/zig/Zig-没有隐藏的-malloc.md)
- [Zig 的错误只是一张标签：怎么把上下文带回来](https://daily.xplanc.org/zh/zig/Zig-的错误只是一张标签：怎么把上下文带回来.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
