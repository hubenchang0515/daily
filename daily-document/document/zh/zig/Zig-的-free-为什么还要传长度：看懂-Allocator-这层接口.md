> 原文链接：[Zig 的 free 为什么还要传长度：看懂 Allocator 这层接口 - 码日新 · 每日文章](https://daily.xplanc.org/zh/zig/Zig-的-free-为什么还要传长度：看懂-Allocator-这层接口.md)

---

# Zig 的 free 为什么还要传长度：看懂 Allocator 这层接口

在 C 里，`free(ptr)` 只需要一个指针；在 Zig 里，释放内存通常写成 `allocator.free(buf)`，而 `buf` 是一个带着长度的切片。初看像是多此一举：内存地址不都已经给出来了吗？

这背后是 Zig 分配器接口的一个核心设计：分配器不知道你分配了什么类型，也不一定替你保存每块内存的元数据。切片里的长度，就是它完成释放所需的全部信息。

## 分配器是一个值，不是全局函数

Zig 标准库里没有可以直接调用的全局 `malloc`。需要分配内存时，你要显式拿到一个 `std.mem.Allocator`：

```zig
const std = @import("std");

pub fn main() !void {
    var arena = std.heap.ArenaAllocator.init(std.heap.page_allocator);
    defer arena.deinit();

    const allocator = arena.allocator();
    const buf = try allocator.alloc(u8, 32);
    @memset(buf, 'a');
    std.debug.print("{s}\n", .{buf});
}
```

`Allocator` 本身很小，可以理解为一个指向具体实现的对象加一张函数表。`arena.allocator()`、`std.heap.page_allocator`、`std.testing.allocator` 返回的都是同一类型，只是背后指向不同的分配策略。

这也是为什么 Zig 的库函数通常要求把分配器作为参数传进来：

```zig
fn buildMessage(allocator: std.mem.Allocator, name: []const u8) ![]u8 {
    return allocator.dupe(u8, name);
}
```

调用者决定内存从哪里来，函数只负责使用。测试时传入能检查泄漏的分配器，生产环境换成更合适的实现，不需要改函数签名。

## 为什么 free 需要长度

考虑最底层的 `page_allocator`。它向操作系统申请内存，释放时调用的是类似 `munmap` 的操作，而 `munmap` 需要知道要解除映射的地址和长度。只给一个地址，它无法判断该还多少页。

再考虑一个简单的固定缓冲区分配器：它在一块预先准备好内存里切分空间，释放时需要根据大小把空间标记为可用，或者合并相邻空闲块。长度同样不可少。

因为 `Allocator` 是类型擦除的接口，`alloc` 和 `free` 之间传递的只有字节数和地址。分配时你告诉它“我要 N 字节、按某个对齐方式”，释放时它自然也要收到同样的 N 和对齐信息。Zig 用切片把这些信息一起带上了。

所以下面这种写法是错的：

```zig
const buf = try allocator.alloc(u8, 64);
defer allocator.free(buf[0..32]); // 错误：长度和分配时不一致
```

同样，释放 `buf[4..]` 这种偏移过的子切片也不行。`free` 要的是当初 `alloc` 返回的那个切片本身，长度、起始地址都要对得上。调试型分配器可能会报错，换成一个不做检查的实现，就可能变成难以定位的损坏。

## ArenaAllocator：只借不还

Arena 的规则很简单：所有分配都从一个大的内存池里切出来，单次 `free` 实际上什么也不做，真正归还内存发生在 `deinit` 或 `reset` 时。

```zig
var arena = std.heap.ArenaAllocator.init(std.heap.page_allocator);
defer arena.deinit();

const a = arena.allocator();

const s1 = try a.dupe(u8, "first");
const s2 = try a.alloc(u8, 1024);
_ = s1;
_ = s2;

// 这里没有逐个 free，defer 会统一释放
```

这让它非常适合“一批对象生命周期相同”的场景：处理一个请求时解析出的临时字符串、编译一个文件时产生的中间结构、一次命令行调用里的各种小分配。代码里不用到处写 `defer allocator.free(x)`，也不用担心某条分支漏掉释放。

代价也很明确：在 arena 的生命周期内，内存只会增加。如果在一个长循环里反复向同一个 arena 分配而不重置，它就会一直涨。需要阶段性回收时，可以在每轮结束时调用 `arena.reset(.retain_capacity)`，保留已经拿到的内存供下一轮复用。

## 常见分配器怎么选

| 分配器 | 适合的场景 | 释放方式 |
| --- | --- | --- |
| `page_allocator` | 大块、少量、直接向系统申请 | 逐块 `free`，系统调用成本较高 |
| `ArenaAllocator` | 一批生命周期相同的短命对象 | 只能整体 `reset` 或 `deinit` |
| `std.testing.allocator` | 单元测试 | 每块都必须释放，否则测试失败 |
| 调试分配器（GPA / DebugAllocator，名称随版本略有变化） | 开发期排查泄漏、重复释放 | 逐块 `free`，退出时检查状态 |

一个常见的误用是：把 arena 的分配器交给某个需要长期持有对象的组件，然后在组件内部调用 `free`。`free` 不会报错，也不会真正回收，看起来一切正常，直到内存占用超出预期。遇到“释放了但内存没降”的情况，先确认分配器到底是哪一种。

## 用测试分配器抓泄漏

`std.testing.allocator` 会在测试结束时检查是否还有未释放的内存。把分配逻辑放进测试，漏掉的 `free` 就会直接让测试失败：

```zig
const std = @import("std");

fn makeLabel(allocator: std.mem.Allocator) ![]u8 {
    const label = try allocator.alloc(u8, 8);
    @memcpy(label, "zig-test");
    return label;
}

test "makeLabel 的返回值需要调用方释放" {
    const allocator = std.testing.allocator;
    const label = try makeLabel(allocator);
    defer allocator.free(label);
    try std.testing.expectEqualStrings("zig-test", label);
}
```

如果去掉 `defer allocator.free(label)`，测试通常仍会显示断言通过，但最后会多出一条泄漏报告，指出哪次分配没有被释放。这比等到线上内存缓慢增长再排查要轻松得多。

## 把分配意图写在代码里

Zig 把分配器显式地放进类型和函数签名，看起来啰嗦，实际是在强迫代码回答两个问题：这块内存从哪里来，什么时候还回去。

`free` 需要长度，不是因为 Zig 故意为难人，而是因为最底层的分配器本来就需要它。理解这一点之后，很多规则就顺了：为什么不能释放子切片，为什么 arena 里的 `free` 是空操作，为什么测试里漏掉一个 `defer` 会被立刻发现。分配器不神秘，它只是一个把“申请”和“归还”的规则摆到明面上的普通接口。

## 相关文章

- [errdefer：把清理代码钉在错误路径上](https://daily.xplanc.org/zh/zig/errdefer：把清理代码钉在错误路径上.md)
- [Zig 没有隐藏的 malloc](https://daily.xplanc.org/zh/zig/Zig-没有隐藏的-malloc.md)
- [Zig 的错误只是一张标签：怎么把上下文带回来](https://daily.xplanc.org/zh/zig/Zig-的错误只是一张标签：怎么把上下文带回来.md)
- [Zig 的 union(enum)：把非法状态挡在类型之外](https://daily.xplanc.org/zh/zig/Zig-的-union%28enum%29：把非法状态挡在类型之外.md)
- [Zig 的 comptime：把类型和配置留给编译期](https://daily.xplanc.org/zh/zig/Zig-的-comptime：把类型和配置留给编译期.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
