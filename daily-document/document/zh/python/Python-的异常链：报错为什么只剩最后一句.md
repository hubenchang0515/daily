> 原文链接：[Python 的异常链：报错为什么只剩最后一句 - 码日新 · 每日文章](https://daily.xplanc.org/zh/python/Python-的异常链：报错为什么只剩最后一句.md)

---

# Python 的异常链：报错为什么只剩最后一句

线上日志里躺着这么一行：

```
ValueError: 配置缺少 port
```

没有文件，没有行号，没有最初那个 `KeyError`。翻代码才发现，底层读配置时抛的是 `KeyError`，中间被 `try/except` 包了一层，重新抛了个 `ValueError`。原始异常并没有消失，它只是被藏在了异常链里——而打印链的那部分，被某种写法掐断了。

Python 从 3.0 起就给每个异常准备了 `__context__` 和 `__cause__` 两个字段，专门用来记录“这个错是被哪个错带出来的”。理解这两个字段，才能决定日志里该出现什么。

## 隐式链：except 里再抛，解释器替你记了一笔

先看一段会“自动挂链”的代码：

```python
def read_port(config):
    try:
        return int(config["port"])
    except KeyError:
        raise ValueError("配置缺少 port")

read_port({"host": "127.0.0.1"})
```

运行后输出是两段：

```
Traceback (most recent call last):
  File "demo.py", line 3, in read_port
    return int(config["port"])
KeyError: 'port'

During handling of the above exception, another exception occurred:

Traceback (most recent call last):
  File "demo.py", line 7, in <module>
    read_port({"host": "127.0.0.1"})
  File "demo.py", line 5, in read_port
    raise ValueError("配置缺少 port")
ValueError: 配置缺少 port
```

那句 `During handling of the above exception, another exception occurred` 就是隐式链的标志。规则很简单：**在一个正在处理异常的 `except` 或 `finally` 块里抛出新的异常时，解释器会把当前异常塞进新异常的 `__context__`**。

可以直接验证：

```python
try:
    {}["port"]
except KeyError as first:
    try:
        raise ValueError("bad config")
    except ValueError as second:
        print(second.__context__ is first)      # True
        print(second.__cause__)                 # None
        print(second.__suppress_context__)      # False
```

注意前提是“正在处理异常”。在普通代码路径上抛出的异常，`__context__` 是 `None`，不会凭空多出一段。

## 显式链：from 决定读者看到哪一句

隐式链的问题是可读性差：两段堆栈并列，读者得自己判断谁是因、谁是果。`raise ... from` 把关系说清楚：

```python
def read_port(config):
    try:
        return int(config["port"])
    except KeyError as e:
        raise ValueError(f"配置缺少 {e.args[0]}") from e
```

输出的连接句变成：

```
The above exception was the direct cause of the following exception:
```

同时 `__cause__` 指向原异常，`__suppress_context__` 被置为 `True`。这三种写法在 `except` 块内的差别可以列成一张表：

| 写法（均在 `except` 块内） | `__cause__` | `__context__` | `__suppress_context__` | 打印效果 |
| --- | --- | --- | --- | --- |
| `raise X` | `None` | 原异常 | `False` | 两段，`During handling…` |
| `raise X from e` | 原异常 | 原异常 | `True` | 两段，`direct cause…` |
| `raise X from None` | `None` | 原异常 | `True` | 只有 `X` |

关键在最后一行：`from None` 并没有清掉 `__context__`，它只是把 `__suppress_context__` 设成 `True`，让格式化器闭嘴。异常对象本身仍然完整，这一点后面还会用到。

## 三个把异常弄丢的写法

### 1. 用 `raise e` 代替 `raise`

```python
try:
    int("abc")
except ValueError as e:
    raise e
```

裸 `raise` 会原样重抛，堆栈保持原样。`raise e` 则会在堆栈顶部多出一帧，指向 `raise e` 所在的行，原始的出错行被压在下面：

```
Traceback (most recent call last):
  File "demo.py", line 3, in <module>
    raise e
  File "demo.py", line 2, in <module>
    int("abc")
ValueError: invalid literal for int() with base 10: 'abc'
```

原始信息还在，但读者第一眼看到的是“错误发生在 `raise e`”，排查时得往下多翻一层。在 `except` 块里想重抛，写裸 `raise` 就够了。

### 2. `finally` 里的 `return`、`break`、`continue`

```python
def f():
    try:
        raise RuntimeError("boom")
    finally:
        return 1

print(f())   # 1
```

`RuntimeError` 凭空消失了。`finally` 块里的 `return` 会覆盖正在传播的异常，`break` 和 `continue` 在循环里同理。这类代码通常出现在“无论如何都要返回缓存值”的清理逻辑里，一旦真的出错，错误就被静默吞掉。

### 3. 只记 `str(e)`

```python
logger.error("读取端口失败: %s", e)
```

`str(e)` 只有一行消息，堆栈、`__cause__`、`__context__` 全部丢失。这是日志里“只剩最后一句”的最常见原因。

## 把整条链交给日志

在 `except` 块内，`logger.exception` 会自动带上当前异常的完整堆栈，包括异常链：

```python
import logging

logger = logging.getLogger(__name__)

try:
    port = read_port(config)
except ValueError:
    logger.exception("读取端口失败")
    raise
```

`logger.exception` 依赖 `sys.exc_info()`，离开 `except` 块之后就取不到了。如果必须在块外记录，把异常对象显式传进去：

```python
try:
    port = read_port(config)
except ValueError as e:
    logger.error("读取端口失败", exc_info=e)
    raise
```

`exc_info` 接受异常实例，格式化时会走和 `traceback.print_exception` 相同的逻辑，因此同样尊重 `__suppress_context__`。这就带出一个反直觉的结论：**用了 `from None` 的地方，日志里也看不到原始异常**。

## 什么时候该用 `from None`

库或 CLI 的对外边界是典型场景。用户不该看到 `json.decoder.JSONDecodeError` 的内部堆栈，只需要知道“配置文件格式不对”：

```python
class ConfigError(Exception):
    pass

def load_config(path):
    try:
        with open(path) as f:
            return json.load(f)
    except json.JSONDecodeError:
        raise ConfigError(f"配置文件格式错误: {path}") from None
```

但如果这个异常同时要进日志，正确做法是先把原始异常记下来，再对外隐藏：

```python
    except json.JSONDecodeError:
        logger.debug("解析失败", exc_info=True)
        raise ConfigError(f"配置文件格式错误: {path}") from None
```

顺序不能反。先 `from None` 再交给上层记录，`__context__` 虽然还在对象里，格式化时却被压掉了，等于真丢了。

## 补充上下文：`add_note`

Python 3.11 起，异常对象多了 `__notes__`，可以在不改变异常类型的前提下附加信息，打印时排在消息后面：

```python
try:
    port = read_port(config)
except KeyError as e:
    e.add_note(f"配置文件: {path}")
    raise
```

输出会在 `KeyError: 'port'` 之后多出一行 `配置文件: /etc/app/config.ini`。比起为了加一句上下文就包一层新异常，`add_note` 更适合“补充现场”而不是“转换语义”。

同一版本还引入了 `ExceptionGroup` 和 `except*`，用于一次抛出多个异常：

```python
try:
    raise ExceptionGroup("批量任务失败", [ValueError("a"), TypeError("b")])
except* ValueError as eg:
    print("值错误:", eg.exceptions)
```

每个子异常各自保留自己的 `__context__`，整体又是一个组，打印时会展开成树状。日常业务代码用得不多，但并发任务汇总结果时很合适。

## 检查清单

- 包装异常时一律 `raise NewError(...) from e`，别让因果靠读者猜。
- 重抛用裸 `raise`，不用 `raise e`。
- 不在 `finally` 里写 `return`、`break`、`continue`。
- 日志用 `logger.exception(...)` 或 `exc_info=e`，不用 `str(e)`。
- 对外隐藏细节用 `from None`，但要在同一层先把原始异常记进日志。
- 只想补一句现场信息时，优先 `add_note`，而不是再造一个异常类型。

异常链不是装饰。它决定了半年后的你，看到的是一条能顺着走的因果，还是一句孤零零的结论。

## 相关文章

- [Python 的 super() 到底调用了谁](https://daily.xplanc.org/zh/python/Python-的-super%28%29-到底调用了谁.md)
- [异步 IO 入门：从阻塞到 asyncio](https://daily.xplanc.org/zh/python/异步-IO-入门：从阻塞到-asyncio.md)
- [is 不是更严格的 ==](https://daily.xplanc.org/zh/python/is-不是更严格的-==.md)
- [Python 的 GIL：多线程为什么跑不满一个核](https://daily.xplanc.org/zh/python/Python-的-GIL：多线程为什么跑不满一个核.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
