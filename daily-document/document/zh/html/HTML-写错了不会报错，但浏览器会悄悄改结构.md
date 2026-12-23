> 原文链接：[HTML 写错了不会报错，但浏览器会悄悄改结构 - 码日新 · 每日文章](https://daily.xplanc.org/zh/html/HTML-写错了不会报错，但浏览器会悄悄改结构.md)

---

# HTML 写错了不会报错，但浏览器会悄悄改结构

写 HTML 时很少看到语法错误：少写一个闭合标签、在表格里塞个 `div`，页面照样能打开。但浏览器在打开页面时不会原样照搬源码，它会把源码经过 HTML 解析器生成一棵 DOM 树。当源码不符合内容模型时，解析器按规范里的容错规则自动纠正，而纠错的结果往往和你想的不一样。页面“能显示”不代表结构没被改动。

## 先看看源码和 DOM 差在哪

浏览器里的 Elements 面板显示的是解析后的 DOM，“查看网页源代码”显示的是服务器返回的原始文本，两者可以完全不同。一个简单的验证方法是在控制台里用 `innerHTML` 解析一段片段：

```js
const d = document.createElement('div');
d.innerHTML = '<table><div>说明</div><tr><td>A</td></tr></table>';
console.log(d.innerHTML);
// <div>说明</div><table><tbody><tr><td>A</td></tr></tbody></table>
```

原本写在 `<table>` 里的 `div` 跑到了表格外面，表格里还多出一个源码中没有的 `<tbody>`。这不是浏览器的 bug，而是 HTML 标准规定的解析行为。

## `<p>` 遇到块级元素就自动结束

`p` 只能包含 phrasing content（短语内容），不能包 `div`、`table`、`ul` 这类块级元素。解析器看到 `<div>` 时会先把当前的 `p` 关闭：

```html
<p>第一段
  <div>第二块</div>
</p>
```

最终 DOM 是：

```html
<p>第一段</p>
<div>第二块</div>
<p></p>
```

最后那个空 `<p>` 来自多余的 `</p>`：此时已经没有打开的 `p`，解析器会先造一个再立刻关掉。结果就是样式选择器多匹配到一个空元素，`p div` 这样的后代选择器也永远选不中。

日常书写时，如果块级内容要放在段落之间，就不要用 `p` 包它；如果只是行内强调，用 `span`。

## 表格里的非表格内容会被“领养”出去

`table` 的直接子元素只允许 `caption`、`colgroup`、`thead`、`tbody`、`tfoot`、`tr` 等。解析器在表格内部遇到普通元素或文本时，会执行一种叫 foster parenting 的规则，把它挪到表格前面：

```html
<table>
  表头说明
  <div>补充说明</div>
  <tr><td>A</td></tr>
</table>
```

实际结构近似于：

```html
表头说明
<div>补充说明</div>
<table>
  <tbody><tr><td>A</td></tr></tbody>
</table>
```

文字和 `div` 都离开了表格。想给表格加说明，用 `<caption>`；想在表格旁放操作区，就直接写在 `table` 外面，不要指望用 CSS 把被挪走的节点再定位回去。

## 表单不能嵌套，内层 `<form>` 会被忽略

HTML 不允许 `form` 套 `form`。解析器遇到内层 `<form>` 开始标签时直接丢弃它，但内层的 `</form>` 仍然有效，会把外层的表单提前关闭：

```html
<form id="outer">
  <input name="a">
  <form id="inner">
    <input name="b">
  </form>
  <button>提交</button>
</form>
```

结果里没有 `#inner`，`input[name="b"]` 被算进外层表单，而 `<button>` 因为外层表单已被提前关闭，落到表单外面。按钮没有写 `type` 时默认是 `submit`，但此时它不属于任何表单，点了自然没有提交行为。

要拆出独立区域，就分开写多个 `form`；如果控件必须放在表单标签之外，可以用 `form` 属性把它关联回去：

```html
<form id="search">
  <input name="q">
</form>
<button form="search">搜索</button>
```

## 链接不能套链接

`<a>` 里再写一个 `<a>`，解析器会把第一个链接先关掉：

```html
<a href="/a">外层<a href="/b">内层</a></a>
```

DOM 变成两个并列的链接：

```html
<a href="/a">外层</a><a href="/b">内层</a>
```

做整张卡片可点击时，常见的写法是“外层 `<a>` 包住卡片，标题又是 `<a>`”，结果点击区域和嵌套关系全乱了。更稳妥的做法是卡片里只放一个链接，用 CSS 的伪元素或 `::after` 扩大点击范围，避免出现嵌套链接。

## 浏览器帮你补出来的标签

除了纠正错误，解析器还会补全省略的结构：

- 即使源码没有写，`html`、`head`、`body` 也会被创建。
- `table` 里直接写 `tr`，解析器会自动插入 `tbody`。
- `li`、`td`、`th`、`option` 的结束标签可以省略，下一个同类开始标签会隐式关闭前一个。
- 多余的 `</p>`、`</br>` 不会报错，而会变成实际的空元素或换行。

其中 `tbody` 最容易被 JavaScript 忽略：

```js
document.querySelector('table > tr');        // null
document.querySelector('table > tbody > tr'); // 正常
```

遍历 `table.children` 时，第一个子节点也往往是 `tbody`，并非 `tr`。

## 常见现象对照

| 源码写法 | 解析器行为 | 可能遇到的问题 |
| --- | --- | --- |
| `p` 内包含 `div` | 提前关闭 `p` | 多出空段落，选择器失效 |
| `table` 内放文本或 `div` | 移到表格前面 | 布局和预期位置不符 |
| `form` 嵌套 `form` | 忽略内层开始标签 | 字段归属错误，按钮不在表单内 |
| `a` 内包含 `a` | 关闭前一个链接 | 点击区域错乱 |
| `table` 下直接写 `tr` | 自动包一层 `tbody` | `table > tr` 选不中 |
| 多余的 `</p>` | 创建空 `p` | DOM 比源码多节点 |

排查时不要只看源码，打开 Elements 面板，或者用 `document.body.innerHTML` 查看浏览器真正构建出来的结构。HTML 的容错让人写起来轻松，但结构以解析结果为准；把规则记清楚，比事后用 JavaScript 修补 DOM 省事得多。

## 相关文章

- [别急着写 JS：用原生 HTML 完成表单校验](https://daily.xplanc.org/zh/html/别急着写-JS：用原生-HTML-完成表单校验.md)
- [告别手写遮罩层：用原生 dialog 实现弹窗](https://daily.xplanc.org/zh/html/告别手写遮罩层：用原生-dialog-实现弹窗.md)
- [写了 srcset，浏览器为什么还是下载了最大那张图](https://daily.xplanc.org/zh/html/写了-srcset，浏览器为什么还是下载了最大那张图.md)
- [少写一堆切换逻辑：把弹出层交给 popover](https://daily.xplanc.org/zh/html/少写一堆切换逻辑：把弹出层交给-popover.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
