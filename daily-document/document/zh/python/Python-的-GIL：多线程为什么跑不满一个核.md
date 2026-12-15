> 原文链接：[Python 的 GIL：多线程为什么跑不满一个核 - 码日新 · 每日文章](https://daily.xplanc.org/zh/python/Python-的-GIL：多线程为什么跑不满一个核.md)

---

# Python 的 GIL：多线程为什么跑不满一个核

两个线程同时算两个大循环，耗时却和串行差不多，有时还更慢。第一次遇到这种情况，常见解释有三种：机器只有单核、代码没写对、Python 的多线程是假的。前两个通常不对，第三个只说对了一半：线程是真的，操作系统也确实把两个线程调度到了两个核上，只是它们在抢同一把锁。

## 先看一个跑不出加速的例子

```python
import time
from concurrent.futures import ThreadPoolExecutor

def burn(n):
    total = 0
    for i in range(n):
        total += i * i
    return total

N = 20_000_000

start = time.perf_counter()
burn(N)
burn(N)
print("串行:", round(time.perf_counter() - start, 2), "秒")

start = time.perf_counter()
with ThreadPoolExecutor(max_workers=2) as pool:
    list(pool.map(burn, [N, N]))
print("两线程:", round(time.perf_counter() - start, 2), "秒")
```

在一台 8 核机器上，典型输出是这样：

```text
串行: 2.41 秒
两线程: 2.44 秒
```

没有减半，也没有变成四分之一。用 `top` 看，进程的 CPU 占用始终在 100% 附近徘徊，而不是 200%。

## GIL 到底锁住了什么

CPython 解释器里有一把全局锁，叫 GIL（Global Interpreter Lock）。任何线程想执行 Python 字节码，必须先拿到它。所以同一时刻，一个解释器进程内只有一个线程在跑 Python 代码。

这把锁并不是一直不放。线程会在两种情况下让出它：

- 执行到阻塞操作，比如 `time.sleep()`、`socket.recv()`、读文件、`threading.Lock.acquire()` 等待时，会主动释放 GIL；
- 持有时间超过切换间隔，默认 5 毫秒（`sys.getswitchinterval()`），解释器会挂起当前线程，把 GIL 交给下一个排队的线程。

这解释了上面的实验结果：纯计算代码几乎不碰阻塞调用，两个线程只能每 5 毫秒轮换一次，轮流使用一个核。频繁切换还带来额外开销，所以两线程常常比串行更慢。

还有一类例外值得记住：C 扩展在长时间计算时会主动释放 GIL。NumPy 的大数组运算、`hashlib` 的哈希、`zlib` 压缩、`sqlite3` 查询，都是这样。所以“Python 多线程不能并行”这句话要加限定：不能并行执行的是 Python 字节码，C 代码里可以。

可以自己验证一下，把纯 Python 循环换成 NumPy：

```python
import numpy as np
from concurrent.futures import ThreadPoolExecutor

a = np.random.rand(4000, 4000)

def matmul(_):
    return a @ a

with ThreadPoolExecutor(max_workers=2) as pool:
    list(pool.map(matmul, range(2)))
```

这里的耗时通常能接近减半，因为矩阵乘法的大部分时间在释放了 GIL 的 C 代码里。

## 锁住了字节码，没锁住你的逻辑

GIL 只保证“一条字节码执行时不会被别的线程插进来”，不保证“一行 Python 代码是原子的”。`counter += 1` 会被编译成好几条指令：

```python
import dis

counter = 0

def add():
    global counter
    counter += 1

dis.dis(add)
```

输出大致是：

```text
LOAD_GLOBAL   1 (NULL + counter)
LOAD_CONST    1 (1)
BINARY_OP     13 (+=)
STORE_GLOBAL  1 (counter)
```

线程可能在 `LOAD_GLOBAL` 之后、`STORE_GLOBAL` 之前被换下去。另一个线程读到同样的旧值，各自加一，再各自写回，结果只增加了一次。这就是为什么下面这段代码几乎不可能得到 4000000：

```python
import sys
import threading

counter = 0

def add():
    global counter
    for _ in range(1_000_000):
        counter += 1

sys.setswitchinterval(1e-6)    # 把切换间隔压到 1 微秒，让问题稳定复现
threads = [threading.Thread(target=add) for _ in range(4)]
for t in threads:
    t.start()
for t in threads:
    t.join()

print(counter)    # 常见结果在 1500000 到 2500000 之间
```

默认的 5 毫秒间隔下这个错误也会发生，只是概率低、更难复现。把它调小不是为了“修 bug”，而是为了让 bug 现身。

## 修好它：锁、局部累加、换工具

最直接的修法是加锁：

```python
lock = threading.Lock()

def add():
    global counter
    for _ in range(1_000_000):
        with lock:
            counter += 1
```

结果正确了，但每次自增都要进出一次锁，速度会明显下降。更实用的写法是先在局部变量里累加，最后只加一次：

```python
def add():
    global counter
    local = 0
    for _ in range(1_000_000):
        local += 1
    with lock:
        counter += local
```

局部变量不共享，循环里不需要任何同步；锁只在收尾时用一次。

如果多个线程要传递数据，优先用 `queue.Queue`，它内部已经处理好了同步，比手写“列表 + 条件变量”可靠得多：

```python
import queue
import threading

q = queue.Queue()

def worker():
    while True:
        item = q.get()
        if item is None:
            break
        print("处理", item)
        q.task_done()

t = threading.Thread(target=worker)
t.start()
for i in range(5):
    q.put(i)
q.put(None)
t.join()
```

## 什么时候该用线程

判断标准只有一个：这段时间里，线程是在算，还是在等。

```python
import time
from concurrent.futures import ThreadPoolExecutor

def io_task(i):
    time.sleep(0.5)    # 模拟一次网络或磁盘等待
    return i

start = time.perf_counter()
for i in range(8):
    io_task(i)
print("串行:", round(time.perf_counter() - start, 2), "秒")      # 约 4.0

start = time.perf_counter()
with ThreadPoolExecutor(max_workers=8) as pool:
    list(pool.map(io_task, range(8)))
print("八线程:", round(time.perf_counter() - start, 2), "秒")    # 约 0.5
```

等待期间 GIL 是释放的，八个线程可以同时挂在 I/O 上。这也是爬虫、批量请求、读写文件这类任务用线程池能提速的原因。

CPU 密集的任务则应该换进程：

```python
from concurrent.futures import ProcessPoolExecutor

with ProcessPoolExecutor() as pool:
    results = list(pool.map(burn, [N, N]))
```

每个进程有自己的解释器和自己的 GIL，能真正同时计算。代价是数据要序列化，启动也更重。

| 场景 | 线程 | 进程 | asyncio |
| --- | --- | --- | --- |
| CPU 密集 | 无加速，可能更慢 | 能利用多核 | 无加速 |
| 阻塞 I/O | 有效 | 有效但开销大 | 有效，需要异步库 |
| 共享数据 | 直接共享，需加锁 | 需序列化传递 | 单线程，基本不用锁 |
| 启动开销 | 小 | 大 | 最小 |

## 3.13 之后的新选项

CPython 3.13 开始提供实验性的 free-threaded 构建（可执行文件叫 `python3.13t`），3.14 起转为正式支持，它移除了 GIL，让多个线程真正并行执行字节码。判断当前解释器有没有开 GIL：

```python
import sys
print(sys._is_gil_enabled())
```

普通构建会打印 `True`；free-threaded 构建默认打印 `False`，也可以用环境变量 `PYTHON_GIL=1` 临时把 GIL 打开，方便排查扩展兼容问题。

但有几点需要注意：

- 默认安装的 Python 仍然带 GIL，“多线程能并行”还不是普遍情况；
- free-threaded 构建的单线程性能通常略低，官方也在持续优化；
- C 扩展需要显式声明支持无 GIL，否则会强制打开 GIL 或直接拒绝加载；
- 即便没有 GIL，`counter += 1` 依然不是原子操作，该加的锁一个都不能少。

所以更稳妥的做法是：先按“有没有 GIL”来选工具——等待多就用线程或 asyncio，计算多就用进程；等依赖链和部署环境都迁到 free-threaded 构建之后，再重新评估。把 `sys._is_gil_enabled()` 写进启动日志，是个成本很低的做法，能让以后排查性能问题时少猜一轮。

## 相关文章

- [Python 导入机制实战：改了代码为什么不生效](https://daily.xplanc.org/zh/python/Python-导入机制实战：改了代码为什么不生效.md)
- [浅拷贝到底浅在哪里](https://daily.xplanc.org/zh/python/浅拷贝到底浅在哪里.md)
- [Python 的 super() 到底调用了谁](https://daily.xplanc.org/zh/python/Python-的-super%28%29-到底调用了谁.md)
- [Python 编码：默认值替你做的决定](https://daily.xplanc.org/zh/python/Python-编码：默认值替你做的决定.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
