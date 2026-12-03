import { DOCUMENT_CONFIG, LANGUAGE_CONFIG, Language, SITE_CONFIG } from '@/config';
import { stripOriginalLink } from '@/utils/markdown';

// 将站内路径转换为绝对地址
export function absoluteUrl(pathname = '/') {
    const path = pathname.startsWith('/') ? pathname : `/${pathname}`;
    return new URL(`${SITE_CONFIG.basePath}${path}`, SITE_CONFIG.origin).toString();
}

// Open Graph / Twitter 分享图（标题作为替代文本）
export function shareImage(alt: string) {
    return {
        url: absoluteUrl(SITE_CONFIG.ogImage),
        width: SITE_CONFIG.ogImageWidth,
        height: SITE_CONFIG.ogImageHeight,
        alt,
    };
}

// 将站内路径转换为绝对地址，保留中文等字符原样（用于 Markdown 中的链接）
export function readableUrl(pathname = '/') {
    const path = pathname.startsWith('/') ? pathname : `/${pathname}`;
    return `${SITE_CONFIG.origin}${SITE_CONFIG.basePath}${path}`;
}

// 解码路由参数：部分场景下参数已经解码，文件名里也可能直接带有 % 等字符
export function decodePathSegment(value: string) {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

export function languagePath(language: Language) {
    return `/${language}`;
}

export function categoryPath(language: Language, category: string) {
    return `/${language}/${encodeURIComponent(category)}`;
}

export function articlePath(language: Language, category: string, article: string) {
    return `/${language}/${encodeURIComponent(category)}/${encodeURIComponent(article)}`;
}

// 文章源文件在 GitHub 仓库中的地址
export function documentSourceUrl(language: Language, category: string, article: string) {
    const file = [DOCUMENT_CONFIG.root, 'document', language, category, article]
        .map(encodeURIComponent)
        .join('/');
    return `${SITE_CONFIG.repo}/blob/HEAD/${file}`;
}

// 提取 Markdown 一级标题
export function markdownTitle(text: string) {
    return /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
}

// 提取正文首段作为摘要
export function markdownDescription(text: string, language: Language, limit = 150) {
    const buffer: string[] = [];
    let inCode = false;

    for (const raw of stripOriginalLink(text).split('\n')) {
        const line = raw.trim();
        if (line.startsWith('```')) {
            inCode = !inCode;
            continue;
        }
        if (inCode) continue;
        if (!line) {
            if (buffer.length > 0) break;
            continue;
        }
        if (/^#{1,6}\s/.test(line)) {
            if (buffer.length > 0) break;
            continue;
        }
        if (/^!\[[^\]]*\]\([^)]*\)$/.test(line)) continue;
        buffer.push(line);
    }

    const plain = buffer.join(' ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[*_`>#~]/g, '')
        .replace(/\s+/g, ' ')
        .trim();

    if (plain.length === 0) return LANGUAGE_CONFIG[language].description;
    return plain.length > limit ? `${plain.slice(0, limit).trim()}…` : plain;
}
