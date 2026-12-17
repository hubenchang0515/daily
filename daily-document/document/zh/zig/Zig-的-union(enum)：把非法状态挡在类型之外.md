> 原文链接：[Zig 的 union(enum)：把非法状态挡在类型之外 - 码日新 · 每日文章](https://daily.xplanc.org/zh/zig/Zig-的-union(enum)：把非法状态挡在类型之外.md)

---

# Zig 的 union(enum)：把非法状态挡在类型之外

写配置解析、协议消息或状态机时，常见做法是定义一个 `struct`，里面放一个 `kind` 字段和一堆数据字段：

```c
struct Shape {
    enum { CIRCLE, RECT, POINT } kind;
    double radius;
    double width, height;
};
```

这能工作，但类型系统并不知道这些字段之间的约束。`kind` 是 `CIRCLE` 时，`width` 可能仍保留旧值；代码也可能漏掉某个分支。Zig 的 `union(enum)` 把“标签”和“负载”组合在同一个值里，让同一时刻只有一个字段有效。

## 从 switch 开始

```zig
const std = @import("std");

const Shape = union(enum) {
    circle: f64,
    rect: struct { width: f64, height: f64 },
    point,

    fn area(self: Shape) f64 {
        return switch (self) {
            .circle => |r| std.math.pi * r * r,
            .rect => |r| r.width * r.height,
            .point => 0.0,
        };
    }
};

pub fn main() void {
    const shapes = [_]Shape{
        .{ .circle = 2.0 },
        .{ .rect = .{ .width = 3.0, .height = 4.0 } },
        .point,
    };

    for (shapes) |s| {
        const tag = std.meta.activeTag(s);
        std.debug.print("{s}: {d:.2}\n", .{ @tagName(tag), s.area() });
    }
}
```

保存为 `shape.zig` 后运行 `zig run shape.zig`，会依次打印圆、矩形和点的类型标签与面积。

这里的关键是 `switch` 必须覆盖所有变体。以后新增 `.triangle` 却没有在 `area` 中处理，编译就会失败，而不是等到线上遇到未处理分支。

## 修改负载

当需要修改联合体里的字段时，可以在 `switch` 中用 `|*r|` 捕获负载的指针：

```zig
var s: Shape = .{ .rect = .{ .width = 2.0, .height = 5.0 } };

switch (s) {
    .rect => |*r| r.height = 10.0,
    else => {},
}
```

`else` 分支可以省略吗？如果 `s` 的类型是 `Shape`，并且 `switch` 已经覆盖 `rect` 而其他变体不处理，仍然要写出 `else`。zig 要求联合体的 `switch` 在存在未覆盖变体时显式处理，不能默默跳过。

如果要整体替换当前形态，直接赋值即可：

```zig
s = .{ .circle = 1.5 };
```

旧的 `rect` 数据不会再被解释为有效负载。

## 一个更实际的例子：配置值

```zig
const Value = union(enum) {
    int: i64,
    text: []const u8,
    flag: bool,
};

fn show(v: Value) void {
    switch (v) {
        .int => |n| std.debug.print("int = {d}\n", .{n}),
        .text => |s| std.debug.print("text = {s}\n", .{s}),
        .flag => |b| std.debug.print("flag = {}\n", .{b}),
    }
}
```

相比“所有字段都放在结构体里，再用一个枚举记录哪个字段有效”，这个写法不会出现“`text` 和 `flag` 同时有值”的中间状态。数据不合法时，要么根本无法构造，要么在构造时就只能选择一种形态。

## 枚举与字符串

如果标签本身只需要一个名字，用普通枚举即可：

```zig
const Mode = enum(u8) {
    read,
    write,
    exec,
};

const m: Mode = .write;
std.debug.print("{d} {s}\n", .{ @intFromEnum(m), @tagName(m) });
```

`@intFromEnum` 取出底层整数，`@tagName` 取标签名。解析外部字符串时，标准库提供了现成的转换：

```zig
const parsed: ?Mode = std.meta.stringToEnum(Mode, "write");
if (parsed == null) {
    std.debug.print("未知模式\n", .{});
}
```

如果要接受未来版本新增的未知枚举值，可以把它声明为非穷尽枚举：

```zig
const Level = enum(u8) {
    low,
    high,
    _,
};
```

带 `_` 的枚举可以保存未知标签，但 `switch` 时就必须写上 `else`，编译器不会假装你已经处理了所有情况。

## 几个容易忽略的点

- **标签和负载是一起存的。** `union(enum)` 的大小通常等于标签、对齐填充和最大负载之和，不是所有字段大小的简单相加。
- **裸 `union` 不记录当前哪个字段有效。** 只有需要对接 C ABI 或手工控制内存布局时才考虑，日常业务优先用 `union(enum)`。
- **`switch` 的穷尽检查是朋友。** 新增变体时让编译器帮你找出遗漏，比运行时的默认分支可靠。
- **可选值不是标签联合。** `?T` 只表示“有值或没有值”；当存在两种以上互斥形态时，`union(enum)` 更清楚。

用 `union(enum)` 写状态机、解析结果和配置项时，代码会多出一些 `switch`，但每个分支都对应一种明确的有效状态。非法组合没有机会混进结构体里，后续维护时也更容易看懂这个值此刻究竟能做什么。

## 相关文章

- [errdefer：把清理代码钉在错误路径上](https://daily.xplanc.org/zh/zig/errdefer：把清理代码钉在错误路径上.md)
- [Zig 切片入门：长度、越界和它到底借走了什么](https://daily.xplanc.org/zh/zig/Zig-切片入门：长度、越界和它到底借走了什么.md)
- [Zig 的错误只是一张标签：怎么把上下文带回来](https://daily.xplanc.org/zh/zig/Zig-的错误只是一张标签：怎么把上下文带回来.md)
- [Zig 没有隐藏的 malloc](https://daily.xplanc.org/zh/zig/Zig-没有隐藏的-malloc.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
