> 原文链接：[别用 String 拼路径：Rust 的 Path 与 OsStr - 码日新 · 每日文章](https://daily.xplanc.org/zh/rust/别用-String-拼路径：Rust-的-Path-与-OsStr.md)

---

# 别用 String 拼路径：Rust 的 Path 与 OsStr

在 Rust 里把文件路径当成普通字符串处理，短时间内看不出问题；一旦遇到绝对路径、扩展名或非 UTF-8 文件名，问题就会暴露出来。`Path` / `PathBuf` 负责表达路径语义，`OsStr` / `OsString` 负责表示操作系统原生字符串，它们都不是 UTF-8 文本的别名。分清这四者的边界，可以少写很多手工拼接和转换。

## 字符串拼接会在哪里出错

最直观的问题是路径分隔符。更隐蔽的是，不同平台、不同输入下，`join` 的规则并不等同于“在前面加一个斜杠”：

```rust
use std::path::Path;

fn main() {
    let base = Path::new("/srv/app");

    println!("{}", base.join("config.toml").display());
    // /srv/app/config.toml

    println!("{}", base.join("/etc/passwd").display());
    // /etc/passwd
}
```

第二行并没有得到 `/srv/app/etc/passwd`。`Path::join` 遇到绝对路径时会直接替换掉原路径，这是路径拼接的常见语义。字符串拼接不会给出这个结果，到了打开文件时，才可能发现读错了位置。

此外，`join` 只做词法层面的拼接，不会访问文件系统，也不会替你消掉 `..`：

```rust
use std::path::Path;

fn main() {
    let p = Path::new("data/../report.tar.gz");

    println!("{:?}", p.file_name()); // Some("report.tar.gz")
    println!("{:?}", p.extension()); // Some("gz")
    println!("{:?}", p.file_stem()); // Some("report.tar")

    let hidden = Path::new(".gitignore");
    println!("{:?}", hidden.extension()); // None
    println!("{:?}", hidden.file_stem()); // Some(".gitignore")
}
```

如果用字符串的 `rsplit('.')` 来找扩展名，很容易把 `.gitignore` 当成有一个空扩展名，也会把目录名中的点算进去。`Path` 的 `extension()`、`file_stem()`、`file_name()` 按路径组件处理，更适合做这类判断。

## Path 和 OsStr 分别管什么

可以简单对应一下：

| 类型 | 类似谁 | 作用 |
| --- | --- | --- |
| `str` / `String` | — | UTF-8 文本 |
| `OsStr` / `OsString` | `str` / `String` | 操作系统原生字符串，不保证是 UTF-8 |
| `Path` / `PathBuf` | `OsStr` / `OsString` | 带路径语义的借用和拥有版本 |

`Path` 没有实现 `Display`，因为它底层不保证是合法 UTF-8，不能随便当作文本打印。需要展示给用户或写入日志时，可以用 `display()`：

```rust
use std::path::Path;

fn main() {
    let p = Path::new("/tmp/报告.txt");
    println!("{}", p.display());
}
```

`display()` 是“尽量显示”，内部会替换掉非法 UTF-8 字节。真正要拿 `&str` 时，应该用 `to_str()`，它返回 `Option<&str>`，转换失败会老老实实返回 `None`：

```rust
use std::path::Path;

fn main() {
    let p = Path::new("/tmp/报告.txt");

    match p.to_str() {
        Some(s) => println!("路径文本: {s}"),
        None => println!("路径不是合法 UTF-8"),
    }
}
```

`to_string_lossy()` 会返回 `Cow<str>`，同样会把非法字节替换成 `U+FFFD`。它适合展示，不适合拿去做后续的文件操作。文件操作应该始终把原始 `Path` 传下去，不要先转成有损字符串再转回来。

接收路径参数的函数，通常写成泛型更舒服：

```rust
use std::fs;
use std::path::Path;

fn read_config<P: AsRef<Path>>(path: P) -> std::io::Result<String> {
    fs::read_to_string(path)
}

fn main() {
    let _ = read_config("/etc/app/config.toml");
    let _ = read_config(std::path::PathBuf::from("/etc/app/config.toml"));
}
```

这样调用方传 `&str`、`String`、`&Path`、`PathBuf` 都能工作，不需要在每个调用点手动转换。

## 非 UTF-8 文件名是真实存在的

在 Unix 上，文件名本质上是字节序列，除了 `/` 和 `NUL`，其他字节都可能出现。也就是说，一个文件完全可能没有合法的 UTF-8 名字。下面这段代码在 Linux 或 macOS 上可以运行：

```rust
use std::ffi::OsString;
use std::fs;
use std::os::unix::ffi::OsStringExt;
use std::path::PathBuf;

fn main() -> std::io::Result<()> {
    let name = OsString::from_vec(vec![b'n', b'a', b'm', b'e', 0xff]);
    let path = PathBuf::from("tmp").join(&name);

    fs::create_dir_all("tmp")?;
    fs::write(&path, b"hello")?;

    println!("exists = {}", path.exists());
    println!("to_str = {:?}", path.to_str());
    println!("lossy = {}", path.to_string_lossy());

    for entry in fs::read_dir("tmp")? {
        let entry = entry?;
        let p = entry.path();
        println!(
            "{:?} -> {:?}",
            p.file_name(),
            p.file_name().and_then(|n| n.to_str())
        );
    }

    fs::remove_file(&path)?;
    fs::remove_dir("tmp")?;
    Ok(())
}
```

这里 `path.exists()` 为 `true`，`fs::write` 和 `fs::remove_file` 也都能正常工作，但 `to_str()` 返回 `None`，`to_string_lossy()` 会显示一个替换字符。如果一开始就把路径存成 `String`，这个文件可能在读目录时就已经被过滤掉或替换掉了。

同样的道理适用于命令行参数。`std::env::args()` 在遇到非 UTF-8 参数时会 panic，需要处理任意路径或文件名时，用 `std::env::args_os()`。Windows 上路径以 UTF-16 变体处理，可以通过 `encode_wide` 等方法在原生表示之间转换，思路是一样的：`OsStr` 是原生表示，`String` 是 UTF-8 表示，两者之间没有免费且无损的转换。

## 用户输入拼路径时要小心

`Path::join` 不会阻止路径穿越。用户传入 `../etc/passwd`，得到的仍然是拼接后的路径；传入绝对路径，还会直接替换掉基目录。处理不可信输入时，可以在拼接前检查路径组件：

```rust
use std::path::{Component, Path, PathBuf};

fn safe_join(base: &Path, user: &str) -> Option<PathBuf> {
    if user.is_empty() {
        return None;
    }

    let rel = Path::new(user);
    if rel.is_absolute() {
        return None;
    }

    if rel.components().all(|c| matches!(c, Component::Normal(_))) {
        Some(base.join(rel))
    } else {
        None
    }
}

fn main() {
    let base = Path::new("/srv/files");

    assert_eq!(
        safe_join(base, "docs/readme.md"),
        Some(PathBuf::from("/srv/files/docs/readme.md"))
    );
    assert!(safe_join(base, "../etc/passwd").is_none());
    assert!(safe_join(base, "/etc/passwd").is_none());
}
```

这个检查只允许普通组件，`..`、`.`、根目录和以绝对路径开头的路径都会被拒绝。它只是词法检查；如果基目录下存在指向外部的符号链接，还需要在实际访问前用 `canonicalize()` 解析真实路径，并确认结果仍然位于基目录之内。注意 `canonicalize()` 要求路径已经存在，而且检查和使用之间仍可能存在竞态，对安全敏感的场景要结合具体业务再收紧。

## 一张转换清单

| 需求 | 推荐做法 |
| --- | --- |
| 接收路径参数 | `P: AsRef<Path>` |
| 保存或返回路径 | `PathBuf` |
| 打印日志、展示给用户 | `path.display()` |
| 必须拿到 `&str` | `path.to_str()`，处理 `None` |
| 只做展示的宽松转换 | `to_string_lossy()` |
| 读取命令行参数 | `std::env::args_os()` |
| 拼接相对路径 | `Path::join`，并校验组件 |

把路径留在 `Path` / `PathBuf` 里，只在展示或确实需要文本时转换，代码会少很多“看起来能用”的字符串操作，也能自然处理那些名字里带斜杠、点号或非 UTF-8 字节的文件。

## 相关文章

- [Rust 的整数溢出：debug 会崩，release 为什么不会](https://daily.xplanc.org/zh/rust/Rust-的整数溢出：debug-会崩，release-为什么不会.md)
- [Rust 智能指针实战：Rc、RefCell 与循环引用](https://daily.xplanc.org/zh/rust/Rust-智能指针实战：Rc、RefCell-与循环引用.md)
- [Rust 的字符串长度，为什么不是字符数](https://daily.xplanc.org/zh/rust/Rust-的字符串长度，为什么不是字符数.md)
- [写给线程的闭包，为什么带不走一个借用](https://daily.xplanc.org/zh/rust/写给线程的闭包，为什么带不走一个借用.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
