> 原文链接：[本周整理：让 Git 钩子跟着仓库走 - 码日新 · 每日文章](https://daily.xplanc.org/zh/每周报告/本周整理：让-Git-钩子跟着仓库走.md)

---

# 本周整理：让 Git 钩子跟着仓库走

这周做了一件看起来很小的事：把团队嘴里反复叮嘱的"提交前跑一遍检查"，变成仓库里真正会执行的代码。折腾一圈才发现，难点从来不是写钩子，而是让钩子在每个人（以及 CI）的机器上都生效——`.git/hooks` 不进版本库，本地配置 clone 之后不会跟着走，CI 更不认你电脑上的任何设置。下面记录我从手动复制脚本，到用 `core.hooksPath`、自动安装脚本和 CI 兜底的完整过程，以及四个差点让我回滚的坑。

## 钩子只活在我自己的机器上

最开始我很自然地照着文档做：在 `.git/hooks/pre-commit` 里写了一段检查， chmod 之后本地提交确实会被拦住。我甚至得意地在群里说"以后大家提交前不用手动跑了"。

第二天就有同事提交了一个没过 lint 的文件。原因很简单：`.git/hooks` 是 Git 初始化仓库时生成的目录，它不在版本控制里，`git clone` 不会带过来。每个人机器上的钩子各自为政，有人根本没装，有人装了旧版本，还有人换电脑之后忘了重新配。

更麻烦的是 CI。CI 里的仓库是全新 clone 的，就算所有开发者的钩子都装得整整齐齐，CI 也完全不会执行它们。所以"钩子拦住了问题"这件事，从来只能算本地提醒，不能算团队保证。

## 让仓库自己带钩子

第一步是把钩子脚本从 `.git/hooks` 搬到仓库里。我建了一个 `.githooks` 目录：

```bash
mkdir -p .githooks
cat > .githooks/pre-commit <<'EOF'
#!/bin/sh
set -e
npm run lint
npm run typecheck
EOF
chmod +x .githooks/pre-commit
git config core.hooksPath .githooks
```

`core.hooksPath` 是 Git 2.9 引入的配置，它告诉 Git 去哪里找钩子。这个配置是**本地仓库配置**（`--local`，写进 `.git/config`），写进 `.git/hooks` 的脚本不需要复制了，但配置本身还是要在每台机器上执行一次。这正是下周我会忘掉的那一步。

验证钩子有没有生效，不用真的做一次提交。Git 2.36 之后可以直接运行：

```bash
git config --get core.hooksPath
git hook run pre-commit
```

`git hook run` 会执行对应的钩子并返回它的退出码，适合在改完脚本后立刻验证。如果路径写错或忘了 `chmod +x`，这一步会直接报错。

## 让配置不用手动记

我不想每次 clone 之后都贴一遍 `git config`，所以把这件事挂到了 `npm install` 上。`package.json` 里的 `prepare` 脚本会在 `npm install` 和无参数的 `npm ci` 时执行：

```json
{
    "scripts": {
        "prepare": "sh scripts/setup-hooks.sh"
    }
}
```

安装脚本要先确认自己确实在一个 Git 仓库里。直接用 `test -d .git` 会在 worktree 和子模块里判断失败，因为那里的 `.git` 是文件而不是目录：

```sh
#!/bin/sh
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    git config --local core.hooksPath .githooks
fi
```

脚本不需要 `|| true` 吞掉错误：如果确实在 Git 仓库里却写配置失败，那应该是安装失败，而不是假装成功。

三种常见做法的差别我整理成了这张表：

| 方案 | 是否进版本库 | 新人是否需要手动操作 | 适合场景 |
| --- | --- | --- | --- |
| 手动写 `.git/hooks` | 否 | 是，且容易漏 | 个人玩具项目 |
| `core.hooksPath` + `prepare` | 是 | 否，执行一次 `npm ci` 即可 | 已有脚本、想少依赖 |
| husky / lefthook 等工具 | 是 | 否 | 需要跨平台、多钩子管理 |

我们项目脚本不多，选了第二种。如果团队里有 Windows 用户和大量 GUI 客户端，工具方案会省掉不少权限位的麻烦。

## 四个坑

**第一，别每次全量检查。** 第一版钩子跑 `npm run lint` 和 `tsc --noEmit`，一个提交要等四十多秒，很快有人开始用 `--no-verify`。改成只检查暂存文件：

```json
{
    "lint-staged": {
        "*.{ts,tsx}": ["eslint --fix", "prettier --write"],
        "*.{json,md,yml}": "prettier --write"
    }
}
```

钩子相应简化成 `npx --no-install lint-staged`。`--no-install` 很关键：本地没装依赖时它会报错退出，而不是悄悄从网上下载一个来跑，让问题被掩盖。

**第二，钩子里的 PATH 和你的终端不一样。** 从 VS Code、Finder 这类 GUI 客户端发起的提交，往往没有加载 nvm 或 PATH 配置，`node: command not found` 是常客。解决办法是钩子一律通过 `npm run` 调用项目脚本，让包管理器负责把 `node_modules/.bin` 放进 PATH；同时在脚本开头用 `command -v node` 检查，给一句明确报错，而不是让同事对着半截日志猜。

**第三，改了文件却不重新暂存。** 如果钩子里跑 `prettier --write`，它会修改工作区文件，但 Git 提交的内容来自暂存区，于是提交进去的还是旧内容。`lint-staged` 会自动暂存它修改过的文件；不用这个工具时，就只做检查（`prettier --check`），别在钩子里偷偷改东西。我们选了后者，行为更容易预测。

**第四，`--no-verify` 永远存在。** 本地钩子可以被跳过，也可以被忘记更新，所以 CI 必须跑同一套命令：

```yaml
name: check
on: [push, pull_request]
jobs:
    verify:
        runs-on: ubuntu-latest
        steps:
            - uses: actions/checkout@v4
            - uses: actions/setup-node@v4
              with:
                  node-version: 20
                  cache: npm
            - run: npm ci
            - run: npm run lint
            - run: npm run typecheck
            - run: npm test -- --run
```

`npm ci` 会触发 `prepare`，但 CI 里装钩子没有意义，也不会被使用；真正的安全网是下面那几行显式命令。

## 一周后的结论

钩子是提醒，不是闸门；CI 才是闸门。把脚本放进仓库、用 `core.hooksPath` 指向它、用 `prepare` 完成安装，这三步解决的是"同一套检查在每个人机器上都跑得起来"。而 `--no-verify` 的存在提醒我，任何依赖开发者自觉的流程都会被绕过，所以每次本地检查，都值得在 CI 上再跑一遍。

最后留一个验证清单，换机器或改完配置后照着走一遍：

```bash
git config --get core.hooksPath          # 应输出 .githooks
git hook run pre-commit                  # 直接测试钩子
git clone . /tmp/hook-check
cd /tmp/hook-check && npm ci
git config --get core.hooksPath          # 新 clone 也应生效
```

现在新同事 `npm ci` 之后直接提交就能被拦住，没人需要再记一条 `git config` 命令——这大概是我这周最有成就感的十分钟。

## 相关文章

- [本周记录：把 SSH 登录收紧了一圈](https://daily.xplanc.org/zh/每周报告/本周记录：把-SSH-登录收紧了一圈.md)
- [本周清单：让终端活得久一点](https://daily.xplanc.org/zh/每周报告/本周清单：让终端活得久一点.md)
- [本周折腾：监控装好了，告警却没响](https://daily.xplanc.org/zh/每周报告/本周折腾：监控装好了，告警却没响.md)
- [本周实验：备份只有恢复过才算数](https://daily.xplanc.org/zh/每周报告/本周实验：备份只有恢复过才算数.md)
- [本周迁移实录：把 pip 换成 uv](https://daily.xplanc.org/zh/每周报告/本周迁移实录：把-pip-换成-uv.md)

> 本文由 AI 辅助生成并经人工校验，如有疏漏欢迎指正。
