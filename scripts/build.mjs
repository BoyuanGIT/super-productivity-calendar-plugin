import { build } from 'esbuild';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { deflateRawSync, crc32 } from 'node:zlib';

const root = join(import.meta.dirname, '..');
const dist = join(root, 'dist');
await mkdir(dist, { recursive: true });
const common = {
  bundle: true,
  minify: true,
  target: 'es2022',
  format: 'iife',
  legalComments: 'inline',
  write: false,
};
const ui = await build({
  ...common,
  entryPoints: [join(root, 'src/app.ts')],
  outfile: 'app.js',
});
const background = await build({
  ...common,
  entryPoints: [join(root, 'src/background.ts')],
});
const script = ui.outputFiles
  .find((file) => file.path.endsWith('.js'))
  .text.replace(/<\/script/gi, '<\\/script');
const style = ui.outputFiles.find((file) => file.path.endsWith('.css')).text;
const template = await readFile(join(root, 'index.html'), 'utf8');
const html = template
  .replace('<!-- INLINE_STYLE -->', () => `<style>${style}</style>`)
  .replace('<!-- INLINE_SCRIPT -->', () => `<script>${script}</script>`);
await writeFile(join(dist, 'index.html'), html);
await writeFile(
  join(dist, 'preview.html'),
  html.replace(
    '<script>',
    () => '<script>window.__CALENDAR_DEMO__=true;</script><script>',
  ),
);
await writeFile(join(dist, 'plugin.js'), background.outputFiles[0].text);
await copyFile(join(root, 'manifest.json'), join(dist, 'manifest.json'));
await copyFile(join(root, 'icon.svg'), join(dist, 'icon.svg'));
await copyFile(join(root, 'LICENSE'), join(dist, 'LICENSE'));
const notices = [];
for (const name of [
  '@fullcalendar/core',
  '@fullcalendar/daygrid',
  '@fullcalendar/timegrid',
  '@fullcalendar/interaction',
  'lucide',
  'rrule',
  'preact',
  'tslib',
]) {
  const pkg = JSON.parse(
    await readFile(join(root, 'node_modules', name, 'package.json'), 'utf8'),
  );
  let license;
  for (const filename of ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE']) {
    try {
      license = await readFile(join(root, 'node_modules', name, filename), 'utf8');
      break;
    } catch {
      /* Packages use several conventional license filenames. */
    }
  }
  if (!license) throw new Error(`Missing distributed license for ${name}`);
  notices.push(`${name} ${pkg.version}\n\n${license}`);
}
await writeFile(
  join(dist, 'THIRD-PARTY-NOTICES.txt'),
  notices.join('\n\n------------------------------------------------------------\n\n'),
);
const manifest = JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8'));

const locals = [];
const central = [];
let offset = 0;
const files = [
  'LICENSE',
  'THIRD-PARTY-NOTICES.txt',
  'icon.svg',
  'index.html',
  'manifest.json',
  'plugin.js',
];
for (const name of files) {
  const data = await readFile(join(dist, name));
  const packed = deflateRawSync(data, { level: 9 });
  const nameBytes = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(33, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(nameBytes.length, 26);
  locals.push(local, nameBytes, packed);
  const header = Buffer.alloc(46);
  header.writeUInt32LE(0x02014b50, 0);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(20, 6);
  header.writeUInt16LE(0x0800, 8);
  header.writeUInt16LE(8, 10);
  header.writeUInt16LE(33, 14);
  header.writeUInt32LE(crc, 16);
  header.writeUInt32LE(packed.length, 20);
  header.writeUInt32LE(data.length, 24);
  header.writeUInt16LE(nameBytes.length, 28);
  header.writeUInt32LE(offset, 42);
  central.push(header, nameBytes);
  offset += local.length + nameBytes.length + packed.length;
}
const directory = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0);
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(directory.length, 12);
end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...locals, directory, end]);
if (zip.length > 10 * 1024 * 1024)
  throw new Error('Plugin exceeds the host ZIP size limit');
const filename = `calendar-workspace-${manifest.version}.zip`;
await writeFile(join(dist, filename), zip);
await writeFile(
  join(dist, 'SHA256.txt'),
  `${createHash('sha256').update(zip).digest('hex')}  ${filename}\n`,
);
console.log(
  `Built ${filename}: ${Math.round(zip.length / 1024)} KB; self-contained HTML ${Math.round(Buffer.byteLength(html) / 1024)} KB`,
);
