> 原文链接：[PowerShell 的 -eq，为什么有时返回的不是布尔值 - 码日新 · 每日文章](https://daily.xplanc.org/zh/pwsh/PowerShell-的--eq，为什么有时返回的不是布尔值.md)

---

# PowerShell 的 -eq，为什么有时返回的不是布尔值

先看一段很容易写出来的代码：

```powershell
$ports = 0, 80, 443

if ($ports -eq 0) {
    'found'
} else {
    'not found'
}
```

输出是 `not found`。可 0 明明就在列表里。把 `-eq` 换成 `-contains`，结果立刻变成 `found`。

问题不在运算符写错，而在于 `-eq` 左边放的是数组时，它干的根本不是“判断相等”这件事。

## 规则只有一条：看左边

PowerShell 的比较运算符（`-eq`、`-ne`、`-gt`、`-lt`、`-like`、`-match`）有一个统一行为：

- 左边是**标量**，返回布尔值；
- 左边是**集合**，返回集合里满足条件的元素。

也就是说，`集合 -eq 值` 是一个过滤器，等价于 `集合 | Where-Object { $_ -eq 值 }`，只是写法更短、速度更快。

| 表达式 | 结果 | 结果类型 |
| --- | --- | --- |
| `@(1,2,3) -eq 2` | `2` | 标量 |
| `@(1,2,3) -eq 9` | 无输出 | `$null` |
| `@(1,2,3) -ne 2` | `1`、`3` | 数组 |
| `@(1,2,3) -gt 1` | `2`、`3` | 数组 |
| `@(1,2,3) -contains 2` | `True` | 布尔 |
| `2 -in @(1,2,3)` | `True` | 布尔 |

注意第二列：结果形状会随命中数量变化。命中 0 个是 `$null`，命中 1 个是标量，命中多个才是数组。后面所有的坑，几乎都来自这个“形状不固定”。

## 三个由结果形状引发的坑

### 坑一：命中的值本身是“假值”

```powershell
$codes = 0, 1, 2

if ($codes -eq 0) { 'hit' } else { 'miss' }   # miss
```

`$codes -eq 0` 的结果是标量 `0`，转成布尔就是 `False`。于是“匹配成功”被当成了“没有匹配”。

更迷惑的是，命中数量一变，结果就翻过来：

```powershell
[bool]@(0)        # False：单元素集合看元素本身
[bool]@(0,0,1)    # True：多元素集合只要非空就为真
```

同一句 `if ($codes -eq 0)`，在列表里有两个 0 的时候反而成立。

### 坑二：拿 `.Count` 统计时忘了包一层

```powershell
$r = @(1,2,3) -eq 9
$r.Count          # 0（PowerShell 3.0+ 给 $null 补了 Count）
$r -is [array]    # False
```

虽然 `$null.Count` 现在返回 0，但依赖这种隐式行为很脆弱。推荐一律用 `@()` 强制成数组：

```powershell
@(@(1,2,3) -eq 9).Count    # 0
@(@(1,2,3) -eq 2).Count    # 1
```

### 坑三：`-eq $null` 变成了过滤

```powershell
$data = 1, $null, 2

$null -eq $data    # False
$data -eq $null    # 无输出（过滤出了那个 $null）
```

`if ($data -eq $null)` 永远不会按你期望的方式工作：左边是数组，于是变成“挑出等于 null 的元素”，结果是一个 `$null` 元素，布尔值还是 `False`。脚本分析器那条 `PossibleIncorrectComparisonWithNull` 规则说的就是这件事。

规矩很简单：**`$null` 永远放左边。**

```powershell
if ($null -eq $data) { 'empty' }
```

另外，空数组和 `$null` 是两回事，判断“有没有结果”时先想清楚要区分哪一种：

```powershell
@().Count -eq 0          # True
$null -eq @()            # False
@($null).Count           # 1
```

## 类型由左边决定

`-eq` 在比较前会把右边转换成左边的类型，所以同两个值，换个顺序结论就变了：

```powershell
'01' -eq 1     # False：1 被转成 '1'，'01' ≠ '1'
1 -eq '01'     # True：'01' 被转成 1
```

字符串比较默认不区分大小写，需要严格匹配时用 `-c` 前缀：

```powershell
'ABC' -eq 'abc'    # True
'ABC' -ceq 'abc'   # False
'ABC' -ieq 'abc'   # True，显式声明不区分大小写
```

`-like` 和 `-match` 也是同样的规则：左边是集合就过滤，默认不区分大小写，`-clike`、`-cmatch` 才是区分大小写的版本。区别在于 `-like` 用通配符，`-match` 用正则：

```powershell
'v1.10' -like 'v1.*'    # True，* 是通配符
'v1.10' -match 'v1.'    # True，但 . 是“任意字符”
'v1x10' -match 'v1\.'   # False，转义后才是字面量点
```

## 数组出现在右边

右边是集合时不会过滤，只会被强行转成左边的类型：

```powershell
'a' -eq @('a')        # True：单元素数组转成 'a'
'a' -eq @('a','b')    # False：多元素数组转成 'a b'
```

所以判断包含关系不要靠 `-eq`，永远用 `-contains`（集合在左）或 `-in`（值在左）：

```powershell
$services = 'Spooler', 'W32Time', 'WinRM'

$services -contains 'W32Time'   # True
'W32Time' -in $services         # True
$services -notcontains 'Xbl'    # True
```

## 什么时候用哪个

| 目的 | 写法 |
| --- | --- |
| 判断是否包含某个值 | `$集合 -contains $值` / `$值 -in $集合` |
| 判断两个标量是否相等 | `$a -eq $b` |
| 挑出满足条件的元素 | `$集合 -eq $值`（结果可能是 `$null`、标量或数组） |
| 排除某些元素 | `$集合 -ne $值` |
| 判断是否为 null | `$null -eq $x` |
| 统计命中数量 | `@($集合 -eq $值).Count` |

一个常见的性能差别：`$big -eq 42` 是运算符内部循环，比 `$big | Where-Object { $_ -eq 42 }` 快不少，因为省掉了管道和脚本块调用。但 `-contains` 本身仍是线性扫描，数据量到几万条以上就该换哈希集合：

```powershell
$set = [System.Collections.Generic.HashSet[string]]::new(
    [string[]]$services,
    [System.StringComparer]::OrdinalIgnoreCase
)

$set.Contains('spooler')   # True，显式忽略大小写
```

默认的 `HashSet[string]` 区分大小写，不传比较器时 `'spooler'` 会返回 `False`。

## 小结

- 比较运算符左边是集合时，返回的是元素，不是布尔值。
- 结果可能是 `$null`、标量或数组，别假设它一定是数组。
- 命中的值是 `0`、`''`、`$null` 时，`if ($集合 -eq $值)` 会误判。
- `$null` 放左边，`@()` 包住统计，包含判断用 `-contains` / `-in`。
- 记住“左边决定类型”，就不会再被 `'01' -eq 1` 这种结果绕进去。

## 相关文章

- [ConvertTo-Json 默认只转两层，剩下的去哪了](https://daily.xplanc.org/zh/pwsh/ConvertTo-Json-默认只转两层，剩下的去哪了.md)
- [PowerShell 没有“返回数组”这回事](https://daily.xplanc.org/zh/pwsh/PowerShell-没有“返回数组”这回事.md)
- [别用字符串思维写 PowerShell 管道](https://daily.xplanc.org/zh/pwsh/别用字符串思维写-PowerShell-管道.md)
- [管道里的 break，为什么整个脚本都停了](https://daily.xplanc.org/zh/pwsh/管道里的-break，为什么整个脚本都停了.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
