"use client";

import { useEffect } from "react";

type Theme = "light" | "dark";

function applyTheme(theme: Theme) {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
}

export default function ThemeToggle() {
    // 系统主题变化时同步切换页面主题
    useEffect(() => {
        const media = window.matchMedia("(prefers-color-scheme: dark)");
        const sync = (event: MediaQueryListEvent) => {
            applyTheme(event.matches ? "dark" : "light");
        };

        media.addEventListener("change", sync);
        return () => media.removeEventListener("change", sync);
    }, []);

    function toggleTheme() {
        const isDark = document.documentElement.dataset.theme === "dark";
        applyTheme(isDark ? "light" : "dark");
    }

    return (
        <button
            type="button"
            onClick={toggleTheme}
            className="retro-button inline-flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[11px] tracking-[0.16em]"
            aria-label="切换浅色 / 深色主题"
            title="切换浅色 / 深色主题"
        >
            <span className="flex h-4 w-4 items-center justify-center">
                <span className="h-2 w-2 bg-[var(--accent)] shadow-[0_0_8px_var(--accent)]" />
            </span>
            <span className="hidden sm:inline">
                <span className="theme-light-only">LIGHT</span>
                <span className="theme-dark-only">DARK</span>
            </span>
        </button>
    )
}
