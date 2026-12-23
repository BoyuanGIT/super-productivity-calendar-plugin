import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dominates,
  LayoutStore,
  parseBranch,
  resolveBranches,
  validateSettings,
} from '../src/storage';
import {
  DEFAULT_SETTINGS,
  type HostAPI,
  type LayoutBranch,
  type Placement,
} from '../src/types';
const placement: Placement = {
  start: 1,
  end: 900001,
  sourceDay: '2026-12-09',
  sourceTime: null,
  mode: 'auto',
};
const branch = (
  actor: string,
  clock: Record<string, number>,
  updates: Partial<LayoutBranch> = {},
): LayoutBranch => ({
  schema: 1,
  taskId: 'task',
  actor,
  revision: clock[actor],
  clock,
  writtenAt: 1,
  placement,
  ...updates,
});
function memoryAPI() {
  const data = new Map<string, string>();
  let fail = false;
  const api = {
    loadSyncedData: async (key = '') => data.get(key) || null,
    listSyncedDataKeys: async () => [...data.keys()],
    persistDataSynced: async (value: string, key = '') => {
      if (fail) throw new Error('Disk write failed');
      data.set(key, value);
    },
  };
  return {
    api: api as Pick<
      HostAPI,
      'persistDataSynced' | 'loadSyncedData' | 'listSyncedDataKeys'
    >,
    data,
    fail: () => (fail = true),
  };
}
test('dominance respects unknown actors and equal vectors', () => {
  assert.equal(dominates({ a: 2, b: 1 }, { a: 1 }), true);
  assert.equal(dominates({ a: 1 }, { b: 1 }), false);
  assert.equal(dominates({ a: 1 }, { a: 1 }), false);
});
test('concurrent alternatives survive in independent keys', () => {
  const a = branch('a', { a: 1 });
  const b = branch(
    'b',
    { b: 1 },
    { placement: { ...placement, start: 20, end: 1000020 } },
  );
  const result = resolveBranches([a, b]);
  assert.equal(result.alternatives.length, 2);
  assert.equal(result.conflict, true);
});
test('identical concurrent placements do not show a false conflict', () => {
  assert.equal(
    resolveBranches([branch('a', { a: 1 }), branch('b', { b: 1 })]).conflict,
    false,
  );
});
test('explicit resolution observes all alternative revisions', () => {
  const a = branch('a', { a: 1 });
  const b = branch('b', { b: 1 });
  const resolved = branch('c', { a: 1, b: 1, c: 1 });
  assert.deepEqual(resolveBranches([a, b, resolved]).alternatives, [resolved]);
});
test('clear marker participates in conflicts and later dominance', () => {
  const clear = branch('b', { b: 1 }, { placement: null });
  assert.equal(resolveBranches([branch('a', { a: 1 }), clear]).conflict, true);
  assert.equal(
    resolveBranches([branch('a', { a: 2, b: 1 }, { placement: null }), clear]).placement,
    null,
  );
});
test('untrusted branch validation rejects malformed and nonpositive intervals', () => {
  assert.equal(parseBranch('{'), null);
  assert.equal(
    parseBranch(JSON.stringify({ ...branch('a', { a: 1 }), revision: 2 })),
    null,
  );
  assert.equal(
    parseBranch(
      JSON.stringify({ ...branch('a', { a: 1 }), placement: { ...placement, end: 0 } }),
    ),
    null,
  );
  assert.deepEqual(
    parseBranch(JSON.stringify(branch('a', { a: 1 }))),
    branch('a', { a: 1 }),
  );
});
test('runtime defaults survive partial imported settings', () => {
  assert.deepEqual(validateSettings(null), DEFAULT_SETTINGS);
  const s = validateSettings({
    workStart: '25:00',
    workEnd: '02:00',
    fallbackMinutes: 0,
    showCompleted: false,
  });
  assert.equal(s.workStart, '09:00');
  assert.equal(s.workEnd, '18:00');
  assert.equal(s.fallbackMinutes, 15);
  assert.equal(s.showCompleted, false);
});
test('per-task write queue serializes rapid local edits', async () => {
  const memory = memoryAPI();
  const store = new LayoutStore(memory.api, 'a');
  await Promise.all(Array.from({ length: 12 }, () => store.write('task', placement)));
  assert.equal(store.allBranches().length, 1);
  assert.equal(store.allBranches()[0].revision, 12);
});
test('storage write failure rolls back local optimistic state', async () => {
  const memory = memoryAPI();
  const store = new LayoutStore(memory.api, 'a');
  await store.write('task', placement);
  memory.fail();
  await assert.rejects(
    store.write('task', { ...placement, start: 2 }),
    /Disk write failed/,
  );
  assert.equal(store.allBranches()[0].revision, 1);
});
test('enumeration discovers remote branches with arbitrary task ids', async () => {
  const memory = memoryAPI();
  const a = new LayoutStore(memory.api, 'actor:a');
  await a.write('task:/x', placement);
  const b = new LayoutStore(memory.api, 'actor:b');
  await b.load();
  assert.equal(b.resolved().get('task:/x')?.placement?.start, 1);
  await b.write('task:/x', { ...placement, start: 2 });
  await a.load();
  assert.equal(a.resolved().get('task:/x')?.conflict, false);
  assert.equal(a.resolved().get('task:/x')?.placement?.start, 2);
});
test('settings have independent keys instead of an entire-calendar blob', async () => {
  const memory = memoryAPI();
  const store = new LayoutStore(memory.api, 'a');
  await store.saveSettings({ ...store.settings, theme: 'dark', workEnd: '19:00' });
  assert.deepEqual([...memory.data.keys()].sort(), ['setting:theme', 'setting:workEnd']);
});
test('two instances with the same actor allocate serialized durable revisions', async () => {
  const memory = memoryAPI();
  const a = new LayoutStore(memory.api, 'same-actor');
  const b = new LayoutStore(memory.api, 'same-actor');
  await Promise.all([
    a.write('task', placement),
    b.write('task', { ...placement, start: 2 }),
  ]);
  await a.load();
  assert.equal(a.allBranches()[0].revision, 2);
  assert.equal(a.allBranches()[0].placement?.start, 2);
});
test('an empty restored state removes stale cached branches', async () => {
  const memory = memoryAPI();
  const store = new LayoutStore(memory.api, 'a');
  await store.write('task', placement);
  memory.data.clear();
  await store.load();
  assert.equal(store.resolved().size, 0);
});
test('restoring an older revision replaces the cached newer revision', async () => {
  const memory = memoryAPI();
  const store = new LayoutStore(memory.api, 'a');
  await store.write('task', placement);
  const old = [...memory.data.entries()][0];
  await store.write('task', { ...placement, start: 2 });
  memory.data.set(...old);
  await store.load();
  assert.equal(store.allBranches()[0].revision, 1);
  assert.equal(store.allBranches()[0].placement?.start, 1);
});
test('grid preferences are validated independently of drag snapping', () => {
  const settings = validateSettings({
    gridMinutes: 60,
    snapMinutes: 5,
    gridWidth: 2,
    gridStyle: 'solid',
    gridColor: '#aabbcc',
  });
  assert.equal(settings.gridMinutes, 60);
  assert.equal(settings.snapMinutes, 5);
  assert.equal(settings.gridWidth, 2);
  assert.equal(settings.gridColor, '#aabbcc');
  const invalid = validateSettings({
    gridWidth: 99,
    gridColor: 'url(secret)',
    gridStyle: 'hidden',
  });
  assert.equal(invalid.gridColor, '');
  assert.equal(invalid.gridWidth, 1);
});
test('an explicit legacy language choice does not become follow-host during upgrade', async () => {
  const memory = memoryAPI();
  memory.data.set('setting:language', '"en"');
  const store = new LayoutStore(memory.api, 'a');
  await store.load();
  assert.equal(store.settings.followHostLanguage, false);
  assert.equal(store.settings.language, 'en');
});
