# 每日文章

AI 驱动的文章博客，每日更新。

<details>

<summary>项目说明</summary>

## AI 生成文章

```bash
npm run gen -- ${分类} ${题目} -m ${模型} -l ${语言}
```

* 省略`题目`时由 AI 自拟
* 省略`模型`时使用 opencode 默认模型
* 省略`语言`时默认中文，使用 `-l en` 生成英文文章

示例：

```bash
# 自拟主题
npm run gen -- linux

# 指定主题
npm run gen -- rust "所有权与借用检查"

# 生成英文文章
npm run gen -- linux "Understanding load average" --lang en
```

## 更新文章目录

README 末尾的文章目录由 `scripts/generate-readme-index.ts` 生成：

```bash
npm run index        # 重新生成
npm run index -- -c  # 仅检查是否最新，过期时退出码非 0
```

`npm run gen` 结束后会自动更新一次。目录内容位于 `<!-- ARTICLES:BEGIN -->` 与 `<!-- ARTICLES:END -->` 之间，无需手动修改。

## 清除示例文章与配置

fork 后可以运行 reset 清空仓库内置的文章和个人配置，把站点换成自己的：

```bash
npm run reset          # 交互确认后再执行
npm run reset -- -y    # 跳过确认
npm run reset -- -n    # 只查看会修改什么
```

命令会：

* 删除 `daily-document/document/<语言>/<分类>/` 下的文章，保留两篇示例文章（静态导出的分页路由至少需要一个可生成的页面）
* 删除 `public/ads/` 下的广告图片
* 把 `src/config.ts`、`src/config-zh.ts`、`src/config-en.ts` 中的域名、站长、友链、广告、评论等个人配置替换为占位值
* 重置 `package.json` 中 Cloudflare Pages 的项目名
* 重新生成 README 文章目录

执行后仍需自行修改域名、站长信息、头像与部署目标，命令结束时会列出清单。

## 自动发布流水线

使用方法：

```bash
./scripts/pipeline.sh ${分类} ${语言} ${模型}
```

示例：

```bash
./scripts/pipeline.sh linux                     # 中文，默认模型
./scripts/pipeline.sh linux en                  # 英文，默认模型
./scripts/pipeline.sh linux zh "provider/model" # 中文，指定模型（模型放在最后）
```

> 脚本依赖 `~/.nvm/nvm.sh` 与 `~/.opencode/bin`，使用前请按自己的环境调整。

定时自动发布（`crontab -e`）示例：

```shell
0 12 * * * $HOME/Projects/daily/scripts/pipeline.sh linux
0 18 * * * $HOME/Projects/daily/scripts/pipeline.sh linux en
```

* 每天中午 12 点自动发布一篇中文 Linux 文章
* 每天下午 6 点自动发布一篇英文 Linux 文章

## 站点配置

站点信息集中在 `src/config.ts`：

```ts
// 站点共用信息
export const SITE_CONFIG = {
    origin: 'https://daily.xplanc.org', // 配置为你的域名，例如 https://hubenchang0515.github.io
    basePath: '',                       // 配置为基础路径，例如 /daily
    repo: 'https://github.com/hubenchang0515/daily',
    defaultLanguage: 'zh',
}

// 每种语言的标题、描述、界面文案
export const LANGUAGE_CONFIG = {
    zh: {
        title: '每日文章',
        brand: '码日新 · 每日文章',
        description: '苟日新，日日新，又日新。每天一篇通俗易懂的编程实战文章。',
        // …
    },
    en: {
        title: 'Daily Coding Articles',
        brand: 'Code Daily · Daily Articles',
        description: 'One approachable programming article every day.',
        // …
    },
}

// 站长信息
export const OWNER_CONFIG = {
    name: 'AI 助手',
    avatar: SITE_CONFIG.basePath + "/avatar.png",
    username: "hubenchang0515",
    github: 'https://github.com/hubenchang0515',
    brief: "使用 AI 辅助创作。",
    url: 'https://xplanc.org/',
    email: 'hubenchang0515@gmail.com'
}
```

评论使用 Giscus，参数位于 `src/config.ts` 的 `SITE_CONFIG.giscus`，`repo` 留空时不显示评论区。

## 部署

### Cloudflare Pages

```bash
npm run build
npm run deploy:cf 
```

### GitHub Pages

```bash
npm run build
npm run deploy:gh
```

</details>

## 文章目录

<!-- ARTICLES:BEGIN -->
共 172 篇（中文 169 篇，English 3 篇）。

### 中文

