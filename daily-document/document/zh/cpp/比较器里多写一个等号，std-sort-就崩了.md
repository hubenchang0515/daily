> 原文链接：[比较器里多写一个等号，std::sort 就崩了 - 码日新 · 每日文章](https://daily.xplanc.org/zh/cpp/比较器里多写一个等号，std-sort-就崩了.md)

---

# 比较器里多写一个等号，std::sort 就崩了

一个排序函数在本地跑了几百遍都没事，换台机器、换批数据，偶尔 core dump；或者用 MSVC 调试版一跑，直接弹出 `invalid comparator` 断言。最后把问题定位到一行：

```cpp
return a.x <= b.x;
```

把 `<=` 改成 `<`，一切正常。这不是编译器的问题，而是比较器违反了 `std::sort` 的约定——标准只要求“严格弱序”，而 `<=` 不是。

## 一个能稳定复现的崩溃

先把现象跑出来，省得以为是玄学：

```cpp
#include <algorithm>
#include <vector>

int main() {
    std::vector<int> v(100, 7);          // 100 个相等的元素
    std::sort(v.begin(), v.end(),
              [](int a, int b) { return a <= b; });
    return 0;
}
```

```bash
g++ -std=c++17 -O2 sort.cpp -o sort && ./sort
# Segmentation fault (core dumped)
```

用 GCC 或 Clang 默认的 libstdc++，这段代码通常会直接越界访问。更麻烦的是，如果数组里每个 key 都不相同，`<=` 和 `<` 的返回值恰好一致，排序结果看起来完全正确——这就是它能通过日常测试的原因。只有出现重复 key，尤其是大量相等元素时，问题才会暴露。

## 比较器的约定：严格弱序

`std::sort` 对比较器 `comp` 有四条要求，合起来叫严格弱序（strict weak ordering）：

1. **不可自反**：`comp(a, a)` 必须为 `false`。
2. **非对称**：`comp(a, b)` 为真时，`comp(b, a)` 必须为假。
3. **传递**：`comp(a, b)` 且 `comp(b, c)`，则 `comp(a, c)`。
4. **等价可传递**：若 `a` 与 `b` 互不“小于”，`b` 与 `c` 互不“小于”，则 `a` 与 `c` 也互不“小于”。

`<` 四条全满足；`<=` 第一条就违反了：`a <= a` 恒为真。这意味着在算法眼里，元素可以“严格小于自己”。

| 写法 | 自反 | 非对称 | 能用于 sort |
| --- | --- | --- | --- |
| `a < b` | 否 | 是 | 可以 |
| `a <= b` | **是** | **否** | 不可以 |
| `a > b` | 否 | 是 | 可以（降序） |
| `a == b` | **是** | **否** | 不可以 |

## 为什么直接越界，而不是排错顺序

`std::sort` 用的是内省排序：快速排序为主，递归太深时切堆排序，小区间用插入排序。快排分区那一步，两个指针从两端向中间扫，扫到“不小于分界值”就停下，然后交换。

为了快，标准库省掉了每次扫描的边界检查。它敢这么做，是因为“三点取中”保证：分界值被挪到区间外之后，区间里剩下两个候选元素，一个不大于它、一个不小于它。这个元素就是天然的哨兵，扫描一定会撞上它停下来。

这段逻辑依赖一个前提——**等于分界值的元素不被认为小于分界值**。`<=` 让 `comp(pivot, pivot)` 为真，哨兵自己也被判成“更小”，指针便一路冲出数组末尾。之后发生什么完全看运气：可能读到未映射的页直接段错误，可能读到垃圾数据继续跑，也可能恰好没崩但结果莫名其妙。

所以这类 bug 的表现从来不是“排序结果稍微不对”，而是“偶发崩溃”“结果随机”“换个编译器就好了”。它们都源于同一件事：未定义行为。

## 另一种更隐蔽的错法

有时候等号写对了，逻辑仍然不满足严格弱序：

```cpp
// 想按 x 优先、y 次之排序
auto cmp = [](const Point& a, const Point& b) {
    return a.x < b.x || a.y < b.y;   // 错
};

Point p{1, 2}, q{2, 1};
std::cout << cmp(p, q) << cmp(q, p);   // 输出 11
```

`p` 的 x 更小，所以 `cmp(p, q)` 为真；`q` 的 y 更小，所以 `cmp(q, p)` 也为真。两个元素互相都“应该排在对方前面”，非对称性直接崩掉，排序算法无论怎么交换都无法让比较器满意。正确写法是把两个字段绑成一个字典序：

```cpp
auto cmp = [](const Point& a, const Point& b) {
    return std::tie(a.x, a.y) < std::tie(b.x, b.y);
};
```

C++20 更简单，给类型加一个默认的 `<=>`，编译器会生成逐成员的字典序比较：

```cpp
struct Point {
    int x, y;
    auto operator<=>(const Point&) const = default;
};
```

## 浮点数与 NaN

NaN 是所有比较器的天敌。它与任何值比较都返回 `false`，于是 NaN 和所有元素都“互不小于”，被判为等价；等价关系却不传递——`1.0` 与 NaN 等价，NaN 与 `2.0` 等价，但 `1.0` 与 `2.0` 并不等价。含有 NaN 的数组交给 `std::sort`，同样是未定义行为。

如果数据里可能有 NaN，要么在排序前先把它挑出来：

```cpp
auto mid = std::partition(v.begin(), v.end(),
                          [](double x) { return !std::isnan(x); });
std::sort(v.begin(), mid);
```

要么在比较器里给出一个明确的全序，比如把 NaN 一律排在最前：

```cpp
auto cmp = [](double a, double b) {
    if (std::isnan(a)) return false;
    if (std::isnan(b)) return true;
    return a < b;
};
```

关键是别假装它不存在。

## 在开发期把它抓出来

- **开 sanitizer**：`-fsanitize=address` 能抓住越界读，即使这次没崩，也会在第一次越界时报告。
- **用小数据暴力验证**：写个测试，对随机样本检查上面四条性质，数据量小的时候 O(n²) 完全够用。

```cpp
template <class It, class Cmp>
bool is_strict_weak_order(It first, It last, Cmp comp) {
    for (It a = first; a != last; ++a) {
        if (comp(*a, *a)) return false;                      // 不可自反
        for (It b = first; b != last; ++b) {
            if (comp(*a, *b) && comp(*b, *a)) return false;  // 非对称
            for (It c = first; c != last; ++c) {             // 传递
                if (comp(*a, *b) && comp(*b, *c) && !comp(*a, *c))
                    return false;
            }
        }
    }
    return true;
}
```

- **准备刁钻的测试数据**：全相等、大量重复 key、逆序、只有一个元素、两个元素。重复 key 是 `<=` 类错误唯一稳定的触发器。
- **别指望编译器报错**：比较器的合法性是前置条件，编译期检查不出来。C++20 的 concepts 只检查类型能不能调用，不检查语义。

## 几条可以直接照做的规则

1. 比较器只回答一个问题：“a 是否**严格**排在 b 前面？”想清楚这一点，等号就不会乱加。
2. 多字段排序用 `std::tie`、`std::tuple` 或默认的 `<=>`，别手写 `||`。
3. 比较器保持无状态：不要在里边累加计数、读当前时间、看会被修改的全局变量。每次调用规则不同，等于没有规则。
4. 浮点数据先处理 NaN，再谈排序。
5. 同样的约定适用于 `std::stable_sort`、`std::set`、`std::map`、`std::priority_queue`。比如给 `std::set` 传 `std::less_equal`，重复元素会被当成“不重复”插进去，`find` 却可能找不到——因为查找走的也是同一个坏掉的比较器。

`std::sort` 没有义务验证你的比较器，它只会按你给的规则一路跑下去。规则错一点，它不会礼貌地报错，只会安静地越界。

## 相关文章

- [构造函数里调虚函数，多态为什么没生效](https://daily.xplanc.org/zh/cpp/构造函数里调虚函数，多态为什么没生效.md)
- [C++ string_view 实战：不拷贝，也不保证活着](https://daily.xplanc.org/zh/cpp/C++-string_view-实战：不拷贝，也不保证活着.md)
- [对象切片：派生类塞进基类容器时丢了什么](https://daily.xplanc.org/zh/cpp/对象切片：派生类塞进基类容器时丢了什么.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
