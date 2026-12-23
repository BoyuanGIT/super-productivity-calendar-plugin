import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { readFile } from 'node:fs/promises';

const bundle = (
  await build({
    entryPoints: ['src/background.ts'],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    write: false,
  })
).outputFiles[0].text;

type Handler = (payload: unknown) => void;

async function fixture(language = 'zh') {
  const hooks = new Map<string, Handler>();
  let writes = 0;
  let reads = 0;
  const menuLabels: string[] = [];
  const headerLabels: string[] = [];
  const panelButtons: Array<{ label: string; icon: string; onClick: () => void }> = [];
  let navigations = 0;
  const api = {
    Hooks: {
      DATA_CHANGED: 'data',
      PERSISTED_DATA_CHANGED: 'persisted',
      DAY_CHANGE: 'day',
    },
    getCurrentLanguage: () => language,
    registerHeaderButton: ({ label }: { label: string }) => headerLabels.push(label),
    registerMenuEntry: ({ label }: { label: string }) => menuLabels.push(label),
    registerSidePanelButton: (button: (typeof panelButtons)[number]) =>
      panelButtons.push(button),
    showIndexHtmlAsView: () => navigations++,
    registerHook: (hook: string, handler: Handler) => hooks.set(hook, handler),
    loadSyncedData: async () => {
      reads++;
      return null;
    },
    persistDataSynced: async () => {
      writes++;
    },
  };
  runInNewContext(bundle, { PluginAPI: api, console });
  return {
    hooks,
    menuLabels,
    headerLabels,
    panelButtons,
    navigations: () => navigations,
    writes: () => writes,
    reads: () => reads,
  };
}

test('localized navigation registers one entry, suppresses manifest entry, and does zero background I/O', async () => {
  const manifest = JSON.parse(await readFile('manifest.json', 'utf8'));
  assert.equal(manifest.isSkipMenuEntry, true);
  assert.notEqual(manifest.sidePanel, true);
  for (const [language, label] of [
    ['zh-CN', '日历'],
    ['en', 'Calendar'],
  ]) {
    const f = await fixture(language);
    assert.deepEqual(f.menuLabels, [label]);
    assert.deepEqual(f.headerLabels, [label]);
    assert.equal(f.panelButtons.length, 0);
    assert.equal(f.hooks.size, 0);
    assert.equal(f.navigations(), 0);
    assert.equal(f.writes(), 0);
    assert.equal(f.reads(), 0);
  }
});
