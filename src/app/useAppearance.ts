import { useLayoutEffect } from 'react';
import type { ThemeMode } from '../domain/models';

export function useAppearance(mode: ThemeMode = 'system') {
  useLayoutEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      const theme = mode === 'light' || mode === 'dark' ? mode : media.matches ? 'dark' : 'light';
      document.documentElement.dataset.theme = theme;
      document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
      document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
        meta.setAttribute('content', theme === 'dark' ? '#101114' : '#f5f6fa');
      });
    };
    apply();
    if (mode === 'system') media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [mode]);
}
