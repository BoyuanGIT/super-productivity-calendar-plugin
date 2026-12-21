import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
const files = process.argv.slice(2);
if (!files.length) throw new Error('Pass every changed TypeScript file in one call');
const root = join(import.meta.dirname, '..');
for (const [tool, args] of [
  ['prettier/bin/prettier.cjs', ['--write', ...files]],
  ['eslint/bin/eslint.js', files],
]) {
  const result = spawnSync(
    process.execPath,
    [join(root, 'node_modules', tool), ...args],
    { stdio: 'inherit', cwd: root },
  );
  if (result.status !== 0) process.exit(result.status || 1);
}
