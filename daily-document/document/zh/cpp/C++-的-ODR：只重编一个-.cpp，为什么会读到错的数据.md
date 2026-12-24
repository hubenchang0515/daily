> 原文链接：[C++ 的 ODR：只重编一个 .cpp，为什么会读到错的数据 - 码日新 · 每日文章](https://daily.xplanc.org/zh/cpp/C++-的-ODR：只重编一个-.cpp，为什么会读到错的数据.md)

---

# C++ 的 ODR：只重编一个 .cpp，为什么会读到错的数据

改了一个头文件里的字段顺序，构建只重编了其中一个 `.cpp`，链接顺利通过。但运行程序后，同一份配置对象在两个函数里读出了不同的值。这类问题通常涉及 C++ 的 ODR（One Definition Rule，单一定义规则）：同一个类型、函数或变量在整个程序中应该只有一份定义，而且每个编译单元看到的定义必须一致。

问题在于，编译器一次只处理一个 `.cpp`，它不会检查别的编译单元里同名类型长什么样。

## 链接器只认名字，不认类型

`#include` 本质上是文本替换。每个 `.cpp` 预处理后各自变成独立的编译单元，再分别编译成 `.o`。链接器把这些 `.o` 拼起来时，主要检查符号名是否匹配、有没有重复定义，以及当前符号是否被引用。

它通常不会检查：

- 两个编译单元里的 `struct Config` 是不是同一个布局；
- `readTimeout(const Config&)` 的参数类型是否一致；
- 头文件里的 `inline` 函数是不是同一份实现。

所以类型定义不一致时，链接器可能完全不报错。程序的行为会变成未定义行为，结果取决于编译器、优化级别和链接顺序。

## 一个能复现的例子

先准备三个文件。这是改动前的版本：

```cpp
// config.h
#pragma once

struct Config {
    int timeout;
    int retries;
};
```

```cpp
// reader.cpp
#include "config.h"

int readTimeout(const Config& c) {
    return c.timeout;
}
```

```cpp
// main.cpp
#include <cstdio>
#include "config.h"

int readTimeout(const Config&);

int main() {
    Config c{3, 30}; // 新布局下：retries = 3，timeout = 30
    std::printf("timeout = %d\n", readTimeout(c));
    std::printf("main sees timeout = %d\n", c.timeout);
}
```

现在编译出目标文件：

```bash
g++ -std=c++17 -c reader.cpp -o reader.o
g++ -std=c++17 -c main.cpp -o main.o
```

接着把 `config.h` 里的字段顺序改成 `retries` 在前、`timeout` 在后，但只重新编译 `main.cpp`：

```bash
g++ -std=c++17 -c main.cpp -o main.o
g++ reader.o main.o -o demo
./demo
```

典型输出是：

```text
timeout = 3
main sees timeout = 30
```

`main.o` 按新布局把 `3` 放在 `retries`、`30` 放在 `timeout`；但 `reader.o` 仍然按旧布局理解 `Config`，认为偏移 0 的位置就是 `timeout`，于是读到了 `3`。链接时没有任何报错，因为符号名仍然是 `readTimeout(Config const&)`。

这个输出只是其中一种表现。实际可能崩溃、可能读对，也可能换个优化级别就变，因为程序已经违反了 ODR，行为不再有保证。

## 头文件里的定义更容易出事

头文件里写函数和变量时，规则比想象中严格：

| 写法 | 放在头文件中被多个 `.cpp` 包含 | 结果 |
| --- | --- | --- |
| 普通函数定义 | `int limit() { return 10; }` | 链接时报重复定义 |
| `inline` 函数 | `inline int limit() { return 10; }` | 允许多份定义，但必须完全一致 |
| `constexpr` 函数 | 同上 | 视情况内联，语义上仍是同一实体 |
| `static` 变量 | `static int counter = 0;` | 每个 `.cpp` 各有一份，地址不同 |
| `inline` 变量（C++17） | `inline int counter = 0;` | 全程序共享同一个变量 |

最隐蔽的是第二行。`inline` 允许在多个编译单元中出现相同定义，链接器会从多份副本里选一份。如果改了实现却只重编部分文件，就可能出现“这个 `.cpp` 调用到了旧实现”的情况。

例如头文件里原本写的是：

```cpp
inline int maxRetries() { return 3; }
```

后来改成返回 `5`，只重编一个文件。如果另一个目标文件里还留着旧的 `maxRetries`，链接器仍可能选择旧副本。程序不报错，只是行为对不上。

另外，`static` 变量在头文件里常见的问题是“看起来是全局的，实际每个编译单元各一份”。如果在两个 `.cpp` 里分别打印 `&counter`，地址不一样，状态也不会共享。需要通篇唯一时，应该把定义放到一个 `.cpp`，头文件只保留 `extern` 声明，或者使用 C++17 的 `inline` 变量。

## 哪些情况最容易撞上

- **头文件改了，但构建只重编了部分文件。** 依赖关系没记录全，或者手动 `g++` 时漏了某个文件。
- **不同编译单元用了不同的宏。** 比如一个目标文件带 `-DNDEBUG`，另一个没带，而 `#ifdef` 改了结构体成员。
- **同一个类在两个头文件里定义了两遍。** 字段或方法略有差异，链接器只按名字处理，不会合并类型信息。
- **`inline` 函数和模板在头文件里被改了，却没完整重建。** 编译器可能直接内联旧版本，也可能留下旧副本。

## 怎么预防和排查

第一，头文件负责声明，定义放到 `.cpp`。确实需要放在头文件里的函数，就用 `inline` 或 `constexpr`，并保证所有编译单元看到的版本完全一致。

第二，让构建系统跟踪头文件依赖。以 GCC 为例，编译时加上：

```bash
g++ -std=c++17 -MMD -MP -c reader.cpp -o reader.o
```

这会生成 `reader.d`，记录 `reader.cpp` 依赖了哪些头文件。改头文件后，`make` 或构建系统据此重编所有相关目标文件。一次性的办法是先清理再全量构建，但长期还是要靠依赖跟踪。

第三，排查时可以用 LTO 的 ODR 检查。GCC 下可以试试：

```bash
g++ -std=c++17 -flto -Wodr reader.cpp main.cpp -o demo
```

LTO 能在链接阶段看到更多跨编译单元信息，进而报告部分类型定义不一致。但它不是万能的，宏差异和某些布局问题仍然可能漏掉，不能替代依赖管理。

第四，确认不同编译单元的编译选项一致。特别是会改变结构体布局或函数签名的宏，比如 `NDEBUG`、平台相关宏、自定义配置宏，应该由构建系统统一传入，避免某个 `.cpp` 单独定义。

ODR 的核心检查点是：不管程序由多少个 `.cpp` 组成，编译器和链接器各自只能看到其中一部分信息。类型定义、`inline` 实现和头文件变量保持一致，需要靠构建流程来保证，不能只依赖“这次链接成功了”。

## 相关文章

- [C++ 全局对象的初始化顺序，为什么靠不住](https://daily.xplanc.org/zh/cpp/C++-全局对象的初始化顺序，为什么靠不住.md)
- [比较器里多写一个等号，std::sort 就崩了](https://daily.xplanc.org/zh/cpp/比较器里多写一个等号，std-sort-就崩了.md)
- [表达式里的求值顺序：同一行代码，换个编译器结果就变了](https://daily.xplanc.org/zh/cpp/表达式里的求值顺序：同一行代码，换个编译器结果就变了.md)
- [C++ 的 vector 扩容：写了移动构造，为什么还在拷贝](https://daily.xplanc.org/zh/cpp/C++-的-vector-扩容：写了移动构造，为什么还在拷贝.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
