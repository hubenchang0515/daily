> 原文链接：[Zig 的错误只是一张标签：怎么把上下文带回来 - 码日新 · 每日文章](https://daily.xplanc.org/zh/zig/Zig-的错误只是一张标签：怎么把上下文带回来.md)

---

# Zig 的错误只是一张标签：怎么把上下文带回来

Zig 的 `error{...}` 是一组编译期就确定的标签：它只有名字，没有行号、没有消息，也没有调用栈。调用方 `catch` 到的只是一个错误值，想知道“第几个字符出了问题”，就得自己设计一条传递上下文的通道。这篇从 `try` 的展开讲起，给出三种把细节带回调用方的写法，并解释为什么库函数最好显式声明错误集。

## 一张标签能表达什么

先看一个最小的解析器：

```zig
const std = @import("std");

const ParseError = error{
    EmptyInput,
    InvalidDigit,
    OutOfRange,
};

fn parsePort(text: []const u8) ParseError!u16 {
    if (text.len == 0) return error.EmptyInput;
    var value: u32 = 0;
    for (text) |c| {
        if (c < '0' or c > '9') return error.InvalidDigit;
        if (value > 6553) return error.OutOfRange;
        value = value * 10 + @as(u32, c - '0');
        if (value > 65535) return error.OutOfRange;
    }
    return @intCast(value);
}

pub fn main() void {
    const port = parsePort("80x") catch |err| {
        std.debug.print("failed: {s}\n", .{@errorName(err)});
        return;
    };
    std.debug.print("port = {d}\n", .{port});
}
```

运行后只会打印 `failed: InvalidDigit`。`err` 的类型是 `ParseError`，它本质上像个枚举：可以和 `error.InvalidDigit` 直接比较，可以用 `@errorName(err)` 取名字，可以放进 `switch`，但仅此而已。你没法写 `return error.InvalidDigit.at(2)`，Zig 的错误值没有载荷，也不记录它是从哪一行返回的。

这不是设计缺陷，而是刻意的选择：错误值足够小、比较足够快，且全部可能取值在编译期可知。代价是“失败原因”和“失败位置”必须由程序自己携带。

## try 展开之后

`try` 只是语法糖：

```zig
const value = try parsePort(text);
// 等价于
const value = parsePort(text) catch |err| return err;
```

也就是说，`try` 把错误原样向上抛，不做任何加工；`errdefer` 则挂在这条错误返回路径上执行清理。想附加信息，只能在 `catch` 里做文章——而 `catch` 能拿到的只有那个标签本身。于是问题变成：额外信息放在哪里？

## 方案一：把细节写进调用方给的结构体

最常用、也最不破坏现有调用约定的做法，是让调用方传一个“细节输出参数”。错误仍然走原来的 `error union`，`try` 照用不误：

```zig
const Detail = struct {
    index: usize = 0,
    byte: u8 = 0,
};

fn parsePortDetailed(text: []const u8, detail: *Detail) ParseError!u16 {
    detail.* = .{};
    if (text.len == 0) return error.EmptyInput;
    var value: u32 = 0;
    for (text, 0..) |c, i| {
        if (c < '0' or c > '9') {
            detail.index = i;
            detail.byte = c;
            return error.InvalidDigit;
        }
        if (value > 6553) return error.OutOfRange;
        value = value * 10 + @as(u32, c - '0');
        if (value > 65535) return error.OutOfRange;
    }
    return @intCast(value);
}
```

调用方只在关心细节时才去读它：

```zig
var detail = Detail{};
const port = parsePortDetailed(input, &detail) catch |err| {
    if (err == error.InvalidDigit) {
        std.debug.print("{s}: 第 {d} 个字符不是数字，字节值 {d}\n", .{
            @errorName(err), detail.index + 1, detail.byte,
        });
    } else {
        std.debug.print("{s}\n", .{@errorName(err)});
    }
    return;
};
```

两个约定要守住：函数入口先把 `detail` 重置，避免上一次调用的残留；细节只在错误路径上写，成功时调用方不该依赖它的值。这个模式的优点是向下兼容——不关心位置的调用方继续 `try` 就行。

## 方案二：改用带标签的联合体

如果错误信息本身是业务数据的一部分，比如要返回给前端或写进结构化日志，可以让返回值不再是 `error union`，而是一个 tagged union：

```zig
const ParseOutcome = union(enum) {
    value: u16,
    failure: struct {
        kind: ParseError,
        index: usize = 0,
    },
};

fn parsePortOutcome(text: []const u8) ParseOutcome {
    var detail = Detail{};
    const value = parsePortDetailed(text, &detail) catch |err| {
        return .{ .failure = .{ .kind = err, .index = detail.index } };
    };
    return .{ .value = value };
}
```

调用方必须显式处理两条分支：

```zig
switch (parsePortOutcome(input)) {
    .value => |v| std.debug.print("port = {d}\n", .{v}),
    .failure => |f| std.debug.print("{s} at {d}\n", .{ @errorName(f.kind), f.index }),
}
```

代价很明确：不能再用 `try`，错误不会自动向上冒泡，每一层都要手写转换。因此它适合放在解析器的最外层，而不是内部工具函数里。好处是错误结构和成功值地位相同，编译器会强迫你处理失败分支，不存在“忘了 catch”的情况。

## 方案三：把消息格式化到调用方的缓冲区

有时你只想要一条能直接打印的字符串，又不想在堆上分配内存。让调用方提供一块缓冲区即可：

```zig
fn parsePortMessage(text: []const u8, msg: []u8) ParseError!u16 {
    var detail = Detail{};
    const value = parsePortDetailed(text, &detail) catch |err| {
        if (err == error.InvalidDigit) {
            _ = std.fmt.bufPrint(msg, "{s}: 第 {d} 个字符是 {d}", .{
                @errorName(err), detail.index + 1, detail.byte,
            }) catch return err;
        }
        return err;
    };
    return value;
}
```

`bufPrint` 写入失败时（缓冲区太小）直接返回原错误，不会掩盖真正的问题。调用方这样用：

```zig
var msg: [128]u8 = undefined;
const port = parsePortMessage(input, &msg) catch |err| {
    std.debug.print("parse failed\n", .{});
    _ = err;
    return;
};
```

注意消息的生命周期就是这块缓冲区，别把它当成长命字符串返回；也别为了“方便”改成全局的 `last_error_message`——那样并发调用会互相覆盖，重入时也会串味。

三种方案可以这样选：

| 方案 | 保留 `try` | 上下文形式 | 调用方改动 | 适用场景 |
| --- | --- | --- | --- | --- |
| 输出参数 | 是 | 结构体 | 多传一个指针 | 解析、IO 定位，库内部 |
| 标签联合体 | 否 | 结构化数据 | 改用 `switch` | 错误需要序列化或跨层传递 |
| 缓冲区消息 | 是 | 文本 | 多传一段内存 | 直接打日志、CLI 报错 |

## 别让错误集在调用链里悄悄变大

还有一个容易忽略的坑：写 `!T` 时错误集是推断出来的，调用链里新加的一个错误会静默地扩大它。

```zig
fn parsePortLoose(text: []const u8) !u16 {
    if (text.len == 0) return error.MissingPort;
    return parsePort(text);
}
```

`parsePortLoose` 的错误集现在是 `MissingPort` 加上 `ParseError` 的全部成员。如果调用方之前按 `ParseError` 写了穷尽的 `switch`，某天你在函数深处加了一句 `return error.NewCase`，调用方就会突然编译不过——这其实是好事，它逼你正视接口变化。但如果调用方用的是 `anyerror!void` 或笼统的 `catch`，这个变化就完全隐形了。

库函数因此应该写显式错误集：

```zig
pub fn parsePortPublic(text: []const u8) ParseError!u16;
```

这样任何新增错误都必须先改签名，API 变更一眼可见。把 `anyerror` 留给应用最外层的 `main` 就够了；错误值虽然不带上下文，但至少让它的取值范围保持可预测。

## 小结

Zig 把错误做成了轻量标签，上下文的传递责任就落到了返回值设计上：内部函数用输出参数保留 `try` 的便利，边界处用联合体暴露完整结构，需要人读的消息则写进调用方缓冲区。再配一个显式错误集，失败路径既不会丢信息，也不会在重构时悄悄变形。

## 相关文章

- [errdefer：把清理代码钉在错误路径上](https://daily.xplanc.org/zh/zig/errdefer：把清理代码钉在错误路径上.md)
- [Zig 没有隐藏的 malloc](https://daily.xplanc.org/zh/zig/Zig-没有隐藏的-malloc.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
