> 原文链接：[PowerShell 写出的文件，为什么一换程序就乱码 - 码日新 · 每日文章](https://daily.xplanc.org/zh/pwsh/PowerShell-写出的文件，为什么一换程序就乱码.md)

---

# PowerShell 写出的文件，为什么一换程序就乱码

同一个脚本，在 Windows PowerShell 5.1 里运行正常，换到 PowerShell 7 或者 Linux 上打开生成的文件，中文就变成乱码，甚至每个字符之间还夹着看不见的空字节。问题通常不在内容，而在编码：PowerShell 的默认编码会随版本变化。

## 两套默认值

先记住这张表，后面大部分问题都能解释：

| 场景 | Windows PowerShell 5.1 | PowerShell 7.x |
| --- | --- | --- |
| `Out-File`、`>`、`>>` | UTF-16 LE（带 BOM） | UTF-8 无 BOM |
| `Set-Content`、`Add-Content` | ANSI（系统当前代码页） | UTF-8 无 BOM |
| `Export-Csv` | ASCII | UTF-8 无 BOM |
| `Get-Content` 读取 | 有 BOM 按 BOM，否则 ANSI | 有 BOM 按 BOM，否则 UTF-8 |
| `-Encoding UTF8` | UTF-8 **带** BOM | UTF-8 **无** BOM |

注意最后一行：两个版本写的都是“UTF8”，但一个带 BOM，一个不带。

## 三个常见现象

### 重定向写出的是 UTF-16

在 5.1 里执行：

```powershell
"你好" > report.txt
```

`report.txt` 开头是 `FF FE`，也就是 UTF-16 LE 的字节序标记。英文字母后面会跟一个 `00`，所以用某些 Linux 工具查看时，会看到 `H\0e\0l\0l\0o\0` 这样的内容。

用肉眼检查一下：

```powershell
Format-Hex -Path .\report.txt | Select-Object -First 1
```

想要文本文件，不要依赖默认的 `>`，显式调用 `Out-File` 并指定编码，或者直接使用下面介绍的 .NET 方法。

### Set-Content 写出的是 ANSI

```powershell
Set-Content -Path .\note.txt -Value "中文"
```

在 Windows PowerShell 5.1 中，`Set-Content` 默认按系统 ANSI 代码页写入。中文 Windows 上通常是 GBK，英文 Windows 上可能是 Windows-1252，后者会把中文直接变成问号或乱码。更麻烦的是，当 ANSI 文件没有 BOM 时，UTF-8 读取工具无法识别它的实际编码，只能把它当成乱码。

### Get-Content 读错了 UTF-8 文件

Git 仓库里的源码、VS Code 新建的 JSON，绝大多数是 UTF-8 无 BOM。5.1 的 `Get-Content` 看不到 BOM，就会按 ANSI 解码：

```powershell
# 文件实际是 UTF-8 无 BOM，5.1 里可能读出乱码
Get-Content .\config.json
```

显式指定编码即可：

```powershell
Get-Content -LiteralPath .\config.json -Raw -Encoding UTF8
```

`-Raw` 会把整个文件读成一个字符串，避免 JSON 或 Markdown 被拆成多行数组。

## BOM 不是越多越好

BOM 是文件开头的几个隐藏字节。它能帮旧工具判断编码，但也会让另一些工具出错：

- 在 Linux 上，如果 shell 脚本开头带 BOM，`#!/bin/bash` 前面会被加上这些字节，内核可能报“找不到解释器”。
- Python 的 `json.load()` 默认按 UTF-8 读取文件时，遇到 BOM 会报 `Unexpected UTF-8 BOM`。
- 很多跨平台配置文件、模板和代码文件都约定使用 UTF-8 无 BOM。

所以建议统一为：**需要跨平台交换的文本，写 UTF-8 无 BOM。**

## 如何稳定写出 UTF-8 无 BOM

PowerShell 7 里最直接：

```powershell
$lines = '第一行', '第二行'
Set-Content -Path .\out.txt -Value $lines -Encoding utf8NoBOM
```

在 5.1 里，`utf8NoBOM` 这个编码名还不存在。比较稳妥的写法是直接使用 .NET：

```powershell
$path = Join-Path $PWD.ProviderPath 'out.txt'
$lines = '第一行', '第二行'
$utf8NoBom = [System.Text.UTF8Encoding]::new($false)

[System.IO.File]::WriteAllLines($path, $lines, $utf8NoBom)
```

这里有两个细节：

1. 先拼出绝对路径。.NET 的当前目录不一定等于 PowerShell 的当前位置，直接传相对路径可能写到别处。
2. `UTF8Encoding($false)` 中的 `false` 表示不写 BOM；传 `$true` 才会写。

生成 JSON 也可以用同一套方法：

```powershell
$user = [pscustomobject]@{ Name = '张三'; Age = 30 }
$json = $user | ConvertTo-Json
$out = Join-Path $PWD.ProviderPath 'user.json'

[System.IO.File]::WriteAllText(
    $out,
    $json,
    [System.Text.UTF8Encoding]::new($false)
)
```

这个写法在 5.1 和 7 中都能运行。

## 管道交给原生命令时的编码

文件本身没问题，但如果输出是在一个原生程序之后通过管道传递的，就没有 UTF-8 编码问题了；真正的问题来自 PowerShell 和程序之间的字节流。例如把字符串管道给 `git`、`ssh` 或 Python：

```powershell
"中文" | git hash-object --stdin
```

`$OutputEncoding` 决定 PowerShell 发给原生命令的数据用什么编码。5.1 默认是 ASCII，中文会在发送前就被替换。可以显式改成无 BOM 的 UTF-8：

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
```

控制台显示原生程序的输出时，则看 `[Console]::OutputEncoding`：

```powershell
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
```

这两项只影响交互和管道，不会改变 `Set-Content` 写文件的默认值。

## 检查清单

- 读取时显式写出 `-Encoding UTF8`；读取整个文件时加 `-Raw`。
- PowerShell 7 写文件用 `-Encoding utf8NoBOM`；5.1 用 `UTF8Encoding($false)`。
- 不要把 `>` 重定向当作跨平台文本输出，它的默认编码随版本变化。
- 仓库里的脚本、JSON、YAML 等文件保持 UTF-8 无 BOM。
- 不确定文件编码时，用 `Format-Hex` 查看开头字节：`EF BB BF` 是 UTF-8 BOM，`FF FE` 是 UTF-16 LE。

## 相关文章

- [别把 PowerShell 的三种遍历写法当成同义词](https://daily.xplanc.org/zh/pwsh/别把-PowerShell-的三种遍历写法当成同义词.md)
- [管道里的 break，为什么整个脚本都停了](https://daily.xplanc.org/zh/pwsh/管道里的-break，为什么整个脚本都停了.md)
- [别用字符串思维写 PowerShell 管道](https://daily.xplanc.org/zh/pwsh/别用字符串思维写-PowerShell-管道.md)
- [函数里改了变量，外面为什么没变](https://daily.xplanc.org/zh/pwsh/函数里改了变量，外面为什么没变.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
