import { spawn } from 'node:child_process';
import { mkdirSync, createWriteStream, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
const [script, ...args] = process.argv.slice(2);
if (!script || !/^[\w:-]+$/.test(script)) throw new Error('Pass an npm script name');
const directory = join(import.meta.dirname, '..', '.tmp', 'logs');
mkdirSync(directory, { recursive: true });
const log = join(directory, `${script.replaceAll(':', '-')}-${Date.now()}.log`);
const output = createWriteStream(log);
const npmCli =
  process.env.npm_execpath ||
  join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
const child = spawn(process.execPath, [npmCli, 'run', script, '--', ...args], {
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.pipe(output, { end: false });
child.stderr.pipe(output, { end: false });
child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('close', (code) => {
  output.end(() => {
    const lines = readFileSync(log, 'utf8').trim().split(/\r?\n/);
    console.log(`${script}: ${code === 0 ? 'PASS' : 'FAIL'}; log: ${log}`);
    if (code !== 0) console.log(lines.slice(-60).join('\n'));
    else
      console.log(
        lines
          .filter((line) => /(?:tests? |pass |passed|fail |duration_ms)/i.test(line))
          .slice(-10)
          .join('\n'),
      );
    process.exitCode = code || 0;
  });
});
