> 原文链接：[Kotlin 的 inline：lambda 里的 return 为什么能跳出去 - 码日新 · 每日文章](https://daily.xplanc.org/zh/kotlin/Kotlin-的-inline：lambda-里的-return-为什么能跳出去.md)

---

# Kotlin 的 inline：lambda 里的 return 为什么能跳出去

先看一段能正常编译的代码：

```kotlin
fun firstNegative(numbers: List<Int>): Int? {
    numbers.forEach {
        if (it < 0) return it
    }
    return null
}
```

`return it` 写在 lambda 里，返回的却是 `firstNegative`。把 `forEach` 换成自己写的高阶函数，同样一行 `return` 立刻报错：

```kotlin
fun forEachTwice(action: (Int) -> Unit) {
    // ...
}

fun firstNegative(numbers: List<Int>): Int? {
    forEachTwice {
        if (it < 0) return it   // 编译错误：'return' is not allowed here
    }
    return null
}
```

两段代码的差别只有一个：标准库的 `forEach` 带 `inline`。这个修饰符改的不是性能，而是**语义**。

## inline 做的事：把函数体搬过去

```kotlin
inline fun log(tag: String, message: () -> String) {
    println("[$tag] ${message()}")
}

fun main() {
    log("app") { "started" }
}
```

编译器生成的等价代码是：

```kotlin
fun main() {
    println("[app] " + "started")
}
```

没有 `Function0` 实例，没有 `invoke()` 调用，也没有多出来的栈帧。而不加 `inline` 时，每次调用都要创建一个 lambda 对象，再通过虚方法调回函数体。

这正是 `let`、`run`、`apply`、`also`、`with`、`use`、`forEach` 全都标着 `inline` 的原因：它们基本只是控制结构的包装，包一层对象实在不划算。

## 非局部返回：return 的目标是调用方

既然 lambda 的函数体被复制进了 `firstNegative` 内部，它就不再有自己的边界，`return` 自然指向最近的那个真实函数。这就是**非局部返回**（non-local return）。

如果只想跳出当前 lambda，用标签：

```kotlin
fun findFirstEven(numbers: List<Int>): Int? {
    numbers.forEach {
        if (it % 2 == 0) return@forEach   // 只是跳过这一轮
    }
    return null
}
```

隐式标签就是函数名。嵌套多层时标签会撞名，可以显式命名：

```kotlin
outer@ for (row in grid) {
    for (cell in row) {
        if (cell == target) break@outer
    }
}
```

非内联的 lambda 之所以做不到，是因为它被编译成一个对象，`return` 需要从一个已经返回过的栈帧里再往外跳，字节码层面无法表达。Kotlin 干脆在编译期禁掉。

`use` 是个很好的例子：它既是 `inline`，内部又有 `try/finally`。因为整段代码被内联，你在 lambda 里 `return`，`finally` 依然会执行——关闭资源的逻辑不会因为提前返回而漏掉。

## crossinline：想内联，但不许你跑掉

```kotlin
inline fun runLater(block: () -> Unit) {
    val runnable = Runnable { block() }   // 编译错误
}
```

错误信息很直白：

```
Can't inline 'block' here: it may contain non-local returns.
Add 'crossinline' modifier to parameter declaration 'block'
```

原因还是栈帧：`block` 被塞进了另一个对象，将来在哪个线程、哪一层调用都不确定，非局部返回没法保证能跳对地方。

加上 `crossinline` 之后，`block` 仍然被内联（不产生 lambda 对象），但调用点的 `return` 会被拒绝：

```kotlin
inline fun runLater(crossinline block: () -> Unit) {
    val runnable = Runnable { block() }
    runnable.run()
}

fun main() {
    runLater {
        println("hi")
        // return  // 编译错误
    }
}
```

## noinline：有些 lambda 必须留下

如果参数需要被保存、被传递、被当成值使用，就不能内联：

```kotlin
inline fun measure(
    block: () -> Unit,
    noinline onDone: () -> Unit,
) {
    val start = System.nanoTime()
    block()
    callbacks.add(onDone)   // 必须是个真实对象
    println("${System.nanoTime() - start} ns")
}
```

三种修饰符的对照：

| 写法 | 是否生成对象 | 能否非局部返回 | 典型场景 |
| --- | --- | --- | --- |
| 默认 | 否 | 能 | 小工具函数、控制结构包装 |
| `noinline` | 是 | 不能 | 要存起来、要传给别的函数 |
| `crossinline` | 否 | 不能 | lambda 在另一个执行上下文里被调用 |

## reified：类型实参也被复制进去

泛型在 JVM 上会被擦除，所以下面这行编译不过：

```kotlin
fun <T> isString(value: Any) = value is T
// Cannot check for instance of erased type: T
```

`inline` 打开了一个例外。因为调用点的代码是被复制过去的，编译器可以在这个位置把 `T` 直接替换成具体类型：

```kotlin
inline fun <reified T> Any.isOfType(): Boolean = this is T

fun main() {
    println("hi".isOfType<String>())   // true
    println(42.isOfType<String>())     // false
}
```

生成的字节码里就是一条 `INSTANCEOF java/lang/String`，运行时不需要任何类型信息。

这在需要类型信息的场景里非常实用：

```kotlin
inline fun <reified T : Enum<T>> String.toEnumOrNull(): T? =
    enumValues<T>().firstOrNull { it.name == this }

inline fun <reified T> Gson.fromJson(json: String): T =
    fromJson(json, T::class.java)

inline fun <reified T : Activity> Context.startActivity() {
    startActivity(Intent(this, T::class.java))
}
```

但 `reified` 只保留了**最外层**的类型实参。当 `T = List<Foo>` 时，`T::class.java` 拿到的是 `java.util.List`，`Foo` 这一层早就被擦掉了。要拿完整类型，得用 `typeOf<T>()` 得到 `KType`，或者像 Gson 那样改用 `TypeToken`。

还有几个限制：

- `reified` 只能写在 `inline` 函数的类型参数上，类上不行；
- 不能 `T()` 凭空构造实例，Kotlin 没有这种语法；
- Java 调用方拿不到类型实参，实际会退化成擦除后的行为。

## 代价：代码是复制过去的

`inline` 不是"加个优化提示"，它真的把函数体抄了一份到每个调用点。

1. **字节码膨胀**。函数体 50 行、调用点 200 个，就是 10000 行字节码。IDE 会提示：`Expected performance impact from inlining is insignificant`。
2. **公开的 inline 函数是二进制 API**。函数体已经写进调用方的 class 文件里了，你改了库里的实现，调用方不重新编译就还是旧逻辑。库作者尤其要小心。
3. **访问权限收紧**。public inline 函数不能直接碰 `private` / `internal` 成员，报错 `Public-API inline function cannot access non-public-API`，得给成员加 `@PublishedApi`。
4. **不能是虚函数**。`open`、`abstract` 成员都不能标 `inline`，也不能递归调用自己。
5. **调试体验变差**。断点位置可能对不上，调用栈里看不到那个被内联掉的函数。

## 什么时候该写 inline

判断标准其实很短：

- 参数里有函数类型，且函数体很小 → 加 `inline`；
- 需要 `reified` → 必须 `inline`；
- 函数体很大、只有一个调用点、没有 lambda 参数 → 别加；
- 需要被继承、被反射、被 Java 当普通方法调用 → 别加。

回到开头那行 `return`。它之所以能跳出去，不是因为 Kotlin 的 lambda 特殊，而是因为那段代码根本没有被包进 lambda 里——它就在 `firstNegative` 的函数体中，只是你看起来像在括号里面。

`inline` 改变的是代码被放在哪里，性能只是顺带的副产品。

## 相关文章

- [第一次访问才计算：拆开 Kotlin 的 lazy 委托](https://daily.xplanc.org/zh/kotlin/第一次访问才计算：拆开-Kotlin-的-lazy-委托.md)
- [Kotlin 协程：被 catch 吞掉的取消](https://daily.xplanc.org/zh/kotlin/Kotlin-协程：被-catch-吞掉的取消.md)
- [Kotlin Sequence：同一条链，遍历两次为何不同](https://daily.xplanc.org/zh/kotlin/Kotlin-Sequence：同一条链，遍历两次为何不同.md)
- [Kotlin 扩展函数：写在类外面的方法，运行时去哪了](https://daily.xplanc.org/zh/kotlin/Kotlin-扩展函数：写在类外面的方法，运行时去哪了.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
