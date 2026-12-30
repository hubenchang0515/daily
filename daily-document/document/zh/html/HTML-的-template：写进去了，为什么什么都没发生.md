> 原文链接：[HTML 的 template：写进去了，为什么什么都没发生 - 码日新 · 每日文章](https://daily.xplanc.org/zh/html/HTML-的-template：写进去了，为什么什么都没发生.md)

---

# HTML 的 template：写进去了，为什么什么都没发生

在页面里放一个没有任何代码使用的 `<template>`，把图片和脚本写进去，打开开发者工具后会发现：图片没有发起请求，脚本没有执行，写给它的样式也没有生效。把这些内容原样搬到 `<body>` 里却一切正常。差别不在标签，而在于模板里的内容还没有被实例化。

## 它不是隐藏元素，而是还没进入文档

`<template>` 元素本身确实在 DOM 里，但里面的节点并不属于它的子节点，而是存放在 `template.content` 这个 `DocumentFragment` 中。它的 `ownerDocument` 是一个没有浏览上下文的文档，因此内容处于惰性状态：

- 图片、视频、`<iframe>` 不会加载；
- `<script>` 不会执行，内联事件处理器也不会激活；
- 里面的 `<style>` 不会影响当前页面；
- `document.querySelector()` 找不到其中的节点，无障碍树里也没有它们。

在控制台里查看 `tpl.children`，会看到它是空的；开发者工具的 Elements 面板会把内容缩进显示在 `<template>` 下方，但这只是展示方式，不代表它们已经成为子节点。

这跟 `hidden`、`display: none` 或 `inert` 都不一样：它们只是让元素不显示或不可交互，节点仍在文档中，图片通常照样下载，脚本也照常执行；`<template>` 则是还没有进入文档。

```html
<template id="card">
  <article class="card">
    <img src="/cover.png" alt="">
    <h3></h3>
  </article>
</template>

<ul id="list"></ul>

<script>
  const tpl = document.querySelector('#card');

  console.log(document.querySelector('.card'));       // null
  console.log(tpl.content.querySelector('.card'));    // <article>

  const node = tpl.content.cloneNode(true);
  node.querySelector('h3').textContent = '第一张卡片';
  document.querySelector('#list').append(node);
</script>
```

一旦克隆出的节点被插入文档，图片开始加载，样式开始生效，脚本也按普通节点的规则执行。之前没有发生，不是被忽略，只是时间还没到。

## content 是片段，不是模板的替身

`template.content` 是一个 `DocumentFragment`，不是可以反复取用的节点仓库。直接把它塞进页面，相当于把里面的子节点全部搬走：

```js
const tpl = document.querySelector('#card');

list.append(tpl.content); // 第一次正常
list.append(tpl.content); // 第二次什么也插不进去
```

第一次调用之后，模板已经被搬空。即使当前只渲染一次，也建议统一使用克隆，免得后续再次取用模板时得到空内容。正确做法是每次使用前克隆，而且要传 `true`：

```js
const node = tpl.content.cloneNode(true);
```

`cloneNode()` 默认只做浅拷贝；对 `tpl.content` 调用时不传 `true`，得到的是空片段，插进页面后什么也不会出现。

克隆出来的是独立副本：改动一个实例不会影响模板或其他实例；用 `addEventListener` 绑在模板节点上的事件监听也不会跟着克隆，需要在克隆后重新绑定。填充数据时，如果内容来自用户输入，就用 `textContent` 或属性赋值，不要拼进 `innerHTML`，因为模板只保证骨架结构安全，不保证填入的字符串安全。

查询范围也要注意：`document.querySelector('.card')` 看不到模板内容，应该从 `tpl.content` 或克隆后的节点上查找。

| 写法 | 结果 | 改法 |
| --- | --- | --- |
| `document.querySelector('.card')` | 返回 `null` | 从 `tpl.content` 或克隆节点查找 |
| `list.append(tpl.content)` | 第一次正常，第二次空白 | 每次先 `cloneNode(true)` |
| `cloneNode()` | 只有空片段或空壳 | 传入 `true` |
| 模板里带 `id`，再克隆多次 | 页面出现重复 `id` | 改用 `class`、`data-*`，或生成唯一值 |

## 和 script 模板有什么区别

在 `<template>` 出现之前，常见写法是把 HTML 字符串塞进 `<script type="text/template">`，再用 `innerHTML` 解析。那样存的只是文本，不是 DOM 节点：不能直接查询，每次使用都要重新解析，字符串里出现 `</script>` 还会提前截断标签。

`<template>` 的内容在解析阶段就已经变成节点，取出即可克隆，其中的脚本也不会执行，更适合存放结构。两者不要混用：`<script type="text/template">` 里的内容不是模板内容，仍然要靠 JavaScript 手动处理。

## 放进 Web Components：配合 shadow DOM 和 slot

自定义元素通常这样分工：`<template>` 提供骨架，shadow root 隔离样式，`<slot>` 接收使用方写在标签里的内容。

```html
<template id="user-card">
  <style>
    :host {
      display: block;
      padding: 12px;
      border: 1px solid #ddd;
    }

    slot[name="name"] {
      font-weight: 700;
    }
  </style>
  <slot name="name">匿名用户</slot>
  <slot></slot>
</template>

<user-card>
  <span slot="name">小林</span>
  <p>前端工程师</p>
</user-card>

<script>
  class UserCard extends HTMLElement {
    constructor() {
      super();
      const tpl = document.querySelector('#user-card');
      this.attachShadow({ mode: 'open' })
        .append(tpl.content.cloneNode(true));
    }
  }

  customElements.define('user-card', UserCard);
</script>
```

几点说明：

- 示例里模板放在脚本之前，`customElements.define()` 升级页面中已有的 `<user-card>` 时，构造函数才能找到它；
- 模板里的 `<style>` 在模板中不生效，克隆进 shadow root 后才生效，并且只作用于影子树；`:host` 用于设置组件宿主自身的样式；
- `<user-card>` 里的 `<span>` 和 `<p>` 仍留在 light DOM，仍由页面 CSS 控制。带 `slot="name"` 的节点进入具名插槽，其余进入默认插槽；如果连默认插槽也没有，未匹配的节点就不会显示；
- 当某个插槽没有分配到内容时，才会显示模板里为该插槽提供的后备内容，例如“匿名用户”。

声明式 Shadow DOM 还提供了另一种挂载方式：把 `<template shadowrootmode="open">` 直接写在元素内部，解析器会在解析时创建影子根，省去 `attachShadow` 和克隆这两步。它仍然只解决影子根的初始化，自定义元素的行为还是要靠脚本。

## 什么时候该用

`<template>` 适合存放“先准备好、稍后复制”的结构：列表项、弹窗内容、按需出现的区域，以及组件的内部骨架。它不适合一开始就应该展示的正文：内容在插入前不参与渲染，不会被样式命中，也不在无障碍树里；只靠模板动态生成的正文，对抓取和读屏都不够友好。

判断标准很简单：需要立刻看到、被搜索引擎或辅助技术读取的内容，直接写进 HTML；需要重复使用、等数据填充或由组件管理的内容，再交给 `<template>`。把它当作可复用的骨架，而不是隐藏内容的另一种方式。

## 相关文章

- [被低估的 details：折叠面板根本不用写 JS](https://daily.xplanc.org/zh/html/被低估的-details：折叠面板根本不用写-JS.md)
- [改了 setAttribute，页面为什么没反应](https://daily.xplanc.org/zh/html/改了-setAttribute，页面为什么没反应.md)
- [藏起来的元素，为什么还能被 Tab 选中](https://daily.xplanc.org/zh/html/藏起来的元素，为什么还能被-Tab-选中.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
