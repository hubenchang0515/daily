> 原文链接：[写了 disabled="false"，按钮为什么还是点不动 - 码日新 · 每日文章](https://daily.xplanc.org/zh/html/写了-disabled=-false-，按钮为什么还是点不动.md)

---

# 写了 disabled="false"，按钮为什么还是点不动

一个很常见的线上问题：保存按钮点一次之后要禁用，防止重复提交。模板里加了一个开关：

```html
<button class="btn" disabled="${isSaving}">保存</button>
```

`isSaving` 为 `false` 时，页面渲染出来是这样的：

```html
<button class="btn" disabled="false">保存</button>
```

结果按钮从此再也点不动了。开发者第一反应通常是“浏览器有 bug”，但在控制台里敲一句就明白了：

```js
document.querySelector('.btn').disabled; // true
```

问题不在浏览器，而在 HTML 的一条老规矩：**布尔属性只看有没有出现，不看值写了什么。**

## 存在即为真

HTML 规范对布尔属性的定义非常直接：

> 布尔属性出现，就代表真；不出现，就代表假。

属性的值只有两种合法写法：空字符串，或者与属性名相同（大小写不敏感）。也就是说，下面三种写法都表示“禁用”：

```html
<button disabled>保存</button>
<button disabled="">保存</button>
<button disabled="disabled">保存</button>
```

而 `disabled="false"`、`disabled="0"`、`disabled="no"` 都属于非法值。HTML 的解析器一向宽容，遇到非法值不会报错，也不会去猜你的意图，只会按“属性存在”处理。于是 `"false"` 这个字符串反而把按钮锁死了。

这也解释了一个反直觉的现象：字符串 `"false"` 在 JavaScript 里是真值，在 HTML 布尔属性里同样是“真”。

## 哪些是布尔属性，哪些不是

麻烦在于，并非所有看起来像开关的属性都是布尔属性。HTML 里还有一类叫**枚举属性**，它的值是有语义的，`"false"` 真的表示假。

| 属性 | 类型 | 写 `="false"` 的效果 |
| --- | --- | --- |
| `disabled` | 布尔 | 仍然禁用 |
| `checked` | 布尔 | 仍然选中 |
| `required` | 布尔 | 仍然必填 |
| `readonly` | 布尔 | 仍然只读 |
| `multiple` | 布尔 | 仍然多选 |
| `hidden` | 布尔 | 仍然隐藏 |
| `open`（`details`、`dialog`） | 布尔 | 仍然展开/打开 |
| `inert` | 布尔 | 仍然不可交互 |
| `novalidate` | 布尔 | 仍然跳过校验 |
| `contenteditable` | 枚举 | 真的不可编辑 |
| `draggable` | 枚举 | 真的拖不动 |
| `spellcheck` | 枚举 | 真的不检查拼写 |
| `translate` | 枚举 | 真的不翻译 |
| `aria-hidden` | ARIA 字符串 | 真的不隐藏 |

可以这样记：`disabled`、`checked`、`required` 这一族是“有无”型；`contenteditable`、`draggable` 这一族是“取值”型。前者照抄英文单词当值就会踩坑，后者反而必须写值。

几个可以当场验证的例子：

```html
<div contenteditable="false">这段文字改不了</div>
<div contenteditable="true">这段文字可以改</div>
<p draggable="false">拖不动我</p>
<details open="false">
  <summary>点我</summary>
  <p>虽然写了 false，但这个面板默认是展开的。</p>
</details>
```

注意 `contenteditable=""` 这种空值写法，在枚举属性里表示 `true`，和布尔属性的空值含义并不相同。跨类型套用规则，是第二个常见误区。

## 拼接字符串是重灾区

知道规则之后，问题就变成了：**怎么在模板里正确地表达“没有这个属性”**。

布尔属性没有“值为假”这种状态，所以条件渲染时不能只改值，必须让整个属性消失。字符串拼接的写法几乎一定会出错：

```html
<!-- 错误：永远禁用 -->
<button disabled="${isSaving}">保存</button>

<!-- 正确：不需要时整段不输出 -->
<button ${isSaving ? 'disabled' : ''}>保存</button>
```

现代框架大多已经处理好了这一点，但前提是你传的是布尔值而不是字符串：

```jsx
// React：false 会直接省略属性
<button disabled={isSaving}>保存</button>

// 传字符串 "false"，属性照样存在
<button disabled={String(isSaving)}>保存</button>
```

```html
<!-- Vue：冒号绑定传布尔值，正常 -->
<button :disabled="isSaving">保存</button>

<!-- 不带冒号是静态字符串，永远禁用 -->
<button disabled="isSaving">保存</button>
```

服务端模板（Jinja、Go template、Thymeleaf 等）没有类型系统帮忙，最稳妥的做法是准备一个辅助函数，只输出属性名或空字符串，而不是输出 `true` / `false`。

## 用 DOM 操作时也有两个坑

在 JavaScript 里改状态，优先用属性（property），它和布尔特性是双向同步的：

```js
const btn = document.querySelector('.btn');

btn.disabled = true;        // 加上 disabled 特性
btn.disabled = false;       // 移除 disabled 特性
btn.toggleAttribute('disabled', isSaving); // 也可以直接操作特性
```

而 `setAttribute` 接收的永远是字符串，任何非空字符串都会被当成真：

```js
btn.setAttribute('disabled', false);   // 实际写入 "false"，仍然禁用
btn.setAttribute('disabled', '');      // 这才是禁用
btn.removeAttribute('disabled');       // 解除禁用
```

如果确实要按条件设置，用 `toggleAttribute` 最不容易写错，它的第二个参数是真正的布尔值。

另外还有一组容易混淆的属性：`disabled` 会让元素无法点击、无法聚焦、不参与表单提交；`aria-disabled="true"` 只是告诉辅助技术“它不可用”，元素照样能点、能聚焦，需要自己写逻辑拦截。做“看起来禁用但仍可聚焦”的无障碍设计时，这两者的区别很关键。

## hidden 为什么有时候不生效

`hidden` 也是布尔属性，但它有一个额外的问题：它依赖浏览器默认样式表里的 `[hidden] { display: none }`，而作者样式表的优先级高于浏览器默认样式。所以只要你自己写了 `display`，`hidden` 就失效了：

```html
<style>
  .card { display: flex; }
</style>

<div class="card" hidden>我应该是隐藏的</div>
```

这个元素会照常显示。解决办法是补一条更高优先级的规则：

```css
[hidden] {
  display: none !important;
}
```

`hidden` 还有一个取值 `until-found`，元素被隐藏但仍能被页内查找命中，命中时触发 `beforematch` 事件，可以用来做“折叠但可搜索”的内容。这是 `hidden` 唯一有语义的取值，其余情况下它依然是“存在即为真”。

如果目的是让一块区域整体不可交互（包括里面的链接、按钮、输入框），`inert` 比 `disabled` 更合适，它不需要逐个元素处理，也会把内容从无障碍树里移除。

## download 是个特例

最后提一个看起来像布尔、其实带值的属性：

```html
<a href="/report.csv" download>下载</a>
<a href="/report.csv" download="false">下载</a>
```

第二行的文件名会变成 `false`。`download` 同时具备布尔和取值的性质：不写值时表示“下载并使用原文件名”，写了值就作为建议文件名。而且这个文件名只在同源（或 `blob:`、`data:`）时生效，跨域链接加上 `download` 通常只是普通跳转。

## 上线前的检查清单

- 条件渲染布尔属性时，确认“假”的情况是整个属性消失，而不是值等于 `"false"`。
- 服务端模板里搜一遍 `="${`、`="{{` 这类插值，凡是插进布尔属性的都要人工确认。
- 记住 `disabled`、`checked`、`required`、`hidden`、`open` 是布尔；`contenteditable`、`draggable`、`spellcheck` 是枚举。
- JS 里用 property 或 `toggleAttribute`，不要用 `setAttribute('disabled', false)`。
- 用了 `hidden` 就检查一下有没有 `display` 规则把它覆盖掉，必要时加 `[hidden] { display: none !important; }`。
- 想要“禁用但可聚焦”，用 `aria-disabled` 加事件拦截；想要“整块不可交互”，用 `inert`。

HTML 的容错让这些错误不会在开发时报出来，只会在某个边界条件下悄悄失效。记住一句话就够了：**布尔属性问的是“在不在”，不是“写了什么”。**

## 相关文章

- [一行 base 标签，让整站相对路径都偏了](https://daily.xplanc.org/zh/html/一行-base-标签，让整站相对路径都偏了.md)
- [少写一堆切换逻辑：把弹出层交给 popover](https://daily.xplanc.org/zh/html/少写一堆切换逻辑：把弹出层交给-popover.md)
- [preload 写了，字体为什么还是下载两遍](https://daily.xplanc.org/zh/html/preload-写了，字体为什么还是下载两遍.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
