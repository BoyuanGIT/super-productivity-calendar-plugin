import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { runInNewContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { atTime, MINUTE } from '../src/dates';
import type { LayoutBranch, Task } from '../src/types';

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
  const day = '2026-12-10';
  const task: Task = {
    id: 'task',
    title: 'Private task',
    projectId: null,
    tagIds: [],
    subTaskIds: [],
    created: 1,
    dueDay: day,
    dueWithTime: null,
    timeEstimate: 0,
    timeSpent: 0,
    isDone: false,
  };
  const hooks = new Map<string, Handler>();
  const data = new Map<string, string>();
  const local = new Map<string, string>();
  let writes = 0;
  let reads = 0;
  const errors: unknown[] = [];
  const menuLabels: string[] = [];
  const headerLabels: string[] = [];
  const panelButtons: Array<{ label: string; icon: string; onClick: () => void }> = [];
  let navigations = 0;
  const api = {
    Hooks: {
      TASK_CREATED: 'created',
      TASK_COMPLETE: 'complete',
      TASK_UPDATE: 'update',
      TASK_DELETE: 'delete',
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
    onReady: (fn: () => void) => fn(),
    onUnload: () => {},
    getAppState: async () => ({ tasks: { task: { ...task } } }),
    getTasks: async () => [{ ...task }],
    loadSyncedData: async (key: string) => {
      reads++;
      return data.get(key) || null;
    },
    listSyncedDataKeys: async () => [...data.keys()],
    persistDataSynced: async (value: string, key: string) => {
      data.set(key, value);
      writes++;
    },
    log: { err: (...args: unknown[]) => errors.push(args) },
  };
  runInNewContext(bundle, {
    PluginAPI: api,
    crypto: { randomUUID },
    localStorage: {
      getItem: (key: string) => local.get(key),
      setItem: (key: string, value: string) => local.set(key, value),
    },
    console,
    Date: class extends Date {
      static now() {
        return atTime('2026-12-09', '08:00');
      }
    },
  });
  const wait = async (predicate: () => boolean) => {
    for (let i = 0; i < 100 && !predicate(); i++)
      await new Promise((resolve) => setTimeout(resolve, 2));
    assert.ok(predicate(), 'background work did not reach expected state');
    assert.deepEqual(errors, []);
  };
  const branches = () =>
    [...data.entries()]
      .filter(([key]) => key.startsWith('layout:'))
      .map(([, value]) => JSON.parse(value) as LayoutBranch);
  return {
    day,
    task,
    hooks,
    data,
    wait,
    branches,
    menuLabels,
    headerLabels,
    panelButtons,
    navigations: () => navigations,
    writes: () => writes,
    reads: () => reads,
  };
}

test('localized navigation registers one entry and suppresses the automatic manifest entry', async () => {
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
    assert.equal(f.navigations(), 0);
    assert.equal(f.writes(), 0);
  }
});

test('background uses the injected PluginAPI, saves title-only dated tasks, and freezes completion', async () => {
  const f = await fixture();
  f.hooks.get('created')!({ task: { ...f.task } });
  await f.wait(() => f.writes() === 1);
  const placement = f.branches()[0].placement!;
  assert.equal(placement.end - placement.start, 15 * MINUTE);
  f.task.isDone = true;
  f.hooks.get('complete')!({ task: { ...f.task } });
  await f.wait(() => f.writes() === 2);
  assert.equal(f.branches()[0].placement?.start, placement.start);
  assert.equal(f.task.dueWithTime, null);
  assert.equal(f.task.timeEstimate, 0);
});

test('background respects a fresh view placement instead of stale cached placement', async () => {
  const f = await fixture();
  f.hooks.get('created')!({ task: { ...f.task } });
  await f.wait(() => f.writes() === 1);
  const old = f.branches()[0];
  const newer: LayoutBranch = {
    ...old,
    actor: 'view',
    revision: 1,
    clock: { ...old.clock, view: 1 },
    placement: {
      ...old.placement!,
      start: atTime(f.day, '10:00'),
      end: atTime(f.day, '10:15'),
    },
  };
  f.data.set('layout:task:view', JSON.stringify(newer));
  f.task.isDone = true;
  f.hooks.get('complete')!({ task: { ...f.task } });
  await f.wait(() => f.writes() === 2);
  assert.equal(
    f.branches().find((entry) => entry.actor === old.actor)?.placement?.start,
    newer.placement?.start,
  );
});

test('background reloads layouts on persisted changes only and ignores DATA_CHANGED', async () => {
  const f = await fixture();
  f.hooks.get('created')!({ task: { ...f.task } });
  await f.wait(() => f.writes() === 1);
  const old = f.branches()[0];
  const concurrent: LayoutBranch = {
    ...old,
    actor: 'other',
    revision: 1,
    clock: { other: 1 },
    placement: { ...old.placement!, start: old.placement!.start + MINUTE },
  };
  f.data.set('layout:task:other', JSON.stringify(concurrent));
  assert.equal(f.hooks.has('data'), false);
  const readsBefore = f.reads();
  f.hooks.get('update')!({ task: { ...f.task }, changes: { timeSpent: 60_000 } });
  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(f.reads(), readsBefore);

  f.hooks.get('persisted')!(undefined);
  await f.wait(() => f.reads() > readsBefore);
  f.task.isDone = true;
  f.hooks.get('complete')!({ task: { ...f.task } });
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(f.writes(), 1);
});

test('bulk-delete payload clears each recorded task branch', async () => {
  const f = await fixture();
  f.hooks.get('created')!({ task: { ...f.task } });
  await f.wait(() => f.writes() === 1);
  f.hooks.get('delete')!({ taskIds: ['task'] });
  await f.wait(() => f.writes() === 2);
  assert.equal(f.branches()[0].placement, null);
});
