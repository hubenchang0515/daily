> 原文链接：[Kotlin Sequence：同一条链，遍历两次为何不同 - 码日新 · 每日文章](https://daily.xplanc.org/zh/kotlin/Kotlin-Sequence：同一条链，遍历两次为何不同.md)

---

# Kotlin Sequence：同一条链，遍历两次为何不同

先看一段让人困惑的代码。你写了一条 `Sequence` 链，过滤、映射一气呵成，然后分别遍历了两次：

```kotlin
val seq = sequenceOf(1, 2, 3, 4, 5)
    .filter { println("filter: $it"); it % 2 == 0 }
    .map { println("map: $it"); it * 10 }

println("第一次：${seq.toList()}")
println("第二次：${seq.toList()}")
```

输出里 `filter` 和 `map` 的日志各打印了两遍。如果链里混进了随机数、时间戳或者外部状态，两次遍历拿到的结果就会不一样。

这不是 bug，而是 `Sequence` 的设计使然：它是惰性的，而且不缓存中间结果。

## List 和 Sequence，根本区别在哪

`List` 的扩展函数是 eager（急切）的——每次操作都生成一个新的集合：

```kotlin
val list = (1..5).toList()
val result = list
    .filter { it % 2 == 0 }  // 立刻计算出 [2, 4]
    .map { it * 10 }         // 立刻计算出 [20, 40]
// 过程中创建了两个临时 List
```

`Sequence` 则完全不同。它的中间操作只做一件事：返回一个新的 `Sequence` 实例，把上游包装起来。此时什么计算都没发生。直到调用 `toList()`、`first()`、`count()` 这类终端操作时，才会真正开始迭代。

从接口上看，`Sequence<T>` 只有一个方法：

```kotlin
public interface Sequence<out T> {
    public operator fun iterator(): Iterator<T>
}
```

每次调用 `iterator()` 都会创建一个新的迭代器。终端操作本质上就是拿到迭代器，然后逐个拉取元素。这就是"每次遍历都重新执行整条链"的根源。

## 数据是怎么"流"过去的

假设有这条链：

```kotlin
val seq = (1..5).asSequence()
    .filter { it % 2 == 0 }
    .map { it * 10 }
```

调用 `seq.toList()` 时的执行顺序是：

1. 源头 `1..5` 拿出 `1`，`filter` 判断为 false，丢弃，继续下一个
2. 拿出 `2`，`filter` 通过，`map` 把它变成 `20`，收进结果
3. 拿出 `3`，丢弃；拿出 `4`，变成 `40`；拿出 `5`，丢弃

可以看到，元素是一个一个流过整条链的，而不是先生成完整的过滤结果再整体映射。这种"拉"模型带来两个好处：中间不创建临时集合，节省内存；短路操作可以提前终止。

比如：

```kotlin
val firstEven = (1..1_000_000).asSequence()
    .filter { it % 2 == 0 }
    .map { expensiveOperation(it) }
    .first()  // 只处理 2，后面的 999998 个元素完全不碰
```

换成 `List` 的写法，`filter` 和 `map` 会把一百万个元素全算一遍，哪怕你只要第一个结果。

## 真正的坑：链里带了状态

重复计算本身不一定是问题，顶多浪费性能。但如果链里掺了可变状态，两次遍历的结果就会分叉：

```kotlin
val seq = (1..3).asSequence()
    .map { it to System.currentTimeMillis() }

println(seq.toList())
Thread.sleep(20)
println(seq.toList())  // 时间戳全变了
```

再比如随机数：

```kotlin
val randomSeq = (1..3).asSequence().map { Random.nextInt(100) }

println(randomSeq.toList())  // [42, 17, 89]
println(randomSeq.toList())  // [73, 5, 61]，完全不同
```

还有更隐蔽的：在 `map` 里读写外部变量、发送网络请求、写数据库。在 `Sequence` 里，这些副作用会在每次遍历时重新执行。你可能以为"定义一次，执行一遍"，实际上是"定义一次，每遍历一次就执行一遍"。

## 怎么避免重复计算

**方案一：需要多次使用时转成 List**

```kotlin
val seq = (1..5).asSequence()
    .filter { it % 2 == 0 }
    .map { it * 10 }

val cached = seq.toList()  // 只计算一次
println(cached)
println(cached)  // 直接用缓存，不再触发计算
```

这是最简单也最常用的做法。一旦调用 `toList()`，惰性链就变成了普通的 `List`，后续遍历完全稳定。

**方案二：用 `constrainOnce()` 限制遍历次数**

```kotlin
val seq = sequenceOf(1, 2, 3).constrainOnce()

println(seq.toList())  // 正常
println(seq.toList())  // 抛出 IllegalStateException
```

`constrainOnce()` 会把迭代器"用掉"，第二次遍历直接抛异常。它适合用来防守——如果你不希望一段惰性链被意外地遍历多次，宁可让它早点崩，也比悄悄产生错误结果好。

**方案三：把状态固定在源头**

如果链里必须用到随机数或时间戳，让它在源头生成一次，然后作为不可变数据传下去：

```kotlin
val values = (1..3).map { it to Random.nextInt(100) }  // 先算好
val seq = values.asSequence().filter { it.second > 50 }

println(seq.toList())
println(seq.toList())  // 结果一致，因为随机数已经固定
```

## 什么时候该用 Sequence

`Sequence` 不是 `List` 的替代品，它有明确的适用场景：

| 场景 | 推荐 |
|------|------|
| 数据集大，链式操作多 | `Sequence`，避免大量中间集合 |
| 需要 `first()`、`take(n)` 等短路操作 | `Sequence`，可以提前终止 |
| 小集合，会多次遍历 | `List`，简单直接 |
| 链里有副作用或不确定值 | `List`，或先 `toList()` 缓存 |
| 需要随机访问、获取 `size` | `List`，`Sequence` 没有这些能力 |

一个经验法则：如果你写下 `asSequence()` 只是为了链式调用好看，数据又不算大，直接用 `List` 更省心。如果你确实在处理几十万条记录，或者需要短路，`Sequence` 才会真正发挥价值。

## 记住这一条

`Sequence` 是一条"配方"，不是一道"菜"。每次遍历都是按配方重新做一遍。想要稳定的结果，就在合适的时机把它"做出来"——`toList()` 一下，后面就不用再担心了。

## 相关文章

- [Kotlin 协程：被 catch 吞掉的取消](https://daily.xplanc.org/zh/kotlin/Kotlin-协程：被-catch-吞掉的取消.md)
- [Kotlin 扩展函数：写在类外面的方法，运行时去哪了](https://daily.xplanc.org/zh/kotlin/Kotlin-扩展函数：写在类外面的方法，运行时去哪了.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
