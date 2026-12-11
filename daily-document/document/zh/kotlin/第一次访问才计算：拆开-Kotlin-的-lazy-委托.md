> 原文链接：[第一次访问才计算：拆开 Kotlin 的 lazy 委托 - 码日新 · 每日文章](https://daily.xplanc.org/zh/kotlin/第一次访问才计算：拆开-Kotlin-的-lazy-委托.md)

---

# 第一次访问才计算：拆开 Kotlin 的 lazy 委托

`val config by lazy { loadConfig() }` 这行代码看起来只是“延迟初始化”，但它同时做了三件事：把计算推迟到第一次读取、把结果缓存下来、以及在多线程下决定谁来计算。前两件事大家都知道，第三件事经常被忽略——而默认选项是一把锁。

## 最基本的行为

```kotlin
class AppConfig {
    val token: String by lazy {
        println("读取 token...")
        "abc-123"
    }
}

fun main() {
    val config = AppConfig()
    println("对象已创建")
    println(config.token)
    println(config.token)
}
```

输出：

```text
对象已创建
读取 token...
abc-123
abc-123
```

初始化代码只在第一次访问 `token` 时执行，之后直接返回缓存值。对象创建阶段没有任何读取动作，这就是 `lazy` 最直接的价值：把昂贵的初始化推迟到真正需要它的时候。

`lazy` 只能用于 `val`。它返回一个 `Lazy<T>` 对象，属性委托语法 `by` 会在读取时调用它的 `value`。你也可以手动检查初始化状态：

```kotlin
class Report {
    val data: List<Int> by lazy {
        println("生成数据")
        listOf(1, 2, 3)
    }

    fun printStatus() {
        println("已初始化: ${this::data.isInitialized()}")
        println(data.first())
        println("已初始化: ${this::data.isInitialized()}")
    }
}

fun main() {
    Report().printStatus()
}
```

`isInitialized()` 通过属性引用调用，不会触发求值。这个接口适合做诊断日志或“只在已初始化时才清理”的场景。

## 三种线程模式

`lazy` 的签名里有一个容易被跳过的参数：`LazyThreadSafetyMode`。默认值是 `SYNCHRONIZED`。

| 模式 | 并发行为 | 初始化执行次数 | 适合场景 |
| --- | --- | --- | --- |
| `SYNCHRONIZED` | 加锁，同一时刻只有一个线程初始化 | 1 次 | 多线程共享状态（默认） |
| `PUBLICATION` | 允许多个线程同时计算，先完成的结果生效 | 可能多次 | 初始化幂等且成本可接受 |
| `NONE` | 无同步保护 | 不保证 | 单线程，或外部已保证同步 |

### SYNCHRONIZED：默认的双重检查锁

```kotlin
import kotlin.concurrent.thread

fun main() {
    val value: Int by lazy(LazyThreadSafetyMode.SYNCHRONIZED) {
        println("计算发生在 ${Thread.currentThread().name}")
        Thread.sleep(200)
        42
    }

    val threads = List(4) { index ->
        thread(name = "worker-$index") {
            println("${Thread.currentThread().name} 拿到 $value")
        }
    }
    threads.forEach { it.join() }
}
```

典型输出里，“计算发生在...”只会出现一次，其他线程等待同一个结果。JVM 上的实现使用双重检查锁：未初始化时进入同步块，初始化完成后后续读取不再加锁。这也是它适合作为默认值的原因——正确性优先，读取路径仍然便宜。

需要注意递归初始化。如果初始化函数在完成前又访问了同一个属性，`SYNCHRONIZED` 模式会直接报错：

```kotlin
object Bad {
    val name: String by lazy {
        "Hello, $name" // 初始化尚未完成时再次访问
    }
}

fun main() {
    println(Bad.name)
}
```

运行结果是 `IllegalStateException`（Lazy value not initialized yet）。这类问题常出现在两个 `lazy` 属性互相引用时，排查时要把“第一次访问”当成一次真实的函数调用来跟踪。

### PUBLICATION：允许重复计算，但只保留一个结果

```kotlin
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

fun main() {
    val counter = AtomicInteger(0)
    val value: Int by lazy(LazyThreadSafetyMode.PUBLICATION) {
        val n = counter.incrementAndGet()
        println("${Thread.currentThread().name} 计算了第 $n 次")
        Thread.sleep(100)
        n * 10
    }

    val threads = List(4) { index ->
        thread(name = "worker-$index") {
            println("${Thread.currentThread().name} 拿到 $value")
        }
    }
    threads.forEach { it.join() }
    println("实际计算次数 = ${counter.get()}")
}
```

多个线程可能同时进入初始化块，所以“计算了第 n 次”可能出现不止一行。但所有线程最终看到的 `value` 是同一个已发布的结果，后完成的计算结果会被丢弃。

这个模式适合初始化函数没有副作用、重复执行也不会出错的场景，例如构建一个只读查找表。反过来，如果初始化里会写文件、扣库存、注册全局回调，就不要用它。

### NONE：把同步责任交给调用者

```kotlin
fun main() {
    val greeting: String by lazy(LazyThreadSafetyMode.NONE) {
        println("初始化")
        "hello"
    }

    println(greeting)
    println(greeting)
}
```

`NONE` 没有任何锁，也没有发布保证。它的优势是少了一层同步开销，适合明确处于单线程中的局部状态，比如 Android 主线程上的 UI 辅助数据，或者函数内部的局部 `val`。

```kotlin
fun render(items: List<String>) {
    val normalized by lazy(LazyThreadSafetyMode.NONE) {
        items.map { it.trim().lowercase() }
    }

    if (items.isNotEmpty()) {
        println(normalized)
    }
}
```

如果同一个 `NONE` 实例可能被多个线程同时首次访问，结果是未定义的竞争行为：初始化可能执行多次，甚至可能观察到不完整状态。多线程场景下不要图省事选它。

## 容易踩的几个坑

**`lazy` 可以缓存 `null`，但只会算一次。** 这听起来正常，却常在“查不到就稍后重试”的逻辑里出问题：

```kotlin
class UserRepository {
    private var source: String? = "u-1"

    val userId: String? by lazy {
        println("查询一次")
        source // 第一次是 null，就永远是 null
    }
}
```

如果值可能从“暂时没有”变成“后来有了”，`lazy` 就不合适，它表达的是一次性的计算，不是可刷新的缓存。

**lambda 会捕获外部引用。** `lazy` 持有初始化 lambda，直到初始化完成后才释放对计算过程的依赖；而属性本身会一直持有结果对象。把一个很大的临时对象塞进 lambda，等于延长了它的存活时间。初始化逻辑最好只捕获真正需要的数据。

**不要用 `lazy` 表达可变状态。** `lazy` 缓存的是单个值，后续访问不会重新计算。如果你需要“按条件重新加载”，应该显式建一个状态对象或函数，而不是指望委托帮你刷新。

**`lazy` 不是 `lateinit` 的同义词。** 两者都能推迟初始化，但语义不同：

| 特性 | `lazy` | `lateinit` |
| --- | --- | --- |
| 关键字/机制 | 委托属性 | 变量修饰符 |
| 可变性 | `val` | `var` |
| 初始化时机 | 第一次读取时自动计算 | 由代码在之后显式赋值 |
| 适合类型 | 任意类型 | 非空对象类型（非原始类型） |
| 未初始化访问 | 触发计算或抛出初始化异常 | 抛出 `UninitializedPropertyAccessException` |

依赖注入框架填充字段时常用 `lateinit`；值由自身逻辑推导且只算一次时，用 `lazy` 更贴切。

## 怎么选

选择可以压缩成三条判断：

- 不确定是否有并发访问，保留默认 `SYNCHRONIZED`。
- 明确单线程，并且这个属性在热点路径上，使用 `NONE`。
- 多线程但初始化函数纯粹、可重复、没有副作用，才考虑 `PUBLICATION`。

`lazy` 的价值不只是少写一个 `if (cached == null)`。它把“何时计算”和“如何安全地只计算一次”写进了类型化的委托里。代价则藏在模式选择中：默认安全，但不是免费的；去掉锁很容易，但前提必须由你自己证明。

## 相关文章

- [Kotlin Sequence：同一条链，遍历两次为何不同](https://daily.xplanc.org/zh/kotlin/Kotlin-Sequence：同一条链，遍历两次为何不同.md)
- [Kotlin 扩展函数：写在类外面的方法，运行时去哪了](https://daily.xplanc.org/zh/kotlin/Kotlin-扩展函数：写在类外面的方法，运行时去哪了.md)
- [Kotlin 协程：被 catch 吞掉的取消](https://daily.xplanc.org/zh/kotlin/Kotlin-协程：被-catch-吞掉的取消.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
