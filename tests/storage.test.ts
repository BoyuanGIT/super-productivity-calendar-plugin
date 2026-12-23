import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SettingsStore, validateSettings } from '../src/core/storage';
import { DEFAULT_SETTINGS, type HostAPI } from '../src/types';

function memoryAPI() {
  const data = new Map<string, string>();
  const readKeys: string[] = [];
  const api = {
    loadSyncedData: async (key = '') => {
      readKeys.push(key);
      return data.get(key) || null;
    },
    listSyncedDataKeys: async (prefix = '') =>
      [...data.keys()].filter((key) => key.startsWith(prefix)),
    persistDataSynced: async (value: string, key = '') => {
      data.set(key, value);
    },
  };
  return {
    api: api as Pick<
      HostAPI,
      'persistDataSynced' | 'loadSyncedData' | 'listSyncedDataKeys'
    >,
    data,
    readKeys,
  };
}

test('settings validation accepts solid, dashed and none grid styles and rejects invalid fields', () => {
  const valid = validateSettings({
    workStart: '08:00',
    workEnd: '17:00',
    lunchStart: '',
    lunchEnd: '',
    snapMinutes: 10,
    gridMinutes: 15,
    gridWidth: 2,
    gridStyle: 'none',
    gridColor: '#12ab34',
    fallbackMinutes: 30,
    weekStart: 0,
    overlap: 'columns',
    density: 'compact',
    language: 'en',
    followHostLanguage: false,
  });
  assert.equal(valid.gridStyle, 'none');
  assert.equal(valid.gridColor, '#12ab34');
  assert.equal(valid.density, 'compact');
  assert.equal(valid.lunchStart, '');

  const invalid = validateSettings({
    workStart: '18:00',
    workEnd: '09:00',
    snapMinutes: 7,
    gridWidth: 99,
    gridStyle: 'dotted',
    gridColor: 'red',
  });
  assert.equal(invalid.workStart, DEFAULT_SETTINGS.workStart);
  assert.equal(invalid.workEnd, DEFAULT_SETTINGS.workEnd);
  assert.equal(invalid.snapMinutes, DEFAULT_SETTINGS.snapMinutes);
  assert.equal(invalid.gridWidth, DEFAULT_SETTINGS.gridWidth);
  assert.equal(invalid.gridStyle, DEFAULT_SETTINGS.gridStyle);
  assert.equal(invalid.gridColor, '');
});

test('SettingsStore loads only setting:* keys and ignores legacy layout:* keys', async () => {
  const mem = memoryAPI();
  mem.data.set('layout:legacy-task:actor', JSON.stringify({ schema: 1 }));
  mem.data.set('setting:density', JSON.stringify('compact'));
  mem.data.set('setting:gridStyle', JSON.stringify('none'));
  mem.data.set('setting:language', JSON.stringify('en'));

  const store = new SettingsStore(mem.api);
  await store.load();
  assert.deepEqual(
    mem.readKeys.filter((key) => key.startsWith('layout:')),
    [],
  );
  assert.equal(store.settings.density, 'compact');
  assert.equal(store.settings.gridStyle, 'none');
  assert.equal(store.settings.language, 'en');
  assert.equal(store.settings.followHostLanguage, false);
});

test('saveSettings writes only changed setting keys', async () => {
  const mem = memoryAPI();
  const store = new SettingsStore(mem.api);
  await store.load();
  await store.saveSettings({
    ...store.settings,
    gridStyle: 'none',
    gridColor: '#8899aa',
  });
  assert.deepEqual([...mem.data.keys()].sort(), [
    'setting:gridColor',
    'setting:gridStyle',
  ]);
  const second = new SettingsStore(mem.api);
  await second.load();
  assert.equal(second.settings.gridStyle, 'none');
  assert.equal(second.settings.gridColor, '#8899aa');
});
