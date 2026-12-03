import sharp from 'sharp';
import { readFile, mkdir } from 'node:fs/promises';
const source = (await readFile(new URL('../public/favicon.svg', import.meta.url), 'utf8')).replace(
  'rx="16"',
  'rx="0"',
);
await mkdir(new URL('../public/icons/', import.meta.url), { recursive: true });
for (const [name, size] of [
  ['icon-192', 192],
  ['icon-512', 512],
  ['maskable-512', 512],
  ['apple-touch-icon', 180],
])
  await sharp(Buffer.from(source))
    .resize(size, size)
    .flatten({ background: '#007aff' })
    .png()
    .toFile(
      new URL(`../public/icons/${name}.png`, import.meta.url).pathname.replace(
        /^\/([A-Za-z]:)/,
        '$1',
      ),
    );
