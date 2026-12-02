> 原文链接：[少写一堆切换逻辑：把弹出层交给 popover - 码日新 · 每日文章](https://daily.xplanc.org/zh/html/少写一堆切换逻辑：把弹出层交给-popover.md)

---

# 少写一堆切换逻辑：把弹出层交给 popover

做一个简单的用户菜单，过去通常要写一组固定套路：按钮点击后切换显示状态，点击页面空白处关闭，按 `Esc` 关闭，还要处理多个弹层同时打开时的层级关系。这些代码不难，但重复得很无聊，而且很容易漏掉边角情况。

HTML 的 `popover` 属性把这类“轻量弹出层”的常见行为收进了浏览器。你只需要把元素声明成弹出层，再用按钮指向它，就能得到一套原生的打开、关闭和顶层显示机制。

## 手写弹出层最容易漏掉什么

在没有 `popover` 之前，一个看起来很简单的浮层，往往要自己处理这些细节：

- **点击外部关闭**：要监听 `document` 的点击事件，还要判断点击是否发生在弹层内部。
- **键盘关闭**：用户习惯按 `Esc` 退出，但这个行为经常被遗漏。
- **层级问题**：普通元素可能被父容器的 `overflow: hidden` 裁掉，也可能被其他元素的 `z-index` 压住。
- **多弹层互斥**：打开一个菜单时，另一个已经打开的菜单是否应该关闭？
- **状态同步**：按钮的展开状态、焦点位置和辅助技术语义，常常只实现了一半。

`popover` 不能替代所有弹窗组件，但它非常适合菜单、操作面板、提示卡片这类轻量、非模态、临时出现的界面。

## 一个能直接运行的最小示例

把下面的代码保存为 `popover.html`，用浏览器打开即可体验：

```html
<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>popover 最小示例</title>
  <style>
    body {
      font-family: sans-serif;
      padding: 40px;
    }

    .menu {
      margin: 0;
      padding: 12px 16px;
      border: 1px solid #d0d7de;
      border-radius: 8px;
      background: #fff;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
      width: 220px;
    }

    .menu h2 {
      margin: 0 0 8px;
      font-size: 16px;
    }

    .menu ul {
      margin: 0;
      padding-left: 18px;
      line-height: 1.8;
    }
  </style>
</head>
<body>
  <button popovertarget="user-menu">打开用户菜单</button>

  <section id="user-menu" popover class="menu">
    <h2>用户菜单</h2>
    <ul>
      <li>个人主页</li>
      <li>账号设置</li>
      <li>退出登录</li>
    </ul>
  </section>
</body>
</html>
```

这个例子里有两个关键属性：

- `popover`：把元素声明为弹出层。只写 `popover` 时，等同于 `popover="auto"`。
- `popovertarget="user-menu"`：让按钮控制 `id` 为 `user-menu` 的弹出层。

点击按钮可以打开或关闭菜单，点击页面空白处会自动关闭，按 `Esc` 也能关闭。弹出层打开时会进入浏览器的顶层显示，因此不会被普通父容器的 `overflow: hidden` 裁掉。

需要注意的是，浏览器默认会把弹出层放在视口中间。对于菜单场景，这通常不是你想要的位置，后面可以用 CSS 调整。

## auto 和 manual，两种模式怎么选

`popover` 有两种常用模式，行为差异很明确：

| 行为 | `popover="auto"` | `popover="manual"` |
| --- | --- | --- |
| 声明方式 | `popover` 或 `popover="auto"` | `popover="manual"` |
| 点击外部 | 自动关闭 | 不关闭 |
| 按 `Esc` | 关闭 | 不关闭 |
| 其他 auto 弹层 | 打开时会关闭其他不相关的 auto 弹层 | 不影响其他弹层 |
| 典型用途 | 菜单、操作面板、提示卡片 | 需要手动控制的常驻面板 |

`auto` 适合“点完就走”的轻量交互。`manual` 更像一个你自己掌控开关的面板：它不会因为点击外部或按 `Esc` 自动消失，适合需要持续显示的内容。

如果一个 `auto` 弹层嵌套在另一个 `auto` 弹层内部，它们之间存在父子关系，交互时不会被简单地当成互不相关的弹层处理。

## 用 popovertargetaction 明确按钮意图

默认情况下，`popovertarget` 的行为是切换显示状态。如果你希望按钮语义更明确，可以加上 `popovertargetaction`：

```html
<button popovertarget="notice" popovertargetaction="show">显示通知</button>
<button popovertarget="notice" popovertargetaction="hide">关闭通知</button>

<aside id="notice" popover="manual" class="notice">
  <p>构建已完成，可以发布了。</p>
</aside>
```

`popovertargetaction` 支持三个值：

- `toggle`：切换显示和隐藏，默认值。
- `show`：只负责显示。
- `hide`：只负责隐藏。

这个属性特别适合 `manual` 弹层。因为 `manual` 不会自动轻触关闭，提供一个明确的关闭按钮会让交互更清楚。

## 需要 JavaScript 时，也有现成接口

`popover` 的优势是 HTML 优先，但它并不排斥 JavaScript。浏览器提供了简单的 DOM API：

```js
const notice = document.getElementById('notice');

notice.showPopover();    // 显示
notice.hidePopover();    // 隐藏
notice.togglePopover();  // 切换

notice.addEventListener('toggle', (event) => {
  console.log(event.oldState, '->', event.newState);
});
```

`toggle` 事件的 `event.oldState` 和 `event.newState` 只会是 `"closed"` 或 `"open"`。当你需要在弹层打开后加载数据、记录埋点或同步界面状态时，这个事件很实用。

## 用 CSS 调整位置和打开样式

弹出层打开时，可以用 `:popover-open` 选中它。默认位置在视口中间，如果想把通知放到右上角，可以先清掉浏览器默认的居中定位，再设置自己的位置：

```css
.notice {
  margin: 0;
  inset: auto;
  position: fixed;
  top: 16px;
  right: 16px;
  padding: 12px 16px;
  border: 1px solid #cce3d4;
  border-radius: 8px;
  background: #f3fbf6;
}

.notice:popover-open {
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.12);
}
```

这里的关键是 `margin: 0; inset: auto;`。浏览器默认样式会让 popover 居中显示，不先重置这些值，自定义的 `top` 和 `right` 往往不会按预期生效。

如果你要做“跟随按钮出现”的菜单，仅靠静态坐标不够。简单场景可以用固定位置演示；正式产品中，可以评估 CSS Anchor Positioning，或者在打开时用 JavaScript 根据按钮位置计算坐标。

## popover 和 dialog 怎么选

`popover` 和 `dialog` 都是原生能力，也都能显示在顶层，但它们解决的问题不同：

| 需求 | 更适合 |
| --- | --- |
| 用户必须先处理，背景不能交互 | `dialog.showModal()` |
| 需要把焦点限制在弹窗内部 | `dialog.showModal()` |
| 轻量菜单，点击外部即可关闭 | `popover="auto"` |
| 常驻提示面板，由用户手动关闭 | `popover="manual"` |
| 希望元素跳出 `overflow: hidden` 容器 | 两者都可以 |

一个简单的判断方法是：如果它像“临时冒出来的面板”，优先考虑 `popover`；如果它像“必须完成的对话框”，优先考虑 `dialog`。不要把需要焦点锁定、背景阻断、明确确认流程的任务硬塞进 popover。

## 几个容易踩的坑

- **默认位置在中间**。popover 不会自动贴着触发按钮出现。做菜单时，记得处理定位；不要误以为加了 `popover` 就有完整的菜单布局。
- **它不是模态弹窗**。popover 打开时，页面其他区域通常仍可交互，焦点也不会被强制锁在内部。需要用户必须处理的流程，应使用模态 `dialog`。
- **不要手动用 `display: none` 控制**。`popover` 的显示和隐藏依赖浏览器内置机制。自定义打开样式用 `:popover-open`，不要再额外写一套显示隐藏逻辑去打架。
- **无障碍细节还要自己检查**。`popovertarget` 会建立按钮和弹出层的关系，现代浏览器也能同步一些展开状态，但这不等于完整的无障碍菜单实现。如果弹层内部是复杂菜单项，仍要评估键盘导航、焦点移动和语义角色。
- **别把所有浮层都做成 popover**。悬停提示、模态确认、复杂表单、需要严格焦点管理的组件，各自有更合适的方案。popover 擅长的是轻量、可关闭、非模态的弹出内容。

当你发现自己又在写“切换 class、监听外部点击、处理 Esc、修 z-index”这一套模板代码时，可以先停下来想一想：这个浮层是不是其实只需要一个 `popover`。能交给浏览器的交互细节，就不要再重复造一遍。

## 相关文章

- [改了 setAttribute，页面为什么没反应](https://daily.xplanc.org/zh/html/改了-setAttribute，页面为什么没反应.md)
- [告别手写遮罩层：用原生 dialog 实现弹窗](https://daily.xplanc.org/zh/html/告别手写遮罩层：用原生-dialog-实现弹窗.md)
- [写了 srcset，浏览器为什么还是下载了最大那张图](https://daily.xplanc.org/zh/html/写了-srcset，浏览器为什么还是下载了最大那张图.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
