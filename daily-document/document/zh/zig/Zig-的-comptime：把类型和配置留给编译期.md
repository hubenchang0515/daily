> 原文链接：[Zig 的 comptime：把类型和配置留给编译期 - 码日新 · 每日文章](https://daily.xplanc.org/zh/zig/Zig-的-comptime：把类型和配置留给编译期.md)

---

# Zig 的 comptime：把类型和配置留给编译期

写 Zig 时很快会发现，它没有 C++ 的 `<T>`，没有 Rust 的宏，也没有 `#define`。想写一个通用的 `max`，要在参数列表里写 `comptime T: type`；想根据容量生成一种固定大小的缓冲区，就让函数返回 `type`。

这些能力都归到同一个关键字：`comptime`。它并不只是“泛型的另一种写法”，它划出了一条明确的界限：某些值必须在编译阶段算完，运行时不再保留选择。

## 类型也能作为参数

下面这个 `max` 同时处理整数和浮点数：

```zig
const std = @import("std");

fn max(comptime T: type, a: T, b: T) T {
    return if (a > b) a else b;
}

pub fn main() void {
    const a = max(i32, -3, 7);
    const b = max(f64, 1.5, 0.25);
    std.debug.print("{d} {d}\n", .{ a, b });
}
```

`T` 在调用处确定，`max(i32, ...)` 和 `max(f64, ...)` 会各自生成一份代码。`T` 本身不可能来自运行时的输入，因为 Zig 没有运行时类型名这回事；类型要么在源码里写明，要么在编译期由别的信息推导出来。

调用时如果传入的类型不满足 `a > b` 这个操作，编译器会在实例化时报错，而不是等到运行才失败。

## 让用户配置参数生成新类型

`comptime` 参数不限于 `type`，普通的整数、布尔值、枚举值都可以。下面用容量生成一个环形缓冲区：

```zig
const std = @import("std");

fn RingBuffer(comptime capacity: usize) type {
    if (capacity == 0) {
        @compileError("capacity 必须大于 0");
    }
    if ((capacity & (capacity - 1)) != 0) {
        @compileError("capacity 必须是 2 的幂");
    }

    return struct {
        buf: [capacity]u8 = undefined,
        head: usize = 0,
        len: usize = 0,

        const Self = @This();

        fn push(self: *Self, byte: u8) void {
            const tail = (self.head + self.len) % capacity;
            self.buf[tail] = byte;
            if (self.len < capacity) {
                self.len += 1;
            } else {
                self.head = (self.head + 1) % capacity;
            }
        }

        fn pop(self: *Self) ?u8 {
            if (self.len == 0) return null;
            const byte = self.buf[self.head];
            self.head = (self.head + 1) % capacity;
            self.len -= 1;
            return byte;
        }
    };
}

pub fn main() void {
    var rb = RingBuffer(4){};
    rb.push('a');
    rb.push('b');
    rb.push('c');
    rb.push('d');
    rb.push('e'); // 满了，挤掉最旧的 'a'

    while (rb.pop()) |ch| {
        std.debug.print("{c} ", .{ch});
    }
    std.debug.print("\n", .{});
}
```

输出是：

```text
b c d e
```

这里的 `capacity` 不是运行时字段，而是类型的一部分。`RingBuffer(4)` 和 `RingBuffer(8)` 是两个不同的类型，各自拥有对应长度的数组，缓冲区直接内嵌在结构体里，不需要堆分配。写 `RingBuffer(3)` 则根本编译不过，错误信息就是那句“capacity 必须是 2 的幂”。

把约束放在类型生成阶段，好处是非法配置不会变成运行时分支，也不会拖到线上才暴露。

## comptime 块：编译期断言

除了参数和返回类型，`comptime` 还可以单独成块，用来做静态检查。例如防止结构体的布局被无意改掉：

```zig
const Header = extern struct {
    magic: u32,
    version: u16,
    flags: u16,
};

comptime {
    if (@sizeOf(Header) != 8) {
        @compileError("Header 的大小变了，检查 ABI");
    }
}
```

以后有人给 `Header` 加了一个字段，只要大小不再是 8，编译就会直接失败。类似的技巧也常用于检查对齐、枚举是否穷尽、某个平台是否支持某种特性。

调试编译期代码时可以用 `@compileLog(expr)`，它会在编译输出里打印值并让编译失败，适合临时观察推导结果；`@compileError` 则用于明确中止。

## 哪些东西能在编译期算

一个值能否在编译期求出，取决于它的全部输入是否已知。阶乘是个直观例子：

```zig
fn factorial(comptime n: u32) u32 {
    if (n <= 1) return 1;
    return n * factorial(n - 1);
}

const limit = comptime factorial(10);

test "编译期阶乘" {
    try std.testing.expectEqual(@as(u32, 3628800), limit);
}
```

`comptime` 表达式会在编译期求值，结果必须能算完。编译期不是沙箱里的运行时：不能发起系统调用、读写文件、依赖环境变量，循环和递归也必须终止。计算量大时可能碰到求值分支配额的限制，可以在 `comptime` 块里调用 `@setEvalBranchQuota` 提高上限。

常见写法的求值时机可以这样区分：

| 写法 | 求值时机 | 说明 |
| --- | --- | --- |
| `comptime T: type` | 编译期 | 调用处确定类型 |
| `comptime { ... }` | 编译期 | 只做静态检查或计算 |
| `const x = ...` | 视初始值而定 | 初始值是编译期已知时，`x` 也是编译期已知 |
| `var x = ...` | 运行时 | 除非被编译器优化，语义上是运行时变量 |
| `if (builtin.mode == .Debug)` | 条件编译 | 条件在编译期已知，另一个分支会被裁掉 |

`const` 不等于 `comptime`。`const n = readFromFile();` 里的 `n` 依然是运行时值，只是不能重新赋值。只有当初始值本身能在编译期确定时，`const` 才带着编译期信息。

## anytype 不是 comptime T 的替代品

Zig 还有 `anytype`，写起来更省事：

```zig
fn twice(x: anytype) @TypeOf(x) {
    return x + x;
}
```

它同样在编译期按实参类型特化，但语义更接近“我不关心你是什么类型，只要支持 `+`”。适合短小的辅助函数，或者确实需要把参数原样传下去的场景。

如果函数要根据类型决定行为、给调用者清晰的参数顺序，或者需要在文档里明确类型关系，用 `comptime T: type` 更好。两者的报错体验也不同：显式类型参数通常能更早指出“这个类型不满足要求”，`anytype` 往往把错误埋进函数体深处。

## 什么时候不该用 comptime

`comptime` 很方便，但它不是运行时计算的替代品。下面这些情况应该留在运行时：

- 从配置文件、环境变量或命令行读到的值，编译时还不知道；
- 只有少数几个运行时才确定的分支，没必要为每个值生成一份代码；
- 为了“看起来更高级”把普通参数改成 `comptime`，结果调用方被绑定死在编译期。

每多一种 `comptime` 参数组合，编译器就多生成一份专用代码。参数变化多、函数体又大时，二进制体积和编译时间都会增长。判断标准很简单：涉及类型、内存布局、平台差异和必须提前发现的错误，交给 `comptime`；会随部署环境和用户输入变化的数据，交给运行时。

把这条界线划清楚，Zig 的 `comptime` 就从“魔法”变成了一个普通的工具：它让编译器替你算掉确定的部分，把真正的选择留给运行时。

## 相关文章

- [Zig 的 union(enum)：把非法状态挡在类型之外](https://daily.xplanc.org/zh/zig/Zig-的-union%28enum%29：把非法状态挡在类型之外.md)
- [Zig 的错误只是一张标签：怎么把上下文带回来](https://daily.xplanc.org/zh/zig/Zig-的错误只是一张标签：怎么把上下文带回来.md)
- [Zig 切片入门：长度、越界和它到底借走了什么](https://daily.xplanc.org/zh/zig/Zig-切片入门：长度、越界和它到底借走了什么.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
