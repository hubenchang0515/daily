> 原文链接：[Kotlin 的只读集合，拦不住一次强转 - 码日新 · 每日文章](https://daily.xplanc.org/zh/kotlin/Kotlin-的只读集合，拦不住一次强转.md)

---

# Kotlin 的只读集合，拦不住一次强转

`val` 固定的是引用，`List` 限制的是你能调用哪些方法。把两者叠在一起，很容易让人以为集合已经被“锁死”；直到某处出现一次 `as MutableList`，或者调用方是 Java，这个假设才会被打破。

## 只读是编译期的约定

Kotlin 把集合接口分成了两组：`List`、`Set`、`Map` 面向读取，`MutableList`、`MutableSet`、`MutableMap` 额外提供写入方法。`MutableList` 继承自 `List`，所以 `MutableList` 可以传给接收 `List` 的函数。

但在 JVM 上，这两组接口最终都指向 `java.util.List`。Kotlin 编译器依靠元数据判断当前使用的是只读接口还是可变接口，并没有一个独立的“只读 List”类。因此强转可以绕过编译期检查：

```kotlin
fun main() {
    val list: List<Int> = mutableListOf(1, 2, 3)
    // list.add(4) // 编译错误：List 没有 add

    val writable = list as MutableList<Int>
    writable.add(4)

    println(list) // [1, 2, 3, 4]
}
```

`as` 不会在运行时验证“这个列表到底能不能写”。它只是把一个已经存在的 `java.util.List` 换成 Kotlin 的另一个接口类型，真正的写操作执行时才会检查底层实现是否允许。

`listOf` 的行为更不稳定。在 JVM 上，`listOf(1, 2, 3)` 通常返回 `Arrays.asList` 的固定长度列表：`mutable[0] = 9` 可以成功，`mutable.add(4)` 却会抛 `UnsupportedOperationException`；而 `listOf(1)` 走的是 `singletonList`，连 `set` 都不支持。只读接口本身并不承诺具体的运行时实现。

## 调用方手里还留着原集合

即使没有强转，只读参数也不等于“这个集合不会变”：

```kotlin
class Config(items: List<String>) {
    private val items = items

    fun contains(name: String) = name in items
}

fun main() {
    val source = mutableListOf("debug")
    val config = Config(source)

    source += "release"
    println(config.contains("release")) // true
}
```

参数类型只约束 `Config` 内部能调用什么方法，并不会阻止调用方继续持有 `source`。`Config` 保存的是同一个列表引用，外部修改之后，内部立刻就能看到变化。

属性暴露出内部集合也有同样的问题：

```kotlin
class Repository {
    private val _items = mutableListOf("a", "b")
    val items: List<String> get() = _items
}

fun main() {
    val repo = Repository()
    val leaked = repo.items as MutableList<String>
    leaked.add("c")
    println(repo.items) // [a, b, c]
}
```

这里的 `List` 只是对外展示时使用的接口类型，内部的 `MutableList` 并没有因此被隔离。

## Java 调用方看不到只读标记

Kotlin 的只读标记存在于 Kotlin 元数据中，Java 编译器只看到普通的方法签名：

```kotlin
class Repo {
    val items: List<String> = mutableListOf("a", "b")
}
```

```java
Repo repo = new Repo();
repo.getItems().add("c"); // Java 编译期不会拦
```

在 Kotlin 里，`repo.items.add("c")` 会直接编译失败；在 Java 里却能通过。至于运行时是否抛出异常，取决于底层列表实现：如果底层是 `ArrayList`，就真的改进去了；如果是 `Arrays.asList` 或不可变实现，才会在 `add` 时失败。因此，跨语言边界时，`List` 不能当作保护性边界。

## 复制和包装，各管一件事

要切断调用方与内部集合的共享引用，需要在入口处做一次快照：

```kotlin
class Config(items: List<String>) {
    private val items: List<String> = items.toList()

    fun contains(name: String) = name in items
}
```

`toList()` 会返回一个新列表，原始列表之后再怎么修改，都不会影响 `Config`。不过它有两个限制：

- 这是浅拷贝，列表里的元素本身仍然共享。元素若是可变对象，修改元素内部状态，两边都会看到。
- `Config` 内部保存的仍然是可变实现，如果有人拿到它并强转，依然可以修改这份副本。

如果只是希望把外部修改挡在运行时，而不是拷贝，可以使用不可修改视图：

```kotlin
import java.util.Collections

fun main() {
    val raw = mutableListOf("a")
    val view = Collections.unmodifiableList(raw)

    @Suppress("UNCHECKED_CAST")
    val asMutable = view as MutableList<String>
    asMutable.add("b") // UnsupportedOperationException

    raw.add("b")
    println(view) // [a, b]
}
```

`Collections.unmodifiableList` 不复制数据，底层列表变化会实时反映到视图上；通过视图写入则会在运行时抛异常。它挡住的是“经过视图的写入”，并不能阻止仍然持有 `raw` 的人继续修改；如果原集合后续会变，它就不是快照。

几种方式放在一起看：

| 写法 | 是否复制 | 外部后续修改是否可见 | 写入时 |
| --- | --- | --- | --- |
| `List<T>` 类型声明 | 否 | 可见 | Kotlin 编译期拦住，Java 和强转拦不住 |
| `toList()` | 是，浅拷贝 | 不可见 | 修改的是副本 |
| `Collections.unmodifiableList` | 否 | 可见 | 运行时抛 `UnsupportedOperationException` |
| `List.copyOf`（Java 10+） | 是 | 不可见 | 运行时拒绝写入 |

需要真正不可变的数据时，常见做法是在边界处复制，再用不可修改包装或使用不可变实现，并且不暴露原始引用。至于并发安全，只读接口也不能保证：如果仍有人在另一个线程修改底层 `MutableList`，读取方照样可能遇到数据不一致或 `ConcurrentModificationException`。

`List` 是一个很好用的 API 设计工具：它让调用者明确“这里只读”。但它不是安全边界，真正的边界要么靠复制，要么靠运行时不可写实现，三者概念最好不要混在一起。

## 相关文章

- [Kotlin 的 inline：lambda 里的 return 为什么能跳出去](https://daily.xplanc.org/zh/kotlin/Kotlin-的-inline：lambda-里的-return-为什么能跳出去.md)
- [第一次访问才计算：拆开 Kotlin 的 lazy 委托](https://daily.xplanc.org/zh/kotlin/第一次访问才计算：拆开-Kotlin-的-lazy-委托.md)
- [Kotlin Sequence：同一条链，遍历两次为何不同](https://daily.xplanc.org/zh/kotlin/Kotlin-Sequence：同一条链，遍历两次为何不同.md)
- [Kotlin 扩展函数：写在类外面的方法，运行时去哪了](https://daily.xplanc.org/zh/kotlin/Kotlin-扩展函数：写在类外面的方法，运行时去哪了.md)
- [Kotlin 协程：被 catch 吞掉的取消](https://daily.xplanc.org/zh/kotlin/Kotlin-协程：被-catch-吞掉的取消.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
