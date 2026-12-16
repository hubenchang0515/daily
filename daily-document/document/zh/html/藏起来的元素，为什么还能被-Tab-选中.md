> 原文链接：[藏起来的元素，为什么还能被 Tab 选中 - 码日新 · 每日文章](https://daily.xplanc.org/zh/html/藏起来的元素，为什么还能被-Tab-选中.md)

---

# 藏起来的元素，为什么还能被 Tab 选中

把弹窗的 `opacity` 设成 0，它看上去确实消失了，但键盘按两下 Tab 就能把焦点挪进去，读屏软件还在念里面的按钮，鼠标也能点到那片“空气”。隐藏一个元素从来不只是让它“看不见”这么简单：渲染树、焦点顺序、可访问性树是三套独立的判断，一种写法往往只关掉了其中一套。这篇文章把常见的隐藏手段放在一起对比，说明它们各自关掉了什么、漏掉了什么，以及什么时候该用哪一个。

## 一次隐藏，牵扯三套系统

浏览器处理一个元素时，至少有三个互不相同的开关：

- **渲染**：是否参与布局、是否绘制。`display: none` 直接把它从布局里摘掉。
- **命中测试与焦点**：鼠标能不能点到、Tab 能不能停上去、`focus()` 能不能调用成功。
- **可访问性树**：读屏软件和自动化工具能不能“看到”它。

很多 bug 的根源，就是开发者只关了其中一个。下面这张表是全文的骨架：

| 手段 | 占布局 | 能聚焦 | 读屏可见 | 能点中 |
| --- | --- | --- | --- | --- |
| `display: none` | 否 | 否 | 否 | 否 |
| `visibility: hidden` | 是 | 否 | 否 | 否 |
| `opacity: 0` | 是 | **是** | **是** | **是** |
| `hidden` 属性 | 否（未被覆盖时） | 否 | 否 | 否 |
| `aria-hidden="true"` | 是 | **是** | 否 | **是** |
| `inert` | 是 | 否 | 否 | 否 |
| `pointer-events: none` | 是 | **是** | 是 | 否 |
| `.sr-only` 视觉隐藏 | 是（1px） | 是 | 是 | 几乎不可 |

## opacity: 0 是“看不见”，不是“不存在”

最常见的写法是给弹窗加一个类，只改透明度：

```css
.modal.is-hidden {
    opacity: 0;
}
```

元素仍然在布局里、仍然可聚焦、仍然在可访问性树里。用户 Tab 到看不见的关闭按钮，回车就把弹窗关了；读屏用户会听到一段本不该存在的表单。

如果淡出动画是刚需，正确的组合是让 `visibility` 参与过渡，并且**延迟到动画结束才生效**：

```css
.modal {
    opacity: 0;
    visibility: hidden;
    transition: opacity 0.2s, visibility 0s 0.2s;
}

.modal.is-open {
    opacity: 1;
    visibility: visible;
    transition: opacity 0.2s;
}
```

`visibility: hidden` 的元素不可聚焦、不可点击、不进可访问性树，但它的子元素可以用 `visibility: visible` 重新显形，这一点后文会展开。

## aria-hidden 管不到键盘

`aria-hidden="true"` 只做一件事：把这个子树从可访问性树里摘掉。它不影响渲染，也不影响焦点。于是就有了这类经典错误：

```html
<div class="icon" aria-hidden="true">
    <button>删除</button>
</div>
```

读屏听不到这个按钮，键盘却照样能 Tab 上去，焦点落在一个“不存在”的元素上。规范里这类问题叫 `aria-hidden-focus`，Lighthouse 和 axe 都会报。

要在提交前自己扫一遍，可以跑一段脚本：

```js
document.querySelectorAll('[aria-hidden="true"]').forEach((root) => {
    const selector = 'a[href], button, input, select, textarea, iframe, [tabindex]:not([tabindex="-1"])';
    root.querySelectorAll(selector).forEach((el) => {
        if (el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
            console.warn('aria-hidden 里还有可聚焦元素：', el);
        }
    });
});
```

`checkVisibility()` 判断的是 CSS 层面是否真的渲染出来，所以 `display: none` 的子树会被跳过，`opacity: 0` 的则会被抓出来，正好是我们要找的那批。

修法有三种，按彻底程度排序：`display: none`、给内部元素加 `tabindex="-1"`、或者直接上 `inert`。

## hidden 属性为什么会被一条普通样式顶掉

`hidden` 看起来最省事：

```html
<div class="card" hidden>……</div>
```

但很多人遇到过“写了 `hidden` 却没藏住”。原因不在特异性，而在**层叠来源**：`hidden` 的 `display: none` 来自浏览器默认样式表（user-agent origin），而作者样式表里的任何一条普通规则都优先于它。所以只要写了：

```css
.card {
    display: flex;
}
```

`hidden` 就彻底失效了，哪怕 `[hidden]` 这个选择器看起来更“精确”。

两种修法，选一种即可：

```css
/* 方案一：把默认行为提到作者样式表里 */
[hidden] {
    display: none !important;
}

/* 方案二：只在没有 hidden 时才应用布局 */
.card:not([hidden]) {
    display: flex;
}
```

方案二更适合需要过渡动画的组件，因为它不会和 `display` 的切换打架。

顺带一提，`hidden="until-found"` 是另一个语义：元素被隐藏，但页内查找（Ctrl+F）能找到它，命中时触发 `beforematch` 事件，处理器里把 `hidden` 移除即可展开：

```js
const panel = document.querySelector('#faq-answer');
panel.addEventListener('beforematch', () => {
    panel.hidden = false;
});
```

这对折叠的 FAQ、懒展开的长文很实用，但注意它只在较新的浏览器里有效。

## visibility: hidden 会被子元素推翻

`visibility` 是少数可继承、且允许后代覆盖的显示属性。父元素 `visibility: hidden` 时，子元素只要写 `visibility: visible`，就会重新显示并且**可以聚焦**：

```html
<nav style="visibility: hidden">
    <a href="/docs" style="visibility: visible">文档</a>
</nav>
```

这段导航整体不可见，但那个链接看得见、点得着、Tab 得到。做下拉菜单时如果只切换父级的 `visibility`，某个子项自带 `visibility: visible`，就会出现“菜单收起来了，但有个角还露着”的现象。要彻底，用 `display: none` 或 `inert`。

## inert：一次关掉全部

`inert` 是目前最接近“这个子树暂时不存在”的声明式方案：被标记的元素及其后代不可聚焦、不可点击、不进可访问性树，也不会被页内查找命中。

```html
<div class="drawer" inert>
    <button>保存</button>
</div>
```

打开抽屉时移除属性，关闭时加回去：

```js
drawer.inert = isClosed;
```

它已经在 Chrome 102、Firefox 112、Safari 15.5 起可用，属于 Baseline 特性，做弹窗、抽屉、后台页面的焦点隔离时，比手写 `tabindex="-1"` 加事件拦截可靠得多。配合原生 `<dialog>` 使用尤其顺手：`showModal()` 本身就会让背景内容不可交互，非模态场景再补一个 `inert`。

## 只想让读屏看见：sr-only

反过来也有需求：视觉上不要，但读屏要念。这时不能用 `display: none`，得用那套经典的“视觉隐藏”写法：

```css
.sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
}
```

关键是 `clip-path`（或旧版的 `clip: rect(0 0 0 0)`）配合 1px 尺寸，让元素既不占视觉空间，又保留在可访问性树和焦点序列里。给图标按钮补文字、给跳转链接做“跳到主内容”，都靠它。

## 选型清单

- 要它**彻底不存在**：`display: none` 或 `hidden`（记得处理层叠来源）。
- 要**淡出动画**：`opacity` 与 `visibility` 一起过渡，动画结束后再补 `hidden`。
- 要**保留外观、禁止交互**：`inert`，而不是 `pointer-events: none`（后者挡不住键盘）。
- 要**只对读屏隐藏**：`aria-hidden="true"`，并确认子树里没有可聚焦元素。
- 要**只对视觉隐藏**：`.sr-only`。
- 要**可被页内查找**：`hidden="until-found"` 加 `beforematch`。

判断标准很简单：问自己“这个元素现在应不应该被 Tab 到”。答案是否，就别用 `opacity` 和 `aria-hidden` 敷衍过去。

## 相关文章

- [别急着写 JS：用原生 HTML 完成表单校验](https://daily.xplanc.org/zh/html/别急着写-JS：用原生-HTML-完成表单校验.md)
- [改了 setAttribute，页面为什么没反应](https://daily.xplanc.org/zh/html/改了-setAttribute，页面为什么没反应.md)
- [告别手写遮罩层：用原生 dialog 实现弹窗](https://daily.xplanc.org/zh/html/告别手写遮罩层：用原生-dialog-实现弹窗.md)
- [写了 srcset，浏览器为什么还是下载了最大那张图](https://daily.xplanc.org/zh/html/写了-srcset，浏览器为什么还是下载了最大那张图.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
