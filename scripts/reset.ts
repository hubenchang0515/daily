import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { DOCUMENT_CONFIG, LANGUAGES, Language } from '../src/config';

const ROOT = process.cwd();
const DOCUMENT_DIR = path.join(ROOT, DOCUMENT_CONFIG.root, 'document');
const ADS_DIR = path.join(ROOT, 'public', 'ads');

const USAGE = `用法: npm run reset [选项]

清空仓库内置的文章和个人配置，方便 fork 后作为自己的站点使用：
  - 删除 daily-document 下所有文章（保留示例文章，保证静态导出可构建）
  - 删除 public/ads 下的广告图片
  - 把 src/config.ts / src/config-zh.ts / src/config-en.ts 中的域名、站长、
    友链、广告、评论等个人配置替换为占位值
  - 重置 package.json 中 Cloudflare Pages 的项目名
  - 重新生成 README 文章目录

选项:
  -n, --dry-run   只打印将要执行的操作，不修改任何文件
  -y, --yes       跳过确认
  -h, --help      显示帮助`;

interface FileChange {
    file: string;
    content: string;
}

interface Plan {
    articles: string[];
    adFiles: string[];
    changes: FileChange[];
}

// 重置后保留的示例文章：静态导出的分页路由至少需要一个可生成的页面
const STARTERS: Record<Language, { file: string; content: string }> = {
    zh: {
        file: 'daily-document/document/zh/开始/欢迎来到你的博客.md',
        content: [
            '# 欢迎来到你的博客',
            '',
            '这是 `npm run reset` 留下的示例文章，用来保证站点在还没有文章时也能正常构建。',
            '',
            '## 开始写作',
            '',
            '1. 在 `daily-document/document/<语言>/<分类>/` 下新建 Markdown 文件',
            '2. 第一行写 `# 标题`，文件名就是文章的 URL',
            '3. 执行 `npm run index` 更新 README 文章目录',
            '',
            '准备好自己的文章后，直接修改或删除这篇示例即可。注意不要删除全部文章，否则静态导出会因为分页路由没有可生成的页面而失败。',
            '',
        ].join('\n'),
    },
    en: {
        file: 'daily-document/document/en/start/welcome.md',
        content: [
            '# Welcome to Your Blog',
            '',
            'This is the sample article left by `npm run reset`, so the site still builds before you write anything.',
            '',
            '## Start writing',
            '',
            '1. Create a Markdown file under `daily-document/document/<language>/<category>/`',
            '2. Put `# Your Title` on the first line; the file name becomes the URL',
            '3. Run `npm run index` to refresh the article list in README',
            '',
            'Edit or delete this sample once your own articles are ready. Do not delete every article: static export needs at least one page for the pagination routes.',
            '',
        ].join('\n'),
    },
};

const STARTER_FILES = new Set(Object.values(STARTERS).map((starter) => path.normalize(starter.file)));

// 按固定缩进替换单行配置；跳过 interface 中的类型声明（以分号结尾）
function replaceScalar(text: string, key: string, value: string, indent = '    '): string {
    const lines = text.split('\n');
    const prefix = `${indent}${key}:`;
    const index = lines.findIndex((line) => line.startsWith(prefix) && !line.trimEnd().endsWith(';'));
    if (index < 0) {
        throw new Error(`配置中找不到 ${key}，请检查 src/config*.ts 的结构是否被改动`);
    }
    lines[index] = `${indent}${key}: ${value},`;
    return lines.join('\n');
}

