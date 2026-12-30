> 原文链接：[带 g 的正则，为什么第二次 test 就失败了 - 码日新 · 每日文章](https://daily.xplanc.org/zh/js/带-g-的正则，为什么第二次-test-就失败了.md)

---

# 带 g 的正则，为什么第二次 test 就失败了

同一个正则表达式，同一个字符串，第一次 `test` 返回 `true`，紧接着再调用一次却变成了 `false`：

```js
const re = /abc/g;

console.log(re.test("abc")); // true
console.log(re.test("abc")); // false
console.log(re.test("abc")); // true
```

正则没有坏，字符串也没有变。变化的是正则对象内部的 `lastIndex`：带 `g` 或 `y` 标志时，`test` 和 `exec` 会从 `lastIndex` 开始匹配，并在成功后把 `lastIndex` 推进到匹配结束的位置。这段逻辑让同一个正则能够连续找出多处匹配，但也会在使用不当时留下状态。

## lastIndex 是怎么动的

`g` 表示全局匹配。它告诉正则引擎：每次匹配成功后，接着往后找。`lastIndex` 是正则对象上一个可读写的数字属性，默认是 `0`，表示下一次从字符串的哪个位置开始。

```js
const re = /abc/g;

re.test("abc");
console.log(re.lastIndex); // 3

re.lastIndex = 0;
console.log(re.test("abc")); // true
```

上面的例子中，第一次匹配消耗了 `abc` 三个字符，所以 `lastIndex` 变成 `3`。第二次从下标 `3` 开始查找，后面已经没有字符，匹配失败，`lastIndex` 又被重置为 `0`。这就是 `true`、`false`、`true` 交替出现的原因。

匹配失败时重置 `lastIndex`，是规范规定的行为；不带 `g` 和 `y` 的正则根本不使用 `lastIndex`，因此同样的代码去掉 `g` 就正常了：

```js
const re = /abc/;

console.log(re.test("abc")); // true
console.log(re.test("abc")); // true
```

## 字符串方法不一定走同一套逻辑

只有 `RegExp.prototype.test` 和 `exec` 会直接受 `lastIndex` 影响。字符串上的方法各有各的处理方式：

| 写法 | 是否读写 `lastIndex` |
| --- | --- |
| `re.test(str)`、`re.exec(str)`，带 `g` 或 `y` | 会从 `lastIndex` 开始，成功后推进它 |
| `re.test(str)`、`re.exec(str)`，不带 `g` 或 `y` | 不使用 `lastIndex` |
| `str.match(re)`，带 `g` | 返回全部匹配结果，不依赖传入的 `lastIndex`，结束后将其重置为 `0` |
| `str.matchAll(re)` | 要求带 `g`，内部使用正则的副本，不改动原正则的 `lastIndex` |
| `str.replace(re, ...)`，带 `g` | 替换全部匹配，处理前将 `lastIndex` 重置为 `0` |

由此可以解释许多看似奇怪的组合。比如先用 `exec` 找到一个匹配，再拿同一个正则去调用 `match`，结果可能和你以为的起点不一样；又比如 `matchAll` 本身会从 `lastIndex` 指定的位置开始，但遍历过程中不会修改原正则。

## 循环里用 exec 的正确方式

连续提取匹配时，常见的写法是靠 `exec` 返回 `null` 结束循环：

```js
const input = "a=1, b=2, c=3";
const re = /(\w+)=(\w+)/g;
let match;

while ((match = re.exec(input)) !== null) {
    console.log(match[1], match[2]);
}
// a 1
// b 2
// c 3
```

这段代码能正常工作，是因为 `exec` 每次成功都会推进 `lastIndex`，直到找不到为止。但循环结束后，`re.lastIndex` 已经被重置为 `0`。如果这个正则还要继续复用，状态是干净的；如果循环中途 `break` 了，`lastIndex` 会停在中间，下一次使用就会从那里开始。

还有一个更隐蔽的问题：当正则能匹配空字符串时，`lastIndex` 不会前进，循环会卡死：

```js
const re = /\d*/g;
let m;

while ((m = re.exec("a1")) !== null) {
    console.log(JSON.stringify(m[0]), re.lastIndex);
    if (m[0] === "") {
        re.lastIndex++; // 手动推进一步
    }
    if (re.lastIndex > 2) break;
}
```

只要匹配结果长度为 `0`，就必须手动把 `lastIndex` 加一。如果不想处理这些细节，可以直接使用 `matchAll`：

```js
const input = "a=1, b=2, c=3";

for (const match of input.matchAll(/(\w+)=(\w+)/g)) {
    console.log(match[1], match[2]);
}
```

`matchAll` 返回的是一个惰性迭代器，内部使用正则的副本，因此原正则的 `lastIndex` 不会被遍历过程改变。它唯一的硬性要求是必须带 `g`，否则会直接抛出 `TypeError`。

## 把正则放到模块顶层时最容易踩坑

单次调用看不出问题，真正麻烦的是把一个带 `g` 的正则定义在模块顶层，然后在多个函数甚至多个异步流程中共享它：

```js
const RE_ID = /^[a-z0-9_]+$/g;

export function isValidId(value) {
    return RE_ID.test(value);
}
```

第一次调用 `isValidId("user_1")` 返回 `true`，`lastIndex` 变成 `6`；第二次用同样合法的值调用，却可能返回 `false`。如果某个异步函数在调用 `test` 和 `exec` 之间有 `await`，还会有另一个请求插入进来，改动同一个 `lastIndex`，结果就取决于执行时序。

校验型正则只关心是否匹配，根本不需要 `g`：

```js
const RE_ID = /^[a-z0-9_]+$/;

export function isValidId(value) {
    return RE_ID.test(value);
}
```

如果确实需要全局匹配，就在每次使用时创建局部正则。正则字面量在每次求值时都会生成新的 `RegExp` 对象，不会共享状态：

```js
export function extractIds(text) {
    const re = /id=(\d+)/g;
    return [...text.matchAll(re)].map((m) => Number(m[1]));
}
```

或者在复用前显式重置：

```js
re.lastIndex = 0;
const first = re.exec(text);
```

但手动重置只能解决单线程内同步调用的问题，跨 `await` 共享同一个正则仍然不安全，不如直接创建新对象。

## 顺带认识 y：更严格的 g

`y`（sticky）和 `g` 一样使用 `lastIndex`，区别是它不向后搜索，只匹配 `lastIndex` 指向的那个位置。找不到匹配就失败，并把 `lastIndex` 归零。它适合写分词器或简单解析器：

```js
const token = /\s*(\d+|[a-z]+)/y;
const source = "12 apple 30";
let pos = 0;

while (pos < source.length) {
    token.lastIndex = pos;
    const m = token.exec(source);
    if (!m) {
        throw new Error(`无法解析位置 ${pos}: ${source.slice(pos)}`);
    }
    console.log(m[1]);
    pos = token.lastIndex;
}
// 12
// apple
// 30
```

这里的 `token.lastIndex = pos` 不能省略。因为 `y` 不会帮你跳过字符，它只认当前位置。理解这一点，也就理解了 `g` 的行为：两者共享同一套 `lastIndex` 机制，只是 `g` 在失败后会继续向后寻找，而 `y` 直接放弃。

## 小结

遇到“同一个正则第一次匹配成功、第二次失败”的情况，先检查 flags 里有没有 `g` 或 `y`。校验场景去掉 `g`；需要遍历全部匹配时用 `matchAll`；必须使用 `exec` 时就把正则放在函数内部，并注意零长度匹配要手动推进 `lastIndex`。把正则当作带有内部状态的匹配器，而不是无状态的工具函数，这类问题基本就能避免了。

## 相关文章

- [ESM 循环依赖：为什么 import 进来的是 undefined](https://daily.xplanc.org/zh/js/ESM-循环依赖：为什么-import-进来的是-undefined.md)
- [用普通对象当字典，迟晚会踩的三个坑](https://daily.xplanc.org/zh/js/用普通对象当字典，迟晚会踩的三个坑.md)
- [structuredClone 复制不了什么](https://daily.xplanc.org/zh/js/structuredClone-复制不了什么.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
