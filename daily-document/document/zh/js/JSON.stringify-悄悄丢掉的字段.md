> 原文链接：[JSON.stringify 悄悄丢掉的字段 - 码日新 · 每日文章](https://daily.xplanc.org/zh/js/JSON.stringify-悄悄丢掉的字段.md)

---

# JSON.stringify 悄悄丢掉的字段

你以为 `JSON.stringify` 只是把对象变成字符串，直到接口收到的 payload 里少了一个字段，而本地明明赋过值。它并不是"对象快照"，而是一套有明确规则的转换过程：有些值被直接跳过，有些被悄悄替换，有些则干脆抛错。把这些规则摸清楚，才能在数据莫名消失时第一时间找到原因。

## 对象里那三种"不存在"

先看最常踩的情况。

```js
const data = {
    name: 'Ada',
    age: undefined,
    greet: () => 'hi',
    id: Symbol('id'),
};

console.log(JSON.stringify(data));
// {"name":"Ada"}
```

对象里**值为** `undefined`、函数、`symbol` 的键会被完全忽略。注意是"值为这三种"；如果**键本身**是 Symbol，哪怕值是普通字符串，也一样看不见：

```js
const key = Symbol('token');
console.log(JSON.stringify({ [key]: 'abc', normal: 1 }));
// {"normal":1}
```

这解释了为什么你往对象上挂了个 Symbol 键的元数据，传后端后却彻底消失了——它不是被序列化成别的东西，而是根本没进入候选列表。

## 换成数组，结果就不一样了

数组没有"跳过键"的余地，为了保持长度不变，这三种值会被填成 `null`：

```js
const arr = [1, undefined, () => {}, Symbol('s'), null];
console.log(JSON.stringify(arr));
// [1,null,null,null,null]
```

同一份数据，放在对象里和放在数组里表现不同。如果你的接口既有对象字段又有数组字段，排查时别只盯着一边。

顺带一提，数字里的特殊值也是同样待遇：

```js
console.log(JSON.stringify({ a: NaN, b: Infinity, c: -Infinity }));
// {"a":null,"b":null,"c":null}
```

`NaN` 和无穷大在 JSON 里没有合法表示，于是统统变成 `null`。如果你依赖前端传来的数字做计算，最好在序列化前自己校验一遍有限性。

## Date 与 toJSON：悄悄改值的入口

`Date` 能正常序列化，是因为它自带 `toJSON`，等价于调用 `toISOString()`：

```js
console.log(JSON.stringify({ now: new Date('2024-01-02T03:04:05Z') }));
// {"now":"2024-01-02T03:04:05.000Z"}
```

这个机制对所有对象都有效。你可以利用它在序列化时脱敏，而不污染业务对象：

```js
const user = {
    id: 1,
    password: 'secret',
    toJSON() {
        const { password, ...rest } = this;
        return rest;
    },
};

console.log(JSON.stringify(user));
// {"id":1}
```

但反过来也要留心：如果某个第三方库塞给你的对象带了 `toJSON`，最终写出的字段可能和你看到的对象结构并不一致。

## 两个会直接抛错的家伙

比起悄悄丢值，下面两类问题更 "暴力"——它们会让整个调用失败。

**BigInt 没有默认的 JSON 表示：**

```js
JSON.stringify({ id: 9007199254740993n });
// TypeError: Do not know how to serialize a BigInt
```

解决办法是用 `replacer` 转成字符串：

```js
const replacer = (key, value) =>
    typeof value === 'bigint' ? value.toString() : value;

console.log(JSON.stringify({ id: 9007199254740993n }, replacer));
// {"id":"9007199254740993"}
```

注意别顺手写成 `Number(value)`，那会重新丢掉精度，等于白转。

**循环引用会直接报错：**

```js
const a = { name: 'a' };
a.self = a;
JSON.stringify(a);
// TypeError: Converting circular structure to JSON
```

前端状态树里互相引用的对象很常见，一旦整棵拿去序列化就炸。一个实用做法是用 `WeakSet` 在 replacer 里跳过重复出现的对象：

```js
const safeStringify = (value) => {
    const seen = new WeakSet();
    return JSON.stringify(value, (key, val) => {
        if (typeof val === 'object' && val !== null) {
            if (seen.has(val)) return undefined;
            seen.add(val);
        }
        return val;
    });
};
```

这里返回 `undefined` 会让该属性被跳过；如果是数组元素，则同样变成 `null`。如果业务确实需要保留引用关系，可以改用支持循环结构的库（比如 `flatted`），而不是自己造格式。

## Map 与 Set：不是空，而是"看不见"

```js
console.log(JSON.stringify(new Map([['a', 1]]))); // {}
console.log(JSON.stringify(new Set([1, 2, 2])));  // {}
```

它们的可枚举自有属性是空的，所以得到两个空对象。需要手动摊平：

```js
const toPlain = (value) => {
    if (value instanceof Map) return Object.fromEntries(value);
    if (value instanceof Set) return [...value];
    return value;
};
```

`Object.fromEntries` 只适合键为字符串或 Symbol 的 Map；如果键是对象，最好先决定一套稳定的键编码规则，否则转换结果依然不可控。

## replacer 不只是补丁

第二个参数除了函数，还可以是数组，当作字段白名单用：

```js
const user = { id: 1, name: 'Ada', password: 's3cr3t' };
console.log(JSON.stringify(user, ['id', 'name'], 2));
// {
//   "id": 1,
//   "name": "Ada"
// }
```

第三个参数控制缩进，调试时非常顺手。白名单数组对嵌套对象同样生效，所以别指望它只作用于第一层。

## 上线前的检查清单

| 现象 | 可能原因 |
| --- | --- |
| 对象少字段 | 值是 `undefined`、函数或 Symbol |
| Symbol 键消失 | 键本身是 Symbol |
| 数组里出现 `null` | 元素是 undefined/函数/Symbol，或 NaN/Infinity |
| 日期格式变了 | `toJSON()` 被调用 |
| 抛出 BigInt 错误 | 没有提供转换用的 replacer |
| 抛出 circular 错误 | 对象图里存在循环引用 |
| Map/Set 变成 `{}` | 没有先摊平成普通对象或数组 |

`JSON.stringify` 是有损转换，而不是深拷贝。规则本身并不复杂，麻烦的是它"安静地"丢数据。与其等线上排查，不如在构造请求前用真实数据跑一次 stringify，把结果和原始对象对一对——尤其当对象来自第三方 SDK 或复杂状态管理时，这一步能省掉大量加班时间。

## 相关文章

- [给异步操作装一个取消键：AbortController](https://daily.xplanc.org/zh/js/给异步操作装一个取消键：AbortController.md)
- [ESM 循环依赖：为什么 import 进来的是 undefined](https://daily.xplanc.org/zh/js/ESM-循环依赖：为什么-import-进来的是-undefined.md)
- [structuredClone 复制不了什么](https://daily.xplanc.org/zh/js/structuredClone-复制不了什么.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