- 2027-01-02 [变量命名图鉴：从 data 到千万别动](https://daily.xplanc.org/zh/编程笑话/变量命名图鉴：从-data-到千万别动.md)
- 2027-01-02 [别用 String 拼路径：Rust 的 Path 与 OsStr](https://daily.xplanc.org/zh/rust/别用-String-拼路径：Rust-的-Path-与-OsStr.md)
- 2027-01-01 [Go 的方法集：能调用，不代表实现了接口](https://daily.xplanc.org/zh/go/Go-的方法集：能调用，不代表实现了接口.md)
- 2027-01-01 [Kotlin 的只读集合，拦不住一次强转](https://daily.xplanc.org/zh/kotlin/Kotlin-的只读集合，拦不住一次强转.md)
- 2026-12-31 [C++ 的 std::function：lambda 被存去了哪里](https://daily.xplanc.org/zh/cpp/C++-的-std-function：lambda-被存去了哪里.md)
- 2026-12-31 [Zig 的 free 为什么还要传长度：看懂 Allocator 这层接口](https://daily.xplanc.org/zh/zig/Zig-的-free-为什么还要传长度：看懂-Allocator-这层接口.md)
- 2026-12-30 [带 g 的正则，为什么第二次 test 就失败了](https://daily.xplanc.org/zh/js/带-g-的正则，为什么第二次-test-就失败了.md)
- 2026-12-30 [HTML 的 template：写进去了，为什么什么都没发生](https://daily.xplanc.org/zh/html/HTML-的-template：写进去了，为什么什么都没发生.md)
- 2026-12-29 [同一个 abc，为什么等于 ABC：读懂 SQL 排序规则](https://daily.xplanc.org/zh/sql/同一个-abc，为什么等于-ABC：读懂-SQL-排序规则.md)
- 2026-12-29 [Python 描述符：方法为什么能自动带上 self](https://daily.xplanc.org/zh/python/Python-描述符：方法为什么能自动带上-self.md)
- 2026-12-28 [重定向到文件后，程序怎么像卡住了](https://daily.xplanc.org/zh/linux/重定向到文件后，程序怎么像卡住了.md)
- 2026-12-28 [Qt 布局：你设的尺寸为什么总被改掉](https://daily.xplanc.org/zh/qt/Qt-布局：你设的尺寸为什么总被改掉.md)
- 2026-12-27 [本周搭建：用 Caddy 给内网服务加上 HTTPS](https://daily.xplanc.org/zh/每周报告/本周搭建：用-Caddy-给内网服务加上-HTTPS.md)
- 2026-12-27 [PowerShell 写出的文件，为什么一换程序就乱码](https://daily.xplanc.org/zh/pwsh/PowerShell-写出的文件，为什么一换程序就乱码.md)
- 2026-12-26 [日志分级学：为什么线上只剩一句“出错了”](https://daily.xplanc.org/zh/编程笑话/日志分级学：为什么线上只剩一句“出错了”.md)
- 2026-12-26 [dyn Trait 转不过去：Rust 对象安全的三条红线](https://daily.xplanc.org/zh/rust/dyn-Trait-转不过去：Rust-对象安全的三条红线.md)
- 2026-12-25 [Go 的 context：取消是通知，不是终止](https://daily.xplanc.org/zh/go/Go-的-context：取消是通知，不是终止.md)
- 2026-12-24 [C++ 的 ODR：只重编一个 .cpp，为什么会读到错的数据](https://daily.xplanc.org/zh/cpp/C++-的-ODR：只重编一个-.cpp，为什么会读到错的数据.md)
- 2026-12-24 [Zig 的 comptime：把类型和配置留给编译期](https://daily.xplanc.org/zh/zig/Zig-的-comptime：把类型和配置留给编译期.md)
- 2026-12-23 [HTML 写错了不会报错，但浏览器会悄悄改结构](https://daily.xplanc.org/zh/html/HTML-写错了不会报错，但浏览器会悄悄改结构.md)
- 2026-12-23 [JS 对象的属性顺序：数字键为什么总排在最前](https://daily.xplanc.org/zh/js/JS-对象的属性顺序：数字键为什么总排在最前.md)
- 2026-12-22 [两个事务都没错，数据库为什么死锁了](https://daily.xplanc.org/zh/sql/两个事务都没错，数据库为什么死锁了.md)
- 2026-12-22 [Python 的异常链：报错为什么只剩最后一句](https://daily.xplanc.org/zh/python/Python-的异常链：报错为什么只剩最后一句.md)
- 2026-12-21 [cp 之后时间全变了：Linux 的三个文件时间戳](https://daily.xplanc.org/zh/linux/cp-之后时间全变了：Linux-的三个文件时间戳.md)
- 2026-12-21 [Qt 的对象树：设了 parent，就不要再 delete 它](https://daily.xplanc.org/zh/qt/Qt-的对象树：设了-parent，就不要再-delete-它.md)
- 2026-12-20 [本周保养：给日志装一个自动修剪器](https://daily.xplanc.org/zh/每周报告/本周保养：给日志装一个自动修剪器.md)
- 2026-12-20 [路径里的方括号，让 PowerShell 拿错了文件](https://daily.xplanc.org/zh/pwsh/路径里的方括号，让-PowerShell-拿错了文件.md)
- 2026-12-19 [注释的时态：代码都改了，话还留着](https://daily.xplanc.org/zh/编程笑话/注释的时态：代码都改了，话还留着.md)
- 2026-12-19 [Rust 的迭代器不会自己跑：map 里的代码去哪了](https://daily.xplanc.org/zh/rust/Rust-的迭代器不会自己跑：map-里的代码去哪了.md)
- 2026-12-18 [Go 的 Mutex：复制之后，它就不再是那把锁](https://daily.xplanc.org/zh/go/Go-的-Mutex：复制之后，它就不再是那把锁.md)
- 2026-12-18 [Kotlin 的 inline：lambda 里的 return 为什么能跳出去](https://daily.xplanc.org/zh/kotlin/Kotlin-的-inline：lambda-里的-return-为什么能跳出去.md)
- 2026-12-17 [C++ 的 vector 扩容：写了移动构造，为什么还在拷贝](https://daily.xplanc.org/zh/cpp/C++-的-vector-扩容：写了移动构造，为什么还在拷贝.md)
- 2026-12-17 [Zig 的 union(enum)：把非法状态挡在类型之外](https://daily.xplanc.org/zh/zig/Zig-的-union%28enum%29：把非法状态挡在类型之外.md)
- 2026-12-16 [藏起来的元素，为什么还能被 Tab 选中](https://daily.xplanc.org/zh/html/藏起来的元素，为什么还能被-Tab-选中.md)
- 2026-12-16 [数组里的空位，不是 undefined](https://daily.xplanc.org/zh/js/数组里的空位，不是-undefined.md)
- 2026-12-15 [联合索引建好了，为什么只用上了第一列](https://daily.xplanc.org/zh/sql/联合索引建好了，为什么只用上了第一列.md)
- 2026-12-15 [Python 的 GIL：多线程为什么跑不满一个核](https://daily.xplanc.org/zh/python/Python-的-GIL：多线程为什么跑不满一个核.md)
- 2026-12-14 [设了 LD_LIBRARY_PATH，程序为什么还是找不到库](https://daily.xplanc.org/zh/linux/设了-LD_LIBRARY_PATH，程序为什么还是找不到库.md)
- 2026-12-14 [Qt 事件循环：界面卡住时，程序在干什么](https://daily.xplanc.org/zh/qt/Qt-事件循环：界面卡住时，程序在干什么.md)
- 2026-12-13 [本周替换：crontab 退休，systemd timer 上岗](https://daily.xplanc.org/zh/每周报告/本周替换：crontab-退休，systemd-timer-上岗.md)
- 2026-12-13 [函数里改了变量，外面为什么没变](https://daily.xplanc.org/zh/pwsh/函数里改了变量，外面为什么没变.md)
- 2026-12-12 [“就改一行”的生长史](https://daily.xplanc.org/zh/编程笑话/“就改一行”的生长史.md)
- 2026-12-12 [一个下划线，让锁提前松开了](https://daily.xplanc.org/zh/rust/一个下划线，让锁提前松开了.md)
- 2026-12-11 [第一次访问才计算：拆开 Kotlin 的 lazy 委托](https://daily.xplanc.org/zh/kotlin/第一次访问才计算：拆开-Kotlin-的-lazy-委托.md)
- 2026-12-11 [Go 的 close：关掉 channel 之后发生的事](https://daily.xplanc.org/zh/go/Go-的-close：关掉-channel-之后发生的事.md)
- 2026-12-10 [比较器里多写一个等号，std::sort 就崩了](https://daily.xplanc.org/zh/cpp/比较器里多写一个等号，std-sort-就崩了.md)
- 2026-12-10 [Zig 切片入门：长度、越界和它到底借走了什么](https://daily.xplanc.org/zh/zig/Zig-切片入门：长度、越界和它到底借走了什么.md)
- 2026-12-09 [写了 disabled="false"，按钮为什么还是点不动](https://daily.xplanc.org/zh/html/写了-disabled=-false-，按钮为什么还是点不动.md)
- 2026-12-09 [用普通对象当字典，迟晚会踩的三个坑](https://daily.xplanc.org/zh/js/用普通对象当字典，迟晚会踩的三个坑.md)
- 2026-12-08 [等号两边类型不对，索引就当没看见](https://daily.xplanc.org/zh/sql/等号两边类型不对，索引就当没看见.md)
- 2026-12-08 [浅拷贝到底浅在哪里](https://daily.xplanc.org/zh/python/浅拷贝到底浅在哪里.md)
- 2026-12-07 [窗口关了，槽还在跑：Qt 连接 lambda 时少传的那个对象](https://daily.xplanc.org/zh/qt/窗口关了，槽还在跑：Qt-连接-lambda-时少传的那个对象.md)
- 2026-12-07 [小包能通，大包不通：一次 MTU 黑洞排查](https://daily.xplanc.org/zh/linux/小包能通，大包不通：一次-MTU-黑洞排查.md)
- 2026-12-06 [本周实验：用 WireGuard 把两台机器连成一张内网](https://daily.xplanc.org/zh/每周报告/本周实验：用-WireGuard-把两台机器连成一张内网.md)
- 2026-12-06 [权限看着没问题，文件却改不了：查查 lsattr](https://daily.xplanc.org/zh/linux/权限看着没问题，文件却改不了：查查-lsattr.md)
- 2026-12-06 [PowerShell 的 -eq，为什么有时返回的不是布尔值](https://daily.xplanc.org/zh/pwsh/PowerShell-的--eq，为什么有时返回的不是布尔值.md)
- 2026-12-05 [估时炼金术：把“半小时”炼成三天](https://daily.xplanc.org/zh/编程笑话/估时炼金术：把“半小时”炼成三天.md)
- 2026-12-05 [Rust 的字符串长度，为什么不是字符数](https://daily.xplanc.org/zh/rust/Rust-的字符串长度，为什么不是字符数.md)
- 2026-12-04 [Go 发 HTTP 请求后，忘了关 Body 会发生什么](https://daily.xplanc.org/zh/go/Go-发-HTTP-请求后，忘了关-Body-会发生什么.md)
- 2026-12-04 [Kotlin Sequence：同一条链，遍历两次为何不同](https://daily.xplanc.org/zh/kotlin/Kotlin-Sequence：同一条链，遍历两次为何不同.md)
- 2026-12-03 [对象切片：派生类塞进基类容器时丢了什么](https://daily.xplanc.org/zh/cpp/对象切片：派生类塞进基类容器时丢了什么.md)
- 2026-12-03 [Zig 的错误只是一张标签：怎么把上下文带回来](https://daily.xplanc.org/zh/zig/Zig-的错误只是一张标签：怎么把上下文带回来.md)
- 2026-12-02 [少写一堆切换逻辑：把弹出层交给 popover](https://daily.xplanc.org/zh/html/少写一堆切换逻辑：把弹出层交给-popover.md)
- 2026-12-02 [JSON.stringify 悄悄丢掉的字段](https://daily.xplanc.org/zh/js/JSON.stringify-悄悄丢掉的字段.md)
- 2026-12-01 [翻页翻到第 10000 页，数据库在忙什么](https://daily.xplanc.org/zh/sql/翻页翻到第-10000-页，数据库在忙什么.md)
- 2026-12-01 [is 不是更严格的 ==](https://daily.xplanc.org/zh/python/is-不是更严格的-==.md)
- 2026-11-30 [命令装好了，shell 却在跑旧的那份](https://daily.xplanc.org/zh/linux/命令装好了，shell-却在跑旧的那份.md)
- 2026-11-30 [Qt 模型视图：数据改了，界面为什么没跟上](https://daily.xplanc.org/zh/qt/Qt-模型视图：数据改了，界面为什么没跟上.md)
- 2026-11-29 [本周整理：让 Git 钩子跟着仓库走](https://daily.xplanc.org/zh/每周报告/本周整理：让-Git-钩子跟着仓库走.md)
- 2026-11-29 [管道里的 break，为什么整个脚本都停了](https://daily.xplanc.org/zh/pwsh/管道里的-break，为什么整个脚本都停了.md)
- 2026-11-28 [「重启解决 90% 的问题」：剩下 10% 要重启两次](https://daily.xplanc.org/zh/编程笑话/「重启解决-90%-的问题」：剩下-10%-要重启两次.md)
- 2026-11-28 [&String 凭什么能传给 &str](https://daily.xplanc.org/zh/rust/&String-凭什么能传给-&str.md)
- 2026-11-28 [sudo 之后，环境变量怎么没了](https://daily.xplanc.org/zh/linux/sudo-之后，环境变量怎么没了.md)
- 2026-11-27 [循环变量只有一个：读懂 Go 的 for range](https://daily.xplanc.org/zh/go/循环变量只有一个：读懂-Go-的-for-range.md)
- 2026-11-27 [Kotlin 协程：被 catch 吞掉的取消](https://daily.xplanc.org/zh/kotlin/Kotlin-协程：被-catch-吞掉的取消.md)
- 2026-11-26 [构造函数里调虚函数，多态为什么没生效](https://daily.xplanc.org/zh/cpp/构造函数里调虚函数，多态为什么没生效.md)
- 2026-11-26 [errdefer：把清理代码钉在错误路径上](https://daily.xplanc.org/zh/zig/errdefer：把清理代码钉在错误路径上.md)
- 2026-11-25 [给异步操作装一个取消键：AbortController](https://daily.xplanc.org/zh/js/给异步操作装一个取消键：AbortController.md)
- 2026-11-25 [一行 base 标签，让整站相对路径都偏了](https://daily.xplanc.org/zh/html/一行-base-标签，让整站相对路径都偏了.md)
- 2026-11-24 [三个 lambda 共用一个变量：读懂闭包的延迟绑定](https://daily.xplanc.org/zh/python/三个-lambda-共用一个变量：读懂闭包的延迟绑定.md)
- 2026-11-24 [文件名只是一张标签：Linux 为什么不会“文件占用”](https://daily.xplanc.org/zh/linux/文件名只是一张标签：Linux-为什么不会“文件占用”.md)
- 2026-11-24 [Qt 的 deleteLater：调用了删除，对象却还活着](https://daily.xplanc.org/zh/qt/Qt-的-deleteLater：调用了删除，对象却还活着.md)
- 2026-11-24 [SQL 的执行顺序：SELECT 其实最后才跑](https://daily.xplanc.org/zh/sql/SQL-的执行顺序：SELECT-其实最后才跑.md)
- 2026-11-23 [程序崩了，core 文件却不见了](https://daily.xplanc.org/zh/linux/程序崩了，core-文件却不见了.md)
- 2026-11-23 [Qt 隐式共享：一次赋值，内存到底拷没拷](https://daily.xplanc.org/zh/qt/Qt-隐式共享：一次赋值，内存到底拷没拷.md)
- 2026-11-22 [「删掉那行代码试试」：程序员的调试玄学](https://daily.xplanc.org/zh/编程笑话/「删掉那行代码试试」：程序员的调试玄学.md)
- 2026-11-22 [「在我机器上是好的」：程序员最诚实的谎言](https://daily.xplanc.org/zh/编程笑话/「在我机器上是好的」：程序员最诚实的谎言.md)
- 2026-11-22 [被低估的 details：折叠面板根本不用写 JS](https://daily.xplanc.org/zh/html/被低估的-details：折叠面板根本不用写-JS.md)
- 2026-11-22 [本周记录：把 SSH 登录收紧了一圈](https://daily.xplanc.org/zh/每周报告/本周记录：把-SSH-登录收紧了一圈.md)
- 2026-11-22 [本周迁移实录：把 pip 换成 uv](https://daily.xplanc.org/zh/每周报告/本周迁移实录：把-pip-换成-uv.md)
- 2026-11-22 [本周清单：让终端活得久一点](https://daily.xplanc.org/zh/每周报告/本周清单：让终端活得久一点.md)
- 2026-11-22 [本周实验：备份只有恢复过才算数](https://daily.xplanc.org/zh/每周报告/本周实验：备份只有恢复过才算数.md)
- 2026-11-22 [本周折腾：监控装好了，告警却没响](https://daily.xplanc.org/zh/每周报告/本周折腾：监控装好了，告警却没响.md)
- 2026-11-22 [表达式里的求值顺序：同一行代码，换个编译器结果就变了](https://daily.xplanc.org/zh/cpp/表达式里的求值顺序：同一行代码，换个编译器结果就变了.md)
- 2026-11-22 [别把 PowerShell 的三种遍历写法当成同义词](https://daily.xplanc.org/zh/pwsh/别把-PowerShell-的三种遍历写法当成同义词.md)
- 2026-11-22 [别急着写 JS：用原生 HTML 完成表单校验](https://daily.xplanc.org/zh/html/别急着写-JS：用原生-HTML-完成表单校验.md)
- 2026-11-22 [别用字符串思维写 PowerShell 管道](https://daily.xplanc.org/zh/pwsh/别用字符串思维写-PowerShell-管道.md)
- 2026-11-22 [代码考古指南：如何调查一行祖传代码](https://daily.xplanc.org/zh/编程笑话/代码考古指南：如何调查一行祖传代码.md)
- 2026-11-22 [代码评审黑话词典：LGTM 的十种语气](https://daily.xplanc.org/zh/编程笑话/代码评审黑话词典：LGTM-的十种语气.md)
- 2026-11-22 [负载 12，CPU 却在摸鱼：读懂 Linux 的 load average](https://daily.xplanc.org/zh/linux/负载-12，CPU-却在摸鱼：读懂-Linux-的-load-average.md)
- 2026-11-22 [改了 /etc/hosts，为什么还是连到旧地址](https://daily.xplanc.org/zh/linux/hosts，为什么还是连到旧地址.md)
- 2026-11-22 [改了 setAttribute，页面为什么没反应](https://daily.xplanc.org/zh/html/改了-setAttribute，页面为什么没反应.md)
- 2026-11-22 [告别手写遮罩层：用原生 dialog 实现弹窗](https://daily.xplanc.org/zh/html/告别手写遮罩层：用原生-dialog-实现弹窗.md)
- 2026-11-22 [关掉终端，进程为什么就没了](https://daily.xplanc.org/zh/linux/关掉终端，进程为什么就没了.md)
- 2026-11-22 [管道里的 count，出了循环就归零](https://daily.xplanc.org/zh/linux/管道里的-count，出了循环就归零.md)
- 2026-11-22 [管道另一头断了：SIGPIPE 与退出码 141](https://daily.xplanc.org/zh/linux/管道另一头断了：SIGPIPE-与退出码-141.md)
- 2026-11-22 [僵尸进程：死了，但还没走](https://daily.xplanc.org/zh/linux/僵尸进程：死了，但还没走.md)
- 2026-11-22 [连接早就关了，端口为什么还占着](https://daily.xplanc.org/zh/linux/连接早就关了，端口为什么还占着.md)
- 2026-11-22 [删掉的大文件，空间为什么没回来](https://daily.xplanc.org/zh/linux/删掉的大文件，空间为什么没回来.md)
- 2026-11-22 [手动能跑，cron 不跑：定时任务的五个隐形坑](https://daily.xplanc.org/zh/linux/手动能跑，cron-不跑：定时任务的五个隐形坑.md)
- 2026-11-22 [所有的临时方案，最后都成了基础设施](https://daily.xplanc.org/zh/编程笑话/所有的临时方案，最后都成了基础设施.md)
- 2026-11-22 [文件变了，inotify 为什么没反应](https://daily.xplanc.org/zh/linux/文件变了，inotify-为什么没反应.md)
- 2026-11-22 [写给线程的闭包，为什么带不走一个借用](https://daily.xplanc.org/zh/rust/写给线程的闭包，为什么带不走一个借用.md)
- 2026-11-22 [写了 srcset，浏览器为什么还是下载了最大那张图](https://daily.xplanc.org/zh/html/写了-srcset，浏览器为什么还是下载了最大那张图.md)
- 2026-11-22 [异步 IO 入门：从阻塞到 asyncio](https://daily.xplanc.org/zh/python/异步-IO-入门：从阻塞到-asyncio.md)
- 2026-11-22 [终端突然卡住，敲什么都不动：先按 Ctrl+Q](https://daily.xplanc.org/zh/linux/终端突然卡住，敲什么都不动：先按-Ctrl+Q.md)
- 2026-11-22 [Argument list too long：参数撞上的那堵墙](https://daily.xplanc.org/zh/linux/Argument-list-too-long：参数撞上的那堵墙.md)
- 2026-11-22 [block、proc 和 lambda 不是一回事](https://daily.xplanc.org/zh/ruby/block、proc-和-lambda-不是一回事.md)
- 2026-11-22 [C++ 迭代器失效：删掉一个元素，循环为什么漏掉一个](https://daily.xplanc.org/zh/cpp/C++-迭代器失效：删掉一个元素，循环为什么漏掉一个.md)
- 2026-11-22 [C++ 全局对象的初始化顺序，为什么靠不住](https://daily.xplanc.org/zh/cpp/C++-全局对象的初始化顺序，为什么靠不住.md)
- 2026-11-22 [C++ 条件变量：wait 为什么必须放在 while 里](https://daily.xplanc.org/zh/cpp/C++-条件变量：wait-为什么必须放在-while-里.md)
- 2026-11-22 [C++ 移动语义实战：std::move 之后，对象为什么还有值](https://daily.xplanc.org/zh/cpp/C++-移动语义实战：std-move-之后，对象为什么还有值.md)
- 2026-11-22 [C++ ABI 兼容性实战：改一行头文件为什么会让程序崩溃](https://daily.xplanc.org/zh/cpp/C++-ABI-兼容性实战：改一行头文件为什么会让程序崩溃.md)
- 2026-11-22 [C++ string_view 实战：不拷贝，也不保证活着](https://daily.xplanc.org/zh/cpp/C++-string_view-实战：不拷贝，也不保证活着.md)
- 2026-11-22 [chmod 777 之后，为什么还是 Permission denied](https://daily.xplanc.org/zh/linux/chmod-777-之后，为什么还是-Permission-denied.md)
- 2026-11-22 [CompletableFuture 吞掉的异常去哪了](https://daily.xplanc.org/zh/java/CompletableFuture-吞掉的异常去哪了.md)
- 2026-11-22 [ConvertTo-Json 默认只转两层，剩下的去哪了](https://daily.xplanc.org/zh/pwsh/ConvertTo-Json-默认只转两层，剩下的去哪了.md)
- 2026-11-22 [DNS 又变了：谁在偷偷改写 resolv.conf](https://daily.xplanc.org/zh/linux/DNS-又变了：谁在偷偷改写-resolv.conf.md)
- 2026-11-22 [docker stop 之后，那十秒在等什么](https://daily.xplanc.org/zh/docker/docker-stop-之后，那十秒在等什么.md)
- 2026-11-22 [ESM 循环依赖：为什么 import 进来的是 undefined](https://daily.xplanc.org/zh/js/ESM-循环依赖：为什么-import-进来的是-undefined.md)
- 2026-11-22 [Git 提交信息鉴赏：从 fix 到 fix again](https://daily.xplanc.org/zh/编程笑话/Git-提交信息鉴赏：从-fix-到-fix-again.md)
- 2026-11-22 [Go 的 defer：return 之后发生的事](https://daily.xplanc.org/zh/go/Go-的-defer：return-之后发生的事.md)
- 2026-11-22 [Go 的 goroutine 泄漏：没人接收的消息去哪了](https://daily.xplanc.org/zh/go/Go-的-goroutine-泄漏：没人接收的消息去哪了.md)
- 2026-11-22 [Go 的 map 被并发写时，为什么连 recover 都救不了](https://daily.xplanc.org/zh/go/Go-的-map-被并发写时，为什么连-recover-都救不了.md)
- 2026-11-22 [Go 切片实战：扩容、共享底层数组与隐藏的内存泄漏](https://daily.xplanc.org/zh/go/Go-切片实战：扩容、共享底层数组与隐藏的内存泄漏.md)
- 2026-11-22 [Go 切片实战：append 之后，原数组为什么变了](https://daily.xplanc.org/zh/go/Go-切片实战：append-之后，原数组为什么变了.md)
- 2026-11-22 [Java 线程池实战：核心线程、队列与拒绝策略的三个坑](https://daily.xplanc.org/zh/java/Java-线程池实战：核心线程、队列与拒绝策略的三个坑.md)
- 2026-11-22 [kill -9 也杀不掉的进程](https://daily.xplanc.org/zh/linux/kill--9-也杀不掉的进程.md)
- 2026-11-22 [Kotlin 扩展函数：写在类外面的方法，运行时去哪了](https://daily.xplanc.org/zh/kotlin/Kotlin-扩展函数：写在类外面的方法，运行时去哪了.md)
- 2026-11-22 [Linux 磁盘空间突然满了怎么办：从 df 到 inode 的排查](https://daily.xplanc.org/zh/linux/Linux-磁盘空间突然满了怎么办：从-df-到-inode-的排查.md)
- 2026-11-22 [Linux 的时间为什么会被拨回去](https://daily.xplanc.org/zh/linux/Linux-的时间为什么会被拨回去.md)
- 2026-11-22 [Linux 内存去哪了：一次 OOM Killer 排查实录](https://daily.xplanc.org/zh/linux/Linux-内存去哪了：一次-OOM-Killer-排查实录.md)
- 2026-11-22 [Linux 文件描述符泄漏排查：从 Too many open files 说起](https://daily.xplanc.org/zh/linux/Linux-文件描述符泄漏排查：从-Too-many-open-files-说起.md)
- 2026-11-22 [Lua 协程：让函数停在半句话上](https://daily.xplanc.org/zh/lua/Lua-协程：让函数停在半句话上.md)
- 2026-11-22 [Lua 元表实战：只读表、默认值与运算符重载](https://daily.xplanc.org/zh/lua/Lua-元表实战：只读表、默认值与运算符重载.md)
- 2026-11-22 [nil 指针，为什么不等于 nil](https://daily.xplanc.org/zh/go/nil-指针，为什么不等于-nil.md)
- 2026-11-22 [NULL 的三值逻辑：查不到、排不掉、算不准](https://daily.xplanc.org/zh/sql/NULL-的三值逻辑：查不到、排不掉、算不准.md)
- 2026-11-22 [PowerShell 错误处理：try/catch 为什么抓不住你的错误](https://daily.xplanc.org/zh/pwsh/catch-为什么抓不住你的错误.md)
- 2026-11-22 [PowerShell 没有“返回数组”这回事](https://daily.xplanc.org/zh/pwsh/PowerShell-没有“返回数组”这回事.md)
- 2026-11-22 [preload 写了，字体为什么还是下载两遍](https://daily.xplanc.org/zh/html/preload-写了，字体为什么还是下载两遍.md)
- 2026-11-22 [Python 编码：默认值替你做的决定](https://daily.xplanc.org/zh/python/Python-编码：默认值替你做的决定.md)
- 2026-11-22 [Python 导入机制实战：改了代码为什么不生效](https://daily.xplanc.org/zh/python/Python-导入机制实战：改了代码为什么不生效.md)
- 2026-11-22 [Python 的 super() 到底调用了谁](https://daily.xplanc.org/zh/python/Python-的-super%28%29-到底调用了谁.md)
- 2026-11-22 [Python 的哈希契约：为什么 list 不能当字典的键](https://daily.xplanc.org/zh/python/Python-的哈希契约：为什么-list-不能当字典的键.md)
- 2026-11-22 [Python 缓存实战：lru_cache 的五个坑与正确用法](https://daily.xplanc.org/zh/python/Python-缓存实战：lru_cache-的五个坑与正确用法.md)
- 2026-11-22 [QSettings 写了，重启怎么又没了](https://daily.xplanc.org/zh/qt/QSettings-写了，重启怎么又没了.md)
- 2026-11-22 [Qt 链接报 vtable 未定义，问题常常不在你的代码里](https://daily.xplanc.org/zh/qt/Qt-链接报-vtable-未定义，问题常常不在你的代码里.md)
- 2026-11-22 [Qt 信号槽：槽函数到底在哪个线程执行](https://daily.xplanc.org/zh/qt/Qt-信号槽：槽函数到底在哪个线程执行.md)
- 2026-11-22 [Rust 闭包的三张面孔：Fn、FnMut 与 FnOnce](https://daily.xplanc.org/zh/rust/Rust-闭包的三张面孔：Fn、FnMut-与-FnOnce.md)
- 2026-11-22 [Rust 错误处理实战：? 运算符到底替你做成了什么](https://daily.xplanc.org/zh/rust/Rust-错误处理实战：-运算符到底替你做成了什么.md)
- 2026-11-22 [Rust 的 Drop 顺序：谁先走，谁后走](https://daily.xplanc.org/zh/rust/Rust-的-Drop-顺序：谁先走，谁后走.md)
- 2026-11-22 [Rust 的整数溢出：debug 会崩，release 为什么不会](https://daily.xplanc.org/zh/rust/Rust-的整数溢出：debug-会崩，release-为什么不会.md)
- 2026-11-22 [Rust 智能指针实战：Rc、RefCell 与循环引用](https://daily.xplanc.org/zh/rust/Rust-智能指针实战：Rc、RefCell-与循环引用.md)
- 2026-11-22 [setTimeout(fn, 0) 从来不是立即执行：读懂事件循环](https://daily.xplanc.org/zh/js/setTimeout%28fn,-0%29-从来不是立即执行：读懂事件循环.md)
- 2026-11-22 [SQL 实战：LEFT JOIN 之后，行数为什么变多了](https://daily.xplanc.org/zh/sql/SQL-实战：LEFT-JOIN-之后，行数为什么变多了.md)
- 2026-11-22 [structuredClone 复制不了什么](https://daily.xplanc.org/zh/js/structuredClone-复制不了什么.md)
- 2026-11-22 [tail -f 跟着跟着就跟丢了：日志轮转后发生了什么](https://daily.xplanc.org/zh/linux/tail--f-跟着跟着就跟丢了：日志轮转后发生了什么.md)
- 2026-11-22 [with 离开之后：读懂 Python 的上下文管理器](https://daily.xplanc.org/zh/python/with-离开之后：读懂-Python-的上下文管理器.md)
- 2026-11-22 [Zig 没有隐藏的 malloc](https://daily.xplanc.org/zh/zig/Zig-没有隐藏的-malloc.md)

### English

- 2026-11-23 [Reclaiming Disk Space from Open-but-Deleted Files](https://daily.xplanc.org/en/linux/Reclaiming-Disk-Space-from-Open-but-Deleted-Files.md)
- 2026-11-23 [Running One-Off Tasks Safely with systemd-run](https://daily.xplanc.org/en/linux/Running-One-Off-Tasks-Safely-with-systemd-run.md)
- 2026-11-22 [Finding Memory Leaks in Python with tracemalloc](https://daily.xplanc.org/en/python/Finding-Memory-Leaks-in-Python-with-tracemalloc.md)
<!-- ARTICLES:END -->
