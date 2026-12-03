import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
const version = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
  .version as string;
const buildId = process.env.MYLEDGER_BUILD_ID ?? `${version}-${new Date().toISOString()}`;

export default defineConfig({
  define: {
    __MYLEDGER_VERSION__: JSON.stringify(version),
    __MYLEDGER_BUILD__: JSON.stringify(buildId),
  },
  plugins: [
    react(),
    {
      name: 'myledger-version',
      generateBundle() {
        this.emitFile({
          type: 'asset',
          fileName: 'version.json',
          source: JSON.stringify({ version, build: buildId }),
        });
      },
    },
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src/pwa',
      filename: 'sw.ts',
      injectRegister: false,
      registerType: 'prompt',
      manifest: {
        name: 'MyLedger',
        short_name: 'MyLedger',
        description: '个人记账、双币账户、预算与周期账单；本地优先，登录后安全同步。',
        id: './',
        start_url: './#/home',
        scope: './',
        display: 'standalone',
        orientation: 'any',
        lang: 'zh-CN',
        theme_color: '#007aff',
        background_color: '#f5f6fa',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: 'icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,png,svg,webmanifest,json}'],
        maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
      },
      devOptions: { enabled: false },
    }),
  ],
  base: './',
  build: { target: 'es2022' },
});
