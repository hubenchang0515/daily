> 原文链接：[C++ 的 std::function：lambda 被存去了哪里 - 码日新 · 每日文章](https://daily.xplanc.org/zh/cpp/C++-的-std-function：lambda-被存去了哪里.md)

---

# C++ 的 std::function：lambda 被存去了哪里

`std::function` 用起来太顺手了：不管传进来的是函数指针、仿函数，还是带捕获的 lambda，都能塞进同一个类型里，之后像普通函数一样调用。也正因为太顺手，两个问题常被忽略：闭包到底存在哪块内存里？它捕获的东西能活多久？

## 它怎么装下任意可调用对象

`std::function` 本身不知道目标类型，它做的是类型擦除：构造时把可调用对象保存下来，同时记住三件事——怎么调用它、怎么复制或移动它、怎么销毁它。调用 `f()` 时，实际是先通过函数指针跳到对应的调用逻辑，再执行真正的目标。

这意味着两点：

- 调用是多了一层间接的，编译器通常没法把 lambda 内联掉。
- 目标对象必须有地方存放：要么放在 `std::function` 对象内部，要么另找堆内存。

标准没有规定小对象优化的细节，但主流实现都留了一块固定缓冲区。libstdc++ 的 `std::function` 通常是 32 字节，其中 16 字节用来内联存放目标；libc++ 也会做类似的优化。闭包足够小、移动时不会抛异常，就能直接住进去，不碰堆。

## 一次实测：小闭包与大闭包

下面这段程序替换了全局 `operator new`，统计构造 `std::function` 时的堆分配次数：

```cpp
#include <array>
#include <cstdlib>
#include <functional>
#include <iostream>
#include <new>

static int g_alloc = 0;

void* operator new(std::size_t n) {
    ++g_alloc;
    if (void* p = std::malloc(n)) return p;
    throw std::bad_alloc();
}
void operator delete(void* p) noexcept { std::free(p); }
void operator delete(void* p, std::size_t) noexcept { std::free(p); }

int main() {
    int a = 1;
    int before_small = g_alloc;
    std::function<int()> small = [a] { return a; };
    int after_small = g_alloc;

    std::array<int, 32> buf{};
    int before_big = g_alloc;
    std::function<int()> big = [buf] { return buf[0]; };
    int after_big = g_alloc;

    std::cout << "small: " << after_small - before_small
              << ", big: " << after_big - before_big << '\n';
    std::cout << small() << ' ' << big() << '\n';
}
```

在 64 位 Linux + libstdc++ 上，典型输出是：

```text
small: 0, big: 1
1 0
```

`small` 只捕获一个 `int`，闭包只有 4 字节，直接放进内部缓冲区，没有分配。`big` 捕获了 128 字节的数组，塞不进去，于是构造时额外申请了一块堆内存来保存闭包。注意 `std::function` 的拷贝是深拷贝：拷贝一个存放大闭包的 `std::function`，又会发生一次分配。

所以，闭包本身不贵并不代表 `std::function` 总是零开销。它至少多了一次间接调用、一个固定大小的对象，捕获较大时还有堆分配。热路径上如果能用 `auto` 接收 lambda，或者直接写成模板参数，编译器能看见真实类型，通常更划算；`std::function` 更适合放在回调注册、事件队列这类需要统一类型的边界上。

## 真正危险的是捕获的生命周期

缓冲区只解决“存在哪”，不解决“引用的东西还在不在”。捕获引用时，闭包内部存的只是地址，`std::function` 不会延长被引用对象的寿命。

```cpp
std::function<int()> make_counter() {
    int count = 0;
    return [&count] { return ++count; };  // count 已销毁
}
```

返回后调用这个函数，访问的是已经失效的栈空间，属于未定义行为：可能碰巧返回一个数，也可能直接崩溃，换个编译器或优化级别结果就变。改成按值捕获即可：

```cpp
std::function<int()> make_counter() {
    int count = 0;
    return [count]() mutable { return ++count; };
}
```

另一个常见场景是循环里的引用捕获：

```cpp
std::vector<std::function<int()>> fs;
for (int i = 0; i < 3; ++i) {
    fs.push_back([&i] { return i; });
}
```

三个闭包保存的是同一个 `i` 的地址，循环结束后 `i` 已经销毁。改成 `[i]` 才能各自拿到一份副本。按引用捕获本身不占堆内存，恰恰因为它很“轻”，才容易让人忘记背后的对象是否有足够的生命周期。

## 还有两个边界

**只能装可拷贝的对象。** `std::function` 要求目标类型可复制，移动专属的 lambda（比如捕获了 `std::unique_ptr`）会直接编译失败：

```cpp
auto p = std::make_unique<int>(42);
std::function<int()> f = [p = std::move(p)] { return *p; };  // 编译错误
```

C++23 提供了 `std::move_only_function` 来解决这个问题。如果还在用旧标准，只能退而求其次，比如用 `std::shared_ptr` 接管资源后再捕获。

**空调用会抛异常。** 默认构造的 `std::function` 不持有目标，直接调用会抛出 `std::bad_function_call`。在可能未被赋值的回调上，先判断 `if (f)`，或者调用前明确处理空状态。

## 小结

可以把 `std::function` 理解成一个带小缓冲区的可调用对象容器：小闭包住在里面，大闭包住到堆上；调用要绕一次函数指针；复制会复制整个目标。它非常适合做类型统一的接口，但不适合在每次调用都很频繁的地方盲目使用。

比存储位置更值得警惕的是捕获方式：按引用捕获时，`std::function` 只保存地址，不负责让对象继续活着。写回调之前先问一句：这个闭包被调用时，它引用的东西还在吗？

## 相关文章

- [构造函数里调虚函数，多态为什么没生效](https://daily.xplanc.org/zh/cpp/构造函数里调虚函数，多态为什么没生效.md)
- [表达式里的求值顺序：同一行代码，换个编译器结果就变了](https://daily.xplanc.org/zh/cpp/表达式里的求值顺序：同一行代码，换个编译器结果就变了.md)
- [C++ 的 vector 扩容：写了移动构造，为什么还在拷贝](https://daily.xplanc.org/zh/cpp/C++-的-vector-扩容：写了移动构造，为什么还在拷贝.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
