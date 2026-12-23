import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  readViewMode,
  saveViewMode,
  scrollStartMinutes,
  VIEW_MODE_KEY,
  MOBILE_VIEW_MODE_KEY,
} from '../src/core/view-state';

test('local memory stores only valid view modes under one namespaced key', (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
  });
  assert.equal(readViewMode(), 'timeGridWeek');
  for (const mode of ['timeGridDay', 'timeGridWeek', 'dayGridMonth']) {
    saveViewMode(mode);
    assert.equal(readViewMode(), mode);
  }
  saveViewMode('2026-12-11');
  assert.equal(readViewMode(), 'dayGridMonth');
  assert.deepEqual([...values.keys()], [VIEW_MODE_KEY]);
  values.set(VIEW_MODE_KEY, '{"date":"2026-12-01"}');
  assert.equal(readViewMode(), 'timeGridWeek');
});

test('mobile defaults to day and stores its mode independently of desktop', (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    },
  });
  assert.equal(readViewMode(true), 'timeGridDay');
  saveViewMode('timeGridThreeDay', true);
  saveViewMode('dayGridMonth');
  assert.equal(readViewMode(true), 'timeGridThreeDay');
  assert.equal(readViewMode(), 'dayGridMonth');
  assert.equal(values.get(MOBILE_VIEW_MODE_KEY), 'timeGridThreeDay');
  assert.equal(values.get(VIEW_MODE_KEY), 'dayGridMonth');
});

test('unavailable local storage safely falls back and does not block writes', (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get: () => {
      throw new Error('Storage denied');
    },
  });
  assert.equal(readViewMode(), 'timeGridWeek');
  assert.equal(readViewMode(true), 'timeGridDay');
  assert.doesNotThrow(() => saveViewMode('timeGridDay'));
});

test('current-time positioning uses viewport and density with midnight bounds', () => {
  assert.equal(scrollStartMinutes(1020, 768, 64 / 30), 900);
  assert.equal(scrollStartMinutes(540, 660, 44 / 30), 390);
  assert.equal(scrollStartMinutes(30, 768, 64 / 30), 0);
  assert.equal(scrollStartMinutes(1439, 768, 64 / 30), 1319);
  assert.equal(scrollStartMinutes(540, 0, 0), 540);
});