// 找到指定键的数组或对象块，跳过 interface 中的类型声明（以分号结尾）
function findBlock(lines: string[], key: string, indent: string): { start: number; end: number } | undefined {
    for (let start = 0; start < lines.length; start++) {
        if (!lines[start].startsWith(`${indent}${key}:`)) {
            continue;
        }

        const opener = lines[start].match(/[\[{]/)?.[0];
        if (!opener) {
            continue;
        }

        const closer = opener === '[' ? ']' : '}';
        let depth = 0;
        for (let end = start; end < lines.length; end++) {
            for (const char of lines[end]) {
                if (char === opener) depth++;
                else if (char === closer) depth--;
            }
            if (depth === 0) {
                if (!/;\s*$/.test(lines[end])) {
                    return { start, end };
                }
                start = end;
                break;
            }
        }
    }
    return undefined;
}

// 按固定缩进替换多行配置（数组或对象）
function replaceSection(text: string, key: string, replacement: string, indent = '    '): string {
    const lines = text.split('\n');
    const block = findBlock(lines, key, indent);
    if (!block) {
        throw new Error(`配置中找不到 ${key}，请检查 src/config*.ts 的结构是否被改动`);
    }
    lines.splice(block.start, block.end - block.start + 1, ...replacement.split('\n'));
    return lines.join('\n');
}

function resetSiteConfig(text: string): string {
    let next = text;
    next = replaceScalar(next, 'origin', "'https://example.com'");
    next = replaceScalar(next, 'home', "'https://example.com/'");
    next = replaceScalar(next, 'repo', "'https://github.com/your-name/daily'");
    next = replaceScalar(next, 'googleAnalyticsId', "''");
    next = replaceSection(next, 'giscus', [
        '    giscus: {',
        "        repo: '',",
        "        repoId: '',",
        "        category: '',",
        "        categoryId: '',",
        '    },',
    ].join('\n'));
    next = replaceScalar(next, 'username', "''");
    next = replaceScalar(next, 'github', "''");
    next = replaceScalar(next, 'email', "''");
    return next;
}

function resetZhConfig(text: string): string {
    let next = text;
    next = replaceScalar(next, 'title', "'每日文章'");
    next = replaceScalar(next, 'brand', "'每日文章'");
    next = replaceScalar(next, 'slogan', "''");
    next = replaceScalar(next, 'description', "'每天一篇通俗易懂的编程文章。'");
    next = replaceScalar(next, 'keywords', "['编程', '技术博客']");
    next = replaceSection(next, 'owner', "    owner: {\n        name: '站长',\n        brief: '',\n    },");
    next = replaceSection(next, 'links', '    links: [],');
    next = replaceSection(next, 'ads', '    ads: {},');
    // 界面文案中的品牌名一并替换
    return next.replaceAll('码日新', '本站');
}

function resetEnConfig(text: string): string {
    let next = text;
    next = replaceScalar(next, 'title', "'Daily Coding Articles'");
    next = replaceScalar(next, 'brand', "'Daily Coding Articles'");
    next = replaceScalar(next, 'slogan', "''");
    next = replaceScalar(next, 'description', "'One approachable programming article every day.'");
    next = replaceScalar(next, 'keywords', "['programming', 'tech blog']");
    next = replaceSection(next, 'owner', "    owner: {\n        name: 'Site Owner',\n        brief: '',\n    },");
    next = replaceSection(next, 'links', '    links: [],');
    next = replaceSection(next, 'ads', '    ads: {},');
    return next;
}

function resetPackageJson(text: string): string {
    return text.replaceAll('--project-name daily-xplanc', '--project-name daily');
}

async function readText(file: string): Promise<string | undefined> {
    try {
        return await fs.readFile(file, 'utf8');
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            return undefined;
        }
        throw err;
    }
}

async function collectArticles(): Promise<string[]> {
    const articles: string[] = [];

    for (const language of LANGUAGES) {
        const languageDir = path.join(DOCUMENT_DIR, language);
        let categories;
        try {
            categories = await fs.readdir(languageDir, { withFileTypes: true });
        } catch (err) {
            if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
                continue;
            }
            throw err;
        }

        for (const category of categories.filter((entry) => entry.isDirectory())) {
            const categoryDir = path.join(languageDir, category.name);
            const files = await fs.readdir(categoryDir, { withFileTypes: true });
            for (const file of files) {
                if (file.isDirectory() || !file.name.toLowerCase().endsWith('.md')) {
                    continue;
                }
                const relative = path.relative(ROOT, path.join(categoryDir, file.name));
                if (!STARTER_FILES.has(path.normalize(relative))) {
                    articles.push(relative);
                }
            }
        }
    }

    return articles.sort();
}

async function collectAdFiles(): Promise<string[]> {
    let entries;
    try {
        entries = await fs.readdir(ADS_DIR, { withFileTypes: true });
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            return [];
        }
        throw err;
    }

    return entries
        .filter((entry) => entry.isFile())
        .map((entry) => path.relative(ROOT, path.join(ADS_DIR, entry.name)))
        .sort();
}

async function buildPlan(): Promise<Plan> {
    const articles = await collectArticles();
    const adFiles = await collectAdFiles();
    const changes: FileChange[] = [];

    const targets: Array<{ file: string; transform: (text: string) => string }> = [
        { file: 'src/config.ts', transform: resetSiteConfig },
        { file: 'src/config-zh.ts', transform: resetZhConfig },
        { file: 'src/config-en.ts', transform: resetEnConfig },
        { file: 'package.json', transform: resetPackageJson },
    ];

    for (const target of targets) {
        const text = await readText(path.join(ROOT, target.file));
        if (text === undefined) {
            continue;
        }
        const content = target.transform(text);
        if (content !== text) {
            changes.push({ file: target.file, content });
        }
    }

    return { articles, adFiles, changes };
}

