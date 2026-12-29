> 原文链接：[同一个 abc，为什么等于 ABC：读懂 SQL 排序规则 - 码日新 · 每日文章](https://daily.xplanc.org/zh/sql/同一个-abc，为什么等于-ABC：读懂-SQL-排序规则.md)

---

# 同一个 abc，为什么等于 ABC：读懂 SQL 排序规则

在 MySQL 里建一张用户表，给 `email` 加唯一索引，插入 `Alice@Example.com`。随后执行 `WHERE email = 'alice@example.com'`，这条查询居然能查到记录；但再插入一条小写邮箱记录时，数据库又报重复。表面上看是大小写的问题，实际上是排序规则（collation）在同时决定两件事：两个值是否相等，以及谁排在前面。

## 先看一个“反直觉”的结果

```sql
CREATE TABLE users (
    id BIGINT PRIMARY KEY,
    email VARCHAR(255) NOT NULL,
    UNIQUE KEY uk_email (email)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

INSERT INTO users (id, email) VALUES (1, 'Alice@Example.com');

SELECT id, email FROM users
WHERE email = 'alice@example.com';      -- 能查到
```

`utf8mb4_0900_ai_ci` 是 MySQL 8 的默认排序规则，名字里的 `ai` 表示重音不敏感（accent-insensitive），`ci` 表示大小写不敏感（case-insensitive）。因此，`Alice@Example.com` 和 `alice@example.com` 在比较时被视为同一个值，`café` 和 `cafe` 也会被判定为相等。

这解释了为什么能查到上述记录，也解释了另一种现象：

```sql
INSERT INTO users (id, email)
VALUES (2, 'alice@example.com');
-- ERROR 1062: Duplicate entry for key 'users.uk_email'
```

在这个排序规则下，唯一索引实际上不区分大小写和重音；因此，它认为第二条邮箱与第一条邮箱重复。

| 排序规则 | 大小写 | 重音 | 说明 |
| --- | --- | --- | --- |
| `utf8mb4_0900_ai_ci` | 不区分 | 不区分 | MySQL 8 默认值 |
| `utf8mb4_general_ci` | 不区分 | 不区分 | 旧项目常见，行为更宽松 |
| `utf8mb4_0900_as_cs` | 区分 | 区分 | 需要保留大小写差异时使用 |
| `utf8mb4_bin` | 区分 | 区分 | 按码点精确比较，适合 token、哈希 |

## 尾随空格：另一个容易忽略的差异

除了大小写和重音，尾随空格也会影响比较结果：

```sql
SELECT 'a' = 'a ' COLLATE utf8mb4_general_ci;  -- 1
SELECT 'a' = 'a ' COLLATE utf8mb4_0900_ai_ci;   -- 0
SELECT 'café' = 'cafe' COLLATE utf8mb4_0900_ai_ci; -- 1
```

`utf8mb4_general_ci` 使用 `PAD SPACE` 语义，比较前会补空格，因此 `'a'` 和 `'a '` 相等；而 `utf8mb4_0900_ai_ci` 使用 `NO PAD` 语义，尾随空格会被保留为差异。因此，在同一个唯一索引中，不同排序规则允许写入的数据可能不同：在 `utf8mb4_general_ci` 下，`'abc'` 和 `'abc '` 会冲突，而在 `utf8mb4_0900_ai_ci` 下，它们可以同时存在。

## 唯一索引的误判与放行

对邮箱、用户名这类字段来说，大小写不敏感往往正是想要的效果；但邀请码、API token、设备序列号等字段通常需要区分大小写。如果直接沿用表的默认排序规则，`AbC123` 和 `abc123` 会被判为重复，用户提交的码就可能被错误拒绝。

正确做法是给这类列单独指定排序规则：

```sql
CREATE TABLE invite_codes (
    code VARCHAR(32) NOT NULL,
    UNIQUE KEY uk_code (code)
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_cs;
```

反过来，如果先建表时用了 `utf8mb4_bin`，后来才发现业务需要不区分大小写，已有数据里可能已经同时存在 `abc` 和 `ABC`。此时不能直接修改列定义，因为在新排序规则下这两条记录会构成重复。应先用目标排序规则检查冲突：

```sql
SELECT email COLLATE utf8mb4_0900_ai_ci AS key_email, COUNT(*) AS n
FROM users
GROUP BY key_email
HAVING COUNT(*) > 1;
```

确认没有冲突后，再执行：

```sql
ALTER TABLE users
    MODIFY email VARCHAR(255)
    CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL;
```

修改排序规则通常会重建表，因此在生产环境要选低峰期并提前备份。另外，如果只修改一列，`MODIFY` 更可控；`ALTER TABLE ... CONVERT TO CHARACTER SET` 会一起转换整张表的列，影响范围更大。

## 跨表关联与索引使用

两张表的关联列如果字符集或排序规则不一致，查询可能直接报错：

```sql
CREATE TABLE legacy_users (
    name VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci
);

CREATE TABLE new_users (
    name VARCHAR(64) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci
);

SELECT *
FROM legacy_users l
JOIN new_users n ON l.name = n.name;
-- ERROR 1267: Illegal mix of collations
```

修复这类问题应统一表结构，避免在查询里临时转换：

```sql
-- 不推荐：列上套函数或 COLLATE 后，索引通常用不上
WHERE LOWER(email) = 'alice@example.com';
WHERE email COLLATE utf8mb4_bin = 'alice@example.com';
```

如果在列上套了 `LOWER()` 或 `COLLATE`，优化器通常就无法正常使用该列上的普通索引；如果数据量较大，查询会退化成全表扫描。需要不区分大小写查询时，可以建函数索引，但更简单的办法是：写入时先规范化，例如用 `TRIM` 和 `LOWER` 后存入 `email_key` 列，再对该列建唯一索引。

排查当前环境时，可以先看这几项：

```sql
SHOW VARIABLES LIKE 'collation_%';
SHOW FULL COLUMNS FROM users;

SELECT table_name, table_collation
FROM information_schema.tables
WHERE table_schema = DATABASE();
```

连接本身的排序规则也会影响字面量之间的比较，必要时可以显式设置：

```sql
SET NAMES utf8mb4 COLLATE utf8mb4_0900_ai_ci;
```

## 实际使用时的判断标准

- 邮箱、登录名：通常用 `_ci`，入库前统一 `TRIM`、`LOWER`，避免展示值和比较值不一致。
- 邀请码、token、哈希、序列号：用 `utf8mb4_0900_as_cs` 或 `utf8mb4_bin`，保证大小写和重音都有意义。
- 需要跨表 JOIN 的列：字符集和排序规则保持一致，不要依赖查询时转换。
- 需要精确排序或去重：显式确认列排序规则，不要假设“看起来一样就是一样”。
- 修改排序规则前：先用目标规则分组检查重复，再改表结构。

排序规则不决定数据怎么存，却直接影响“相等”的判断和索引的行为。很多看似诡异的大小写问题、重复键冲突和索引失效，根源都在这里。

PostgreSQL 的默认行为不同：它的字符串比较通常区分大小写。需要不区分大小写时，可以使用 `citext` 扩展，或使用 ICU 非确定性排序规则；遇到跨数据库迁移时，不要直接把 MySQL 的结论套过去。

## 相关文章

- [NULL 的三值逻辑：查不到、排不掉、算不准](https://daily.xplanc.org/zh/sql/NULL-的三值逻辑：查不到、排不掉、算不准.md)
- [等号两边类型不对，索引就当没看见](https://daily.xplanc.org/zh/sql/等号两边类型不对，索引就当没看见.md)
- [两个事务都没错，数据库为什么死锁了](https://daily.xplanc.org/zh/sql/两个事务都没错，数据库为什么死锁了.md)
- [翻页翻到第 10000 页，数据库在忙什么](https://daily.xplanc.org/zh/sql/翻页翻到第-10000-页，数据库在忙什么.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
