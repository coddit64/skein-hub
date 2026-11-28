import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

export type Theme = 'light' | 'dark';
const STORAGE_KEY = 'skein-theme';

export function readTheme(): Theme {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // private mode: the current page still gets the theme
  }
}

export function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, setTheme] = useState<Theme>(() => readTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  return (
    <div className={`theme-toggle ${className}`.trim()} role="group" aria-label="Theme">
      <button
        type="button"
        aria-pressed={theme === 'dark'}
        onClick={() => setTheme('dark')}
      >
        <Moon size={13} aria-hidden="true" />
        <span className="theme-label">Dark</span>
      </button>
      <button type="button" aria-pressed={theme === 'light'} onClick={() => setTheme('light')}>
        <Sun size={13} aria-hidden="true" />
        <span className="theme-label">Light</span>
      </button>
    </div>
  );
}
