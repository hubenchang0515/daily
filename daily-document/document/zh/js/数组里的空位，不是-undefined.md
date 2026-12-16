> 原文链接：[数组里的空位，不是 undefined - 码日新 · 每日文章](https://daily.xplanc.org/zh/js/数组里的空位，不是-undefined.md)

---

# 数组里的空位，不是 undefined

接口返回了一个长度为 5 的列表，你顺手 `map` 了一遍，回调却只跑了 3 次；把同一个数组 `JSON.stringify` 一下，里面又端端正正躺着 5 个元素，缺的那两个变成了 `null`。这不是浏览器的 bug，而是数组的“空位”（hole）在起作用。

空位是 JavaScript 数组里一个特殊状态：**这个下标存在，但没有任何值**。它和“值是 `undefined`”是两件不同的事，而大部分数组方法对这两者的处理并不一致。

## 空位是怎么出现的

至少有四种常见写法会造出空位：

```js
const a = new Array(3);      // [ <3 empty items> ]
const b = [1, , 3];          // 字面量里的连续逗号，length 为 3
const c = [1, 2, 3];
delete c[1];                 // [ 1, <1 empty item>, 3 ]
const d = [1, 2, 3];
d.length = 5;                // [ 1, 2, 3, <2 empty items> ]
```

注意 `b` 的写法：`[1, , 3]` 中间那个逗号前后都没有值，它是空位，不是 `undefined`。如果要写真正的 `undefined`，得写成 `[1, undefined, 3]`。

区别可以用 `in` 和 `Object.keys` 看出来：

```js
const arr = [1, , 3];

console.log(arr.length);          // 3
console.log(arr[1]);              // undefined
console.log(1 in arr);            // false
console.log(Object.hasOwn(arr, 1)); // false
console.log(Object.keys(arr));    // [ '0', '2' ]
```

`arr[1]` 读出 `undefined`，只是因为“读不存在的属性”返回 `undefined`；这个下标从来没有被赋值过。`length` 是 3，但数组自己只认两个元素。

## map 为什么跳过了空位

规范里，`forEach`、`map`、`filter`、`some`、`every`、`reduce` 这些方法在遍历前会先用 `HasProperty` 检查下标是否存在，不存在就跳过，回调根本不执行。于是就有了这个经典 bug：

```js
const rows = new Array(3).map((_, i) => i);
console.log(rows); // [ <3 empty items> ]，回调一次都没跑
```

想生成 `[0, 1, 2]`，得先让每个下标“有值”：

```js
Array.from({ length: 3 }, (_, i) => i); // [ 0, 1, 2 ]
new Array(3).fill(0).map((_, i) => i);  // [ 0, 1, 2 ]
[...new Array(3)].map((_, i) => i);     // [ 0, 1, 2 ]
```

第三种能成立，是因为展开运算符把空位变成了显式的 `undefined`，下标因此“存在”了，`map` 才愿意调用回调。

跳过归跳过，不同方法对结果的保留方式还不一样：

```js
console.log([1, , 3].map(x => x * 2));    // [ 2, <1 empty item>, 6 ]
console.log([1, , 3].filter(() => true)); // [ 1, 3 ]
console.log([1, , 3].flat());             // [ 1, 3 ]
```

`map` 保持长度不变，空位原样留下；`filter` 和 `flat` 直接把空位扔掉。这也意味着 `new Array(3).map(f).filter(Boolean)` 的结果一定是空数组——第一步什么都没算，第二步自然什么都留不下。

## 换个遍历方式，空位就变成了 undefined

`for...of`、展开运算符、`Array.from` 走的是迭代器协议，而数组迭代器只是按索引依次取值，不检查下标是否存在：

```js
for (const v of [1, , 3]) console.log(v);
// 1
// undefined
// 3

console.log([...new Array(3)]);       // [ undefined, undefined, undefined ]
console.log(Array.from(new Array(3))); // [ undefined, undefined, undefined ]
```

同样一个数组，`map` 认为下标 1 不存在，`for...of` 却会给你一个 `undefined`。混用两种风格时，这种不一致最容易让人误判“数据到底有没有”。

`for...in` 又回到另一边：它只枚举真实存在的可枚举属性，空位直接跳过。

```js
for (const k in [1, , 3]) console.log(k); // "0"  "2"
```

## 出门就变样：JSON、join 与字符串化

空位在序列化时没有“空”这个表示，只能退化成别的东西：

```js
console.log(JSON.stringify([1, , 3])); // [1,null,3]
console.log([1, , 3].join('-'));       // 1--3
console.log(String([1, , 3]));         // 1,,3
```

`JSON.stringify` 把空位写成 `null`，`join` 把它当空字符串。这就是“存进去是空的，读出来变成 `null`”的根源。如果后端或前端有一方用 `null` 表示“没有值”，来回一趟之后语义就悄悄变了。

## includes 和 indexOf 的分歧

这两个方法看起来是一对，实际对空位的态度完全相反：

```js
const arr = [, 1];

console.log(arr.includes(undefined));   // true
console.log(arr.indexOf(undefined));    // -1
console.log(arr.find(x => x === undefined));    // undefined，回调被执行了
console.log(arr.findIndex(x => x === undefined)); // 0
```

`indexOf` 用严格相等并跳过不存在的下标，所以找不到；`includes` 会对每个下标取值再比较，空位取出来是 `undefined`，于是命中。`find` 和 `findIndex` 也属于“不跳过”的一派，回调会拿到 `undefined`。

顺带一提，`includes` 用 SameValueZero 比较，`[NaN].includes(NaN)` 是 `true`，而 `[NaN].indexOf(NaN)` 是 `-1`。

## delete 不是删除元素

`delete arr[i]` 删掉的是属性，不是元素：`length` 不变，原位留下一个空位。想让后面的元素往前挪，得用 `splice`；想按条件重建，用 `filter`：

```js
const list = ['a', 'b', 'c'];
delete list[1];
console.log(list, list.length); // [ 'a', <1 empty item>, 'c' ] 3

list.splice(1, 1);
console.log(list, list.length); // [ 'a', 'c' ] 2
```

在 V8 里，频繁 `delete` 还会让数组从紧凑存储退化成字典模式，访问变慢。数组不是对象，别用对象的思路删它。

## 一张对照表

| 操作 | 对空位的处理 |
| --- | --- |
| `in`、`Object.keys`、`Object.hasOwn` | 视为不存在 |
| `forEach`、`map`、`filter`、`some`、`every`、`reduce` | 跳过，不调用回调 |
| `map` 的结果 | 保留空位，长度不变 |
| `filter`、`flat`、`flatMap` | 移除空位 |
| `for...of`、展开、`Array.from` | 当作 `undefined` |
| `for...in` | 跳过 |
| `JSON.stringify` | 写成 `null` |
| `join`、`String()` | 当作空字符串 |
| `includes`、`find`、`findIndex` | 当作 `undefined` |
| `indexOf`、`lastIndexOf` | 跳过，找不到 |
| `slice`、`concat`、`reverse` | 保留空位 |
| `sort` | 空位排到最后（`undefined` 之前） |

## 写代码时的几条习惯

- **要 n 个初始值，别用 `new Array(n)`**。用 `Array.from({ length: n }, () => init)` 或 `new Array(n).fill(init)`，一步到位，回调也一定会执行。
- **判断“有没有值”用 `i in arr` 或 `Object.hasOwn(arr, i)`**，别用 `arr[i] === undefined`，那分不清空位和真的 `undefined`。
- **不要 `delete` 数组元素**。用 `splice` 删除，或用 `filter` 重建。
- **外部数据进来先规范化**。从 `JSON.parse`、稀疏配置或后端接口拿到的数组，先过一遍 `Array.from(arr)`，把空位变成显式 `undefined`，后续 `map`、`filter` 的行为才可预期。
- **小心 `fill` 的引用共享**。`new Array(3).fill([])` 得到的是三个指向同一个数组的引用，改一个三个都变；需要独立对象时用 `Array.from({ length: 3 }, () => [])`。
- **序列化前想清楚 `null` 的含义**。空位变成 `null` 之后，接收方无法区分“没有这个元素”和“元素的值是 `null`”。

空位不是错误，它只是数组规范里一个少有人提的状态。大多数时候，让数组保持“每个下标都有值”能让代码少掉一整类困惑；而在不得不处理稀疏数据时，记住 `length`、`in` 和遍历方法三者对空位的态度并不一致，就足够定位问题了。

## 相关文章

- [用普通对象当字典，迟晚会踩的三个坑](https://daily.xplanc.org/zh/js/用普通对象当字典，迟晚会踩的三个坑.md)
- [ESM 循环依赖：为什么 import 进来的是 undefined](https://daily.xplanc.org/zh/js/ESM-循环依赖：为什么-import-进来的是-undefined.md)
- [structuredClone 复制不了什么](https://daily.xplanc.org/zh/js/structuredClone-复制不了什么.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
