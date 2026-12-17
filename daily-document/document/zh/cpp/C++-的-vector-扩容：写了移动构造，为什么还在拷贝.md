> 原文链接：[C++ 的 vector 扩容：写了移动构造，为什么还在拷贝 - 码日新 · 每日文章](https://daily.xplanc.org/zh/cpp/C++-的-vector-扩容：写了移动构造，为什么还在拷贝.md)

---

# C++ 的 vector 扩容：写了移动构造，为什么还在拷贝

给自定义类型写好移动构造后，`std::vector` 一扩容，日志里仍然出现 `copy`。这类问题很常见：场景看起来是在执行移动，实际走的却是拷贝路径，原因通常就藏在一个关键字的缺失上。

## 先看现象

下面这个类型同时定义了拷贝构造和移动构造，移动构造没有写任何额外修饰：

```cpp
#include <iostream>
#include <string>
#include <vector>

struct Buffer {
    std::string payload;

    Buffer() = default;

    Buffer(const Buffer& other) : payload(other.payload) {
        std::cout << "copy\n";
    }

    // 没有写 noexcept，默认就是 noexcept(false)
    Buffer(Buffer&& other) : payload(std::move(other.payload)) {
        std::cout << "move\n";
    }
};

int main() {
    std::vector<Buffer> v;
    v.reserve(1);
    v.emplace_back();                 // 容量够，不扩容
    std::cout << "--- 触发扩容 ---\n";
    v.emplace_back();                 // 容量不足，发生重分配
}
```

编译运行：

```bash
g++ -std=c++17 -O2 demo.cpp -o demo && ./demo
```

输出是：

```text
--- 触发扩容 ---
copy
```

`emplace_back` 并没有让旧元素被复制，问题出在 vector 搬运旧元素的方式上。

## 根因：扩容时用的是 move_if_noexcept

`std::vector` 扩容时并不是简单地对每个元素调用移动构造，而是使用 `std::move_if_noexcept` 做选择。它的规则可以概括成下面这张表：

| 条件 | 扩容时实际执行的操作 |
| --- | --- |
| 移动构造声明了 `noexcept` | 移动 |
| 移动构造可能抛异常，且拷贝构造可用 | 拷贝 |
| 移动构造可能抛异常，且拷贝构造已被删除 | 只能移动 |

原因在于异常安全。vector 重分配时，会先申请一块更大的新内存，把旧元素构造过去，全部成功后再析构旧元素。

如果采用移动，搬到一半时某个移动构造抛了异常：新内存里有一部分元素已经构造好，旧内存里对应的元素却已经处于 moved-from 状态，内容被搬空了。此时既不能回退到旧数据，也无法保证旧容器完好，强异常安全保证就不成立。

如果改用拷贝，旧元素始终保持原样。中途抛异常时，只要释放新内存即可，容器状态不受影响。标准库因此选择了更保守的策略：只要移动可能抛异常，就退回复制。对于移动构造来说，默认就是 `noexcept(false)`，而上例正好符合“移动可能抛异常、拷贝构造可用”这一条。

## 修复：把 noexcept 补上

只要移动构造确实不会向外抛异常，就显式标上 `noexcept`：

```cpp
Buffer(Buffer&& other) noexcept : payload(std::move(other.payload)) {
    std::cout << "move\n";
}
```

重新运行，输出变成：

```text
--- 触发扩容 ---
move
```

如果成员本身都支持 noexcept 移动，直接让编译器生成即可：

```cpp
Buffer(Buffer&&) noexcept = default;
Buffer& operator=(Buffer&&) noexcept = default;
```

为了不依赖运行时的日志，可以加一条编译期断言，把问题拦在编译阶段：

```cpp
#include <type_traits>

static_assert(std::is_nothrow_move_constructible_v<Buffer>,
              "移动构造必须是 noexcept，否则 vector 扩容会退化为拷贝");
```

## 三个常见的坑

**第一，只写了析构函数，移动构造根本没有生成。** 公开声明析构函数会抑制隐式移动构造的生成。编译器找不到移动构造函数时，就会退回复制，日志里全是 `copy`。遵循三法则或五法则，显式写出 `= default` 的移动操作即可。

**第二，为了性能随便标 noexcept。** 标了 `noexcept` 的函数一旦真的抛出异常，程序会直接调用 `std::terminate`，栈展开不一定完整，析构清理也可能执行不到。只有当移动操作确实不抛异常时，才应该标上它。例如，内部包含会分配内存的自定义逻辑，就不适合。

**第三，以为所有地方都看 noexcept。** 实际上，受 `move_if_noexcept` 影响最典型的是重分配场景，包括扩容和 `reserve` 引起的搬迁。`push_back(std::move(x))` 把新元素放进已有空位时，该移动操作仍会直接调用移动构造；但一旦触发扩容，旧元素的搬运依然遵循上面的规则。提前 `reserve` 足够容量能减少重分配次数，却无法改变单次重分配时的选择策略。

判断是否需要处理这个问题，可以按下面的顺序检查：

1. 类型是否同时拥有可用的拷贝构造和移动构造；
2. 移动构造是否可能抛异常；
3. 容器是否会发生重分配。

如果三条都满足，扩容时几乎一定会走拷贝。补上 `noexcept`，再用 `static_assert` 固定住，问题就不会再出现。

## 相关文章

- [比较器里多写一个等号，std::sort 就崩了](https://daily.xplanc.org/zh/cpp/比较器里多写一个等号，std-sort-就崩了.md)
- [构造函数里调虚函数，多态为什么没生效](https://daily.xplanc.org/zh/cpp/构造函数里调虚函数，多态为什么没生效.md)
- [C++ string_view 实战：不拷贝，也不保证活着](https://daily.xplanc.org/zh/cpp/C++-string_view-实战：不拷贝，也不保证活着.md)
- [C++ 迭代器失效：删掉一个元素，循环为什么漏掉一个](https://daily.xplanc.org/zh/cpp/C++-迭代器失效：删掉一个元素，循环为什么漏掉一个.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
