> 原文链接：[is 不是更严格的 == - 码日新 · 每日文章](https://daily.xplanc.org/zh/python/is-不是更严格的-==.md)

---

# is 不是更严格的 ==

同样是判断"两个东西是否一样"，`==` 和 `is` 问的其实是两个完全不同的问题：一个问内容，一个问身份。CPython 为了少分配对象，会把小整数和部分字符串提前做成单例，于是 `is` 看上去经常和 `==` 得出相同结果；可一旦字符串来自运行时拼接、JSON 解码或环境变量，它就会毫无征兆地失效。这篇把身份比较的边界讲清楚，并给出什么时候用 `is`、什么时候必须用 `==` 的判断标准。

## 两条完全不同的问题

先看一个最短的复现。这里刻意用 `int("1000")` 构造对象，避免编译器把两次字面量合并：

```python
a = int("1000")
b = int("1000")

print(a == b)      # True
print(a is b)      # False
print(id(a), id(b))  # 两个不同的编号
```

`==` 会调用对象的 `__eq__` 方法，比较的是"值是否相等"；`is` 不调用任何方法，它比较的是 `id()`，也就是"是不是内存里的同一个对象"。在 CPython 里 `id()` 恰好就是对象地址，但语言只保证它在对象存活期间唯一且稳定，不保证任何具体的编号规则。

这一点决定了两件事。第一，`is` 不能被重载，你没法让两个对象"看起来是同一个"；第二，`==` 可以被重载，而且返回值不一定是布尔值：

```python
class AlwaysEqual:
    def __eq__(self, other):
        return True

x = AlwaysEqual()
print(x == object())  # True
print(x is object())  # False
```

所以 `is` 并不是 `==` 的严格版本，也不是更快的 `==`。它压根没在回答同一个问题。

## 小整数池：256 是一条看不见的线

CPython 在启动时会创建 `-5` 到 `256` 之间的所有整数对象并缓存起来，之后的运算直接复用它们。这是实现细节，不是 Python 语言规范，但解释了大量"看起来该 False 却是 True"的现象：

```python
for n in (5, 256, 257, -5, -6):
    x = int(str(n))     # str() 中转，绕开常量折叠
    y = int(str(n))
    print(n, x is y)
```

在 CPython 下输出大致是：

```text
5 True
256 True
257 False
-5 True
-6 False
```

换一个解释器，比如 PyPy，结果就可能不同。把业务判断建立在这条边界上，等于把 CPython 的内存优化写进了逻辑里。

还有一个更容易踩的坑：同一个代码对象里的相同常量会被编译器合并。下面这个函数在 CPython 里通常返回 `True`：

```python
def same_constants():
    x = 1000
    y = 1000
    return x is y       # 通常是 True：编译器复用了一份常量
```

但如果你在交互式解释器里分两行输入 `a = 1000`、`b = 1000`，它们属于两个独立的代码对象，结果通常是 `False`。同一段代码，换个输入方式结论就变了——这正是"不要靠 `is` 推断对象身份"的最好理由。

顺带一提，`bool` 是 `int` 的子类，所以 `True == 1` 成立，而 `True is 1` 不成立。

## 字符串驻留：规则比想象中窄

字符串也有一套类似的复用机制，叫驻留（interning）。CPython 会把编译期那些形如标识符的字面量放进一张全局表，之后再遇到同样的字面量就直接复用。但它的触发条件比很多人以为的窄得多：

| 场景 | 典型身份结果 | 原因 |
| --- | --- | --- |
| `None is None` | `True` | 单例，语言层面保证 |
| `int("256") is int("256")` | `True` | CPython 小整数缓存 |
| 同一函数里两个 `1000` 字面量 | 通常 `True` | 编译器合并同一代码对象的常量 |
| `"status"` 与 `"".join(["st", "atus"])` | `False` | 后者是运行时拼出的新对象 |
| 两次 `sys.intern("status")` | `True` | 显式请求规范化 |

关键区别在于"编译期字面量"和"运行时字符串"。下面这个例子可以稳定复现问题：

```python
EXPECTED = "auto"
received = "".join(["au", "to"])   # 运行时构造

print(received == EXPECTED)  # True
print(received is EXPECTED)  # False
```

如果确实需要规范化，可以显式驻留：

```python
import sys

a = "".join(["user", "-name"])
b = "".join(["user", "-name"])
print(a is b)  # False

a = sys.intern(a)
b = sys.intern(b)
print(a is b)  # True
```

但要注意：在 CPython 中，被驻留的字符串会长期存活，不要拿它去处理大量不可控的用户输入。驻留真正有价值的地方是让字典的字符串比较走指针快速路径——两个字符串 `id` 相同时，比较可以直接返回相等。它优化的是 `==`，不是给你一个改用 `is` 的理由。

## None 与哨兵：is 真正的主场

`is` 的合理用途非常集中，第一类就是单例判断。PEP 8 明确建议 `None` 这类单例用 `is` 或 `is not` 比较：

```python
def find(config, key):
    value = config.get(key)
    return "未设置" if value is None else value
```

写成 `value != None` 会调用 `__ne__`，对方完全可能返回一个令人意外的对象；写 `is None` 则永远是一次身份比较，不会被重载、不会触发副作用。

第二类是自定义哨兵。当 `None` 本身也是合法值时，需要一个"绝不可能和用户输入混淆"的标记：

```python
MISSING = object()   # 模块级唯一对象

def read(config, key, default=MISSING):
    if key not in config:
        if default is MISSING:
            raise KeyError(key)
        return default
    return config[key]
```

这里必须用 `is`：`MISSING` 的语义就是"那一个特定对象"，而不是"和它长得像的值"。注意哨兵要定义在模块级，如果写进默认参数里每次调用都会新建一个 `object()`，判断就永远不成立了。

除此之外还有 `True`、`False`、`NotImplemented`、`Ellipsis` 这些内置单例，以及与自己定义的枚举成员比较——枚举成员也有单例语义，用 `is` 是安全的。

## 一次误用：本地通过，线上失败

一个很常见的故障长这样：本地测试时配置值来自代码里的字面量，恰好被驻留，`is` 判断一路绿灯；上线后配置来自环境变量或配置文件解析，字符串是运行时构造的，同一个判断突然全部落空。

最小复现只需要几行：

```python
EXPECTED = "auto"

def mode_of(raw):
    return "自动探测" if raw is EXPECTED else raw

print(mode_of("auto"))                    # 自动探测，看着没问题
print(mode_of("".join(["au", "to"])))     # 返回原字符串，尽管值一模一样
```

排查时最容易误导人的地方是：把 `raw` 打印出来，它确实就是 `"auto"`；用 `==` 一试也是 `True`。问题不在值，而在你问的是"是不是同一个对象"。

修复方式很直接：

```python
def mode_of(raw):
    return "自动探测" if raw == EXPECTED else raw
```

如果业务上值集合封闭、调用极其频繁，可以在入口处统一 `sys.intern`，让后续 `==` 走指针快速路径，但比较符仍然保持 `==`。这样既拿到性能，又不把解释器行为耦合进代码。

## 一条可以背下来的规则

写代码或做评审时，按这个顺序判断就够了：和 `None`、`True`、`False` 等内置单例比，用 `is`；和自己定义的模块级哨兵比，用 `is`；其余所有"值是否相同"的场景，包括字符串、整数、容器内容和枚举值，一律用 `==`。不要根据 `id()` 的结果推断"这两个常量是不是同一个"，编译器和解释器都允许自由复用对象，而且随时可能改变策略。

把 `is` 当成更严格的 `==`，本质上是把一段优化策略伪装成了业务逻辑。测试环境里它往往能蒙混过关，直到某个字符串从文件里被读出来的那一刻，才突然露出本来面目。

## 相关文章

- [Python 的 super() 到底调用了谁](https://daily.xplanc.org/zh/python/Python-的-super%28%29-到底调用了谁.md)
- [Python 导入机制实战：改了代码为什么不生效](https://daily.xplanc.org/zh/python/Python-导入机制实战：改了代码为什么不生效.md)
- [Python 的哈希契约：为什么 list 不能当字典的键](https://daily.xplanc.org/zh/python/Python-的哈希契约：为什么-list-不能当字典的键.md)
- [三个 lambda 共用一个变量：读懂闭包的延迟绑定](https://daily.xplanc.org/zh/python/三个-lambda-共用一个变量：读懂闭包的延迟绑定.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
