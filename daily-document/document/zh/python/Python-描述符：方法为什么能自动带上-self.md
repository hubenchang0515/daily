> 原文链接：[Python 描述符：方法为什么能自动带上 self - 码日新 · 每日文章](https://daily.xplanc.org/zh/python/Python-描述符：方法为什么能自动带上-self.md)

---

# Python 描述符：方法为什么能自动带上 self

定义类时写下 `def greet(self)`，调用时直接 `u.greet()` 就行，`self` 不用手动传。可一旦把函数单独拿出来调用，Python 就会抱怨少了一个参数：

```python
class User:
    def greet(self):
        return f"hi, {self.name}"

u = User()
u.name = "Ada"

print(User.greet)   # <function User.greet at 0x...>
print(u.greet)      # <bound method User.greet of <...>>
User.greet()        # TypeError: greet() missing 1 required positional argument: 'self'
```

`u.greet` 和 `User.greet` 其实访问的是同一个函数对象，结果却不同：前者带上了 `self`，后者不带。负责完成这次转换的机制，就是**描述符协议**（descriptor protocol）。

## 属性查找的优先级

执行 `u.greet` 时，真正调用的是 `type(u).__getattribute__`。粗略地说，它按下面的顺序查找：

| 顺序 | 查找位置 | 说明 |
| --- | --- | --- |
| 1 | 类上的数据描述符 | 定义了 `__set__` 或 `__delete__` |
| 2 | 实例的 `__dict__` | 普通实例属性 |
| 3 | 类上的非数据描述符 | 只定义了 `__get__` |
| 4 | `__getattr__` | 前三步都没找到时才会调用 |

如果找到的对象不是描述符，就直接返回它本身。**描述符**指同时满足以下任一条件的类属性对象：它是另一个类的实例，并且该类实现了 `__get__`、`__set__`、`__delete__` 中的一个或多个方法。

```python
class Plain:
    def __get__(self, obj, owner=None):
        print(f"__get__: obj={obj!r}, owner={owner.__name__}")
        return "来自描述符"

class Demo:
    x = Plain()

d = Demo()
d.x       # __get__: obj=<Demo object>, owner=Demo
Demo.x    # __get__: obj=None, owner=Demo
```

注意两点：`obj` 为 `None` 表示从类上访问，通常应当返回描述符自身；`owner` 是拥有这个描述符的类。

## 数据描述符与非数据描述符

只实现 `__get__` 的叫非数据描述符，实现了 `__set__` 或 `__delete__` 的叫数据描述符。这个差别直接影响它在实例中赋值后的行为：

```python
class DataDesc:
    def __get__(self, obj, owner=None):
        return "data"
    def __set__(self, obj, value):
        print("set 被调用:", value)

class NonData:
    def __get__(self, obj, owner=None):
        return "non-data"

class C:
    data = DataDesc()
    nondata = NonData()

c = C()
c.__dict__["data"] = "实例里的值"
c.__dict__["nondata"] = "实例里的值"

print(c.data)     # data，数据描述符优先级更高
print(c.nondata)  # 实例里的值，实例字典挡住了非数据描述符
```

## 函数、property、classmethod 都是描述符

函数对象实现了 `__get__`：从实例访问时返回一个绑定方法，把实例塞进第一个参数；从类访问时只返回原函数。这就是 `u.greet()` 自动带上 `self` 的全部秘密。

`property` 则是一个数据描述符，同时实现了 `__get__` 和 `__set__`：

```python
class Temperature:
    def __init__(self, celsius=0):
        self._celsius = celsius

    @property
    def celsius(self):
        return self._celsius

    @celsius.setter
    def celsius(self, value):
        if value < -273.15:
            raise ValueError("低于绝对零度")
        self._celsius = value

t = Temperature()
t.celsius = 25       # 走 setter
print(t.celsius)     # 走 getter，输出 25
```

因为 `property` 有 `__set__`，即使你手动往 `t.__dict__["celsius"]` 里塞一个值，读到的仍然是 getter 的结果。`staticmethod`、`classmethod` 和 `__slots__` 生成的成员描述符，底层也都是描述符。

## 自己写一个复用校验

同一个校验逻辑要在十几个字段上重复写 `property`，可以封装成描述符，并用 `__set_name__` 记住自己的字段名：

```python
class Positive:
    def __set_name__(self, owner, name):
        self.name = name

    def __get__(self, obj, owner=None):
        if obj is None:
            return self
        try:
            return obj.__dict__[self.name]
        except KeyError:
            raise AttributeError(self.name) from None

    def __set__(self, obj, value):
        if value <= 0:
            raise ValueError(f"{self.name} 必须大于 0")
        obj.__dict__[self.name] = value

class Order:
    quantity = Positive()
    price = Positive()

o = Order()
o.quantity = 3
print(o.quantity)   # 3
o.price = -1        # ValueError: price 必须大于 0
```

`__set_name__` 在类创建时自动调用，参数是拥有者和属性名，不需要在每个类里手写 `self.name = "price"`。

## 几个容易踩的坑

**非数据描述符可以缓存，数据描述符不行。** 下面这种写法只实现 `__get__`，第一次访问后把结果写进实例字典，后续访问会直接命中实例字典，从而屏蔽这个描述符：

```python
class Cached:
    def __set_name__(self, owner, name):
        self.name = name

    def __get__(self, obj, owner=None):
        if obj is None:
            return self
        value = compute_once()        # 假设这是昂贵计算
        obj.__dict__[self.name] = value
        return value
```

一旦加上 `__set__`，它就会变成数据描述符，实例字典里的缓存会被忽略；此时需要让 `__set__` 主动更新或清理缓存。

**`__getattr__` 和 `__getattribute__` 不是一回事。** `__getattr__` 只在正常查找全部失败后调用；`__getattribute__` 会拦截每一次属性访问，写不好很容易把普通属性访问也变成无限递归。

**类访问返回的是描述符本身。** `Temperature.celsius` 是那个 `property` 对象，直接调用它会报错；只有实例访问才会触发 `__get__`。

描述符协议并不复杂，但它是 `property`、方法绑定、`classmethod` 这些日常特性的共同基础。需要复用校验、缓存或访问控制逻辑时，写一个描述符通常比在多个类里复制粘贴 `property` 更清晰；如果只涉及一个字段的一次性处理，用 `property` 就足够了。

## 相关文章

- [Python 的 GIL：多线程为什么跑不满一个核](https://daily.xplanc.org/zh/python/Python-的-GIL：多线程为什么跑不满一个核.md)
- [Python 的 super() 到底调用了谁](https://daily.xplanc.org/zh/python/Python-的-super%28%29-到底调用了谁.md)
- [is 不是更严格的 ==](https://daily.xplanc.org/zh/python/is-不是更严格的-==.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