function printPlan(plan: Plan): void {
    console.log('将执行以下操作：');
    console.log(`  - 删除 ${plan.articles.length} 篇文章`);
    console.log(`  - 保留/创建 ${Object.keys(STARTERS).length} 篇示例文章（保证静态导出可构建）`);
    console.log(`  - 删除 ${plan.adFiles.length} 个广告图片`);
    if (plan.changes.length === 0) {
        console.log('  - 配置无需修改');
    } else {
        console.log(`  - 重置配置文件：${plan.changes.map((change) => change.file).join('、')}`);
    }
    console.log('  - 重新生成 README 文章目录');
}

async function removeEmptyCategories(): Promise<void> {
    for (const language of LANGUAGES) {
        const languageDir = path.join(DOCUMENT_DIR, language);
        let categories;
        try {
            categories = await fs.readdir(languageDir, { withFileTypes: true });
        } catch {
            continue;
        }

        for (const category of categories.filter((entry) => entry.isDirectory())) {
            const categoryDir = path.join(languageDir, category.name);
            const rest = await fs.readdir(categoryDir);
            if (rest.length === 0) {
                await fs.rmdir(categoryDir);
            }
        }
    }
}

async function applyPlan(plan: Plan): Promise<void> {
    for (const article of plan.articles) {
        await fs.rm(path.join(ROOT, article), { force: true });
    }
    await removeEmptyCategories();

    if (plan.adFiles.length > 0) {
        await fs.rm(ADS_DIR, { recursive: true, force: true });
    }

    for (const change of plan.changes) {
        await fs.writeFile(path.join(ROOT, change.file), change.content, 'utf8');
    }

    for (const starter of Object.values(STARTERS)) {
        const file = path.join(ROOT, starter.file);
        try {
            await fs.access(file);
        } catch {
            await fs.mkdir(path.dirname(file), { recursive: true });
            await fs.writeFile(file, starter.content, 'utf8');
        }
    }
}

async function confirm(): Promise<boolean> {
    if (!process.stdin.isTTY) {
        console.error('当前不是交互环境，请加 -y 确认执行。');
        return false;
    }

    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
        const answer = await rl.question('确认执行？此操作会删除文章并重置配置（输入 yes 继续）：');
        return ['yes', 'y'].includes(answer.trim().toLowerCase());
    } finally {
        rl.close();
    }
}

function printNextSteps(): void {
    console.log('');
    console.log('下一步：');
    console.log('  1. 修改 src/config.ts 中的站点域名、仓库地址和站长信息');
    console.log('  2. 按需修改 src/config-zh.ts / src/config-en.ts 的标题、品牌、友链和广告');
    console.log('  3. 替换 public/avatar.png，并按需替换 public/favicon.svg');
    console.log('  4. 按需填写 SITE_CONFIG.giscus，留空则不显示评论区');
    console.log('  5. 按需修改 package.json 中 deploy:cf 的 Cloudflare Pages 项目名');
}

// 用新进程重新生成 README，确保链接使用重置后的站点配置
async function runIndex(): Promise<void> {
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    await new Promise<void>((resolve, reject) => {
        const child = spawn(npm, ['run', 'index'], { cwd: ROOT, stdio: 'inherit' });
        child.on('close', (code) => {
            if (code === 0) {
                resolve();
            } else {
                reject(new Error(`npm run index 退出码 ${code}`));
            }
        });
        child.on('error', reject);
    });
}

async function main(): Promise<void> {
    const { values } = parseArgs({
        options: {
            'dry-run': { type: 'boolean', short: 'n' },
            yes: { type: 'boolean', short: 'y' },
            help: { type: 'boolean', short: 'h' },
        },
    });

    if (values.help) {
        console.log(USAGE);
        return;
    }

    const plan = await buildPlan();
    printPlan(plan);

    if (values['dry-run']) {
        console.log('');
        console.log('（--dry-run：未修改任何文件）');
        return;
    }

    const nothingToDo = plan.articles.length === 0 && plan.adFiles.length === 0 && plan.changes.length === 0;
    if (nothingToDo) {
        await runIndex();
        console.log('没有需要清理的内容。');
        return;
    }

    if (!values.yes && !(await confirm())) {
        console.log('已取消。');
        return;
    }

    await applyPlan(plan);
    await runIndex();
    console.log('清理完成。');
    printNextSteps();
}

main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
});
