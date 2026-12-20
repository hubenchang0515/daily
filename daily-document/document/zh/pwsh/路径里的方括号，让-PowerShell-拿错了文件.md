> 原文链接：[路径里的方括号，让 PowerShell 拿错了文件 - 码日新 · 每日文章](https://daily.xplanc.org/zh/pwsh/路径里的方括号，让-PowerShell-拿错了文件.md)

---

# 路径里的方括号，让 PowerShell 拿错了文件

PowerShell 的 `-Path` 参数会按通配符规则解释，文件名里的 `[` 和 `]` 因此被当成字符集语法。于是 `'report[1].txt'` 可能匹配到 `report1.txt`，也可能一个都匹配不到；真正叫 `report[1].txt` 的那个文件反而被跳过。这并非某个 cmdlet 的 bug，而是 `-Path` 和 `-LiteralPath` 分工不同的结果。

## 先复现一遍

```powershell
$demo = Join-Path ([IO.Path]::GetTempPath()) 'pwsh-wildcard'
New-Item -ItemType Directory -Path $demo -Force | Out-Null
Set-Location $demo

foreach ($name in 'report[1].txt', 'report[2].txt', 'report1.txt') {
    New-Item -ItemType File -Path $demo -Name $name -Force | Out-Null
}

Get-ChildItem | Select-Object -ExpandProperty Name
```

目录里确实有三个文件：

```text
report[1].txt
report[2].txt
report1.txt
```

现在按名字取其中一个：

```powershell
Get-ChildItem -Path 'report[1].txt' | Select-Object -ExpandProperty Name
# report1.txt
```

想拿带方括号的文件，结果拿到的是另一个文件。换成 `-LiteralPath`：

```powershell
Get-ChildItem -LiteralPath 'report[1].txt' | Select-Object -ExpandProperty Name
# report[1].txt
```

`Test-Path` 的结果更直接。`report[2].txt` 没有对应的 `report2.txt`，所以按通配符解释时什么都匹配不到：

```powershell
Test-Path -Path 'report[2].txt'        # False
Test-Path -LiteralPath 'report[2].txt' # True
```

同一个路径，两个参数，两个答案。

## 谁在解释方括号

解释方括号的并不是文件系统，PowerShell 自己才是解释者。`-Path` 的类型是 `string[]`，在帮助里标记为支持通配符，cmdlet 在解析路径之前会先交给通配符引擎（`System.Management.Automation.WildcardPattern`）处理。它支持的语法不多，但足够踩坑：

| 模式 | 含义 | 例子 |
| --- | --- | --- |
| `*` | 任意长度、任意字符 | `*.log` |
| `?` | 恰好一个字符 | `log?.txt` |
| `[abc]` | 集合中任意一个字符 | `report[12].txt` |
| `[a-z]` | 字符范围 | `log[0-9].txt` |
| `` ` `` | 转义下一个字符 | `` `[ `` |

所以 `report[1].txt` 的实际含义是“`report` + 一个属于集合 `{1}` 的字符 + `.txt`”，也就是 `report1.txt`。而 `report[12].txt` 会同时匹配 `report1.txt` 和 `report2.txt`。

顺带一提，`-like`、`-notlike`、`-include`、`-exclude` 用的是同一套引擎。`Where-Object Name -like '*[1]*'` 的意思是“名字里含字符 1”，不是“名字里含方括号 1”。

## 真正的风险在删除

查询拿错文件只是麻烦，删除拿错文件就是事故。用 `-WhatIf` 看清楚目标：

```powershell
Remove-Item -Path 'report[1].txt' -WhatIf
```

```text
What if: Performing the operation "Remove File" on target "...\report1.txt".
```

目标写得很清楚：`report1.txt`。`report[1].txt` 一点事没有。

另一种形态更隐蔽：路径匹配不到任何东西时，`Remove-Item` 会抛 `ItemNotFoundException`；一旦脚本里习惯性写了 `-ErrorAction SilentlyContinue`，这条错误就被吞掉：

```powershell
Remove-Item -Path 'report[2].txt' -ErrorAction SilentlyContinue
Test-Path -LiteralPath 'report[2].txt'   # True，文件还在
```

日志上看是“删除成功”，实际什么都没删。这类“静默无操作”比报错难查得多，因为下一次运行会以为文件已经清理过了。

## `-Filter` 为什么不受影响

`-Filter` 走的是另一条路：它把过滤条件交给 provider（在文件系统上是底层的目录枚举 API），只认 `*` 和 `?`，方括号按普通字符处理。

```powershell
Get-ChildItem -Filter 'report[1].txt' | Select-Object -ExpandProperty Name
# report[1].txt
```

但这不能当成通用解法。`-Filter` 的语义由 provider 决定，注册表、证书等其他 provider 表现未必一致；它也只能过滤叶子名称，没法表达“某个目录下的某类文件”。跨平台脚本里依赖它，等于把行为押在实现细节上。

## 反过来：想用通配符却用了 `-LiteralPath`

`-LiteralPath` 不展开任何东西，`*` 就是星号本身：

```powershell
Remove-Item -LiteralPath '*.tmp'
# 报错：找不到路径 ...\*.tmp，因为该路径不存在
```

批量操作必须写 `-Path`。所以规则不是“一律用 `-LiteralPath`”，而是“按语义选”：用户给的是具体路径就用 `-LiteralPath`，你自己写的模式才用 `-Path`。

## 自己写函数时怎么防

如果函数接收一个路径参数，最省事的做法是先按字面解析，再交给后续逻辑：

```powershell
function Get-ReportContent {
    param(
        [Parameter(Mandatory)]
        [string] $Path
    )

    $full = (Resolve-Path -LiteralPath $Path -ErrorAction Stop).ProviderPath
    Get-Content -LiteralPath $full -Raw
}
```

`Resolve-Path -LiteralPath` 会把相对路径补全、验证存在性，但不会把 `[` 当语法。拿到 `ProviderPath` 之后再用 `-LiteralPath` 往下传，整条链路都不会二次解释。

需要区分“用户到底想传模式还是传路径”时，可以显式判断：

```powershell
if ([WildcardPattern]::ContainsWildcardCharacters($Path)) {
    Get-ChildItem -Path $Path
} else {
    Get-ChildItem -LiteralPath $Path
}
```

## 转义也能救，但别手写

真要用 `-Path` 传一个含方括号的字面路径，就得转义。可靠的做法是让引擎自己生成转义串：

```powershell
$escaped = [WildcardPattern]::Escape('report[1].txt')
$escaped                              # report`[1`].txt
Get-ChildItem -Path $escaped | Select-Object -ExpandProperty Name
# report[1].txt
```

手写也可以，注意用单引号：

```powershell
Get-ChildItem -Path 'report`[1`].txt'
```

单引号里的反引号不会被 PowerShell 解析器当作转义符处理掉，它会原样留在字符串里，正好由通配符引擎来解释。这个细节容易记反：双引号里写 `` "report`[1`].txt" ``，反引号会被解析器消耗掉，`[` 又变回语法。

## 三条可以立刻用的习惯

1. 路径来自变量、参数、配置文件或 `Join-Path` 的结果时，一律用 `-LiteralPath`。
2. 需要批量匹配时用 `-Path`，并且把模式写成常量，不要拼接用户输入。
3. 删除、移动、覆盖这类破坏性操作，先在测试目录用 `-WhatIf` 跑一遍，确认打印出来的目标文件是你要的那个。

方括号不是特殊字符，`[` 在 Windows 和 Linux 的文件名里都合法。它之所以变成语法，是因为你把它交给了会解释语法的那个参数。搞清楚谁在解释，问题就只剩下选对参数名这一件事。

## 相关文章

- [PowerShell 没有“返回数组”这回事](https://daily.xplanc.org/zh/pwsh/PowerShell-没有“返回数组”这回事.md)
- [PowerShell 错误处理：try/catch 为什么抓不住你的错误](https://daily.xplanc.org/zh/pwsh/catch-为什么抓不住你的错误.md)
- [函数里改了变量，外面为什么没变](https://daily.xplanc.org/zh/pwsh/函数里改了变量，外面为什么没变.md)
- [别把 PowerShell 的三种遍历写法当成同义词](https://daily.xplanc.org/zh/pwsh/别把-PowerShell-的三种遍历写法当成同义词.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
