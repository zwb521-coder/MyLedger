import { zipSync } from 'fflate';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { resolve, relative, extname } from 'node:path';
import { createHash } from 'node:crypto';
const root = resolve('dist'),
  release = resolve('release');
const { version } = JSON.parse(await readFile('package.json', 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid release version');
const files = {},
  checksums = [];
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) await walk(path);
    else {
      const name = relative(root, path).replaceAll('\\', '/');
      if (
        name !== '_headers' &&
        !['.html', '.js', '.css', '.json', '.webmanifest', '.svg', '.png'].includes(extname(name))
      )
        throw new Error('Unexpected deployment file');
      const data = await readFile(path);
      files[name] = new Uint8Array(data);
      checksums.push(`${createHash('sha256').update(data).digest('hex')}  ${name}`);
    }
  }
}
await walk(root);
await mkdir(release, { recursive: true });
const stamp = new Date()
  .toISOString()
  .replaceAll(/[-:]/g, '')
  .replace(/\.\d+Z$/, 'Z');
const name = `MyLedger-${version}-${stamp}`,
  zip = zipSync(files, { level: 9 }),
  hash = createHash('sha256').update(zip).digest('hex');
await writeFile(resolve(release, name + '.zip'), zip, { flag: 'wx' });
await writeFile(resolve(release, name + '.zip.sha256'), `${hash}  ${name}.zip\n`);
await writeFile(resolve(release, name + '-files.sha256'), checksums.sort().join('\n') + '\n');
console.log(
  `Deployment ZIP: ${resolve(release, name + '.zip')}\nSHA256: ${hash}\nFiles: ${checksums.length}`,
);
