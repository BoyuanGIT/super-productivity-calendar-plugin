import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atTime, MINUTE } from '../src/core/dates';
import { readHostSchedule } from '../src/core/host-settings';
import {
  boundaryAxisLabels,
  compressedMinutes,
  gridMinute,
  gridTop,
  readRestExpanded,
  saveRestExpanded,
  REST_EXPANDED_KEY,
  transitionLabelMinutes,
} from '../src/core/time-grid';
import type { CalendarItem } from '../src/types';

const day = '2026-12-16';
const end = '2026-12-17';
const schedule = readHostSchedule({
  schedule: {
    workStart: '08:30',
    workEnd: '17:30',
    isLunchBreakEnabled: true,
    lunchBreakStart: '12:00',
    lunchBreakEnd: '13:00',
  },
});
function item(
  start: string,
  finish: string,
  date = day,
  extra: Partial<CalendarItem> = {},
): CalendarItem {
  return {
    id: start,
    start: atTime(date, start),
    end: atTime(date, finish),
    title: 'task',
    projectId: null,
    done: false,
    archived: false,
    preview: false,
    sourceDay: date,
    allDay: false,
    ...extra,
  };
}

test('only empty rest rows and enabled lunch are compressed', () => {
  const slots = compressedMinutes([], schedule, day, end, 30);
  assert.ok(slots.has(0));
  assert.ok(slots.has(480));
  assert.ok(!slots.has(510));
  assert.ok(!slots.has(690));
  assert.ok(slots.has(720));
  assert.ok(slots.has(750));
  assert.ok(!slots.has(780));
  assert.ok(!slots.has(1020));
  assert.ok(slots.has(1050));
});

test('non-whole-hour compression boundaries get axis labels when vertical clearance permits', () => {
  const halfHourSchedule = readHostSchedule({
    schedule: {
      workStart: '08:30',
      workEnd: '17:30',
      isLunchBreakEnabled: true,
      lunchBreakStart: '12:30',
      lunchBreakEnd: '13:30',
    },
  });
  const slots = compressedMinutes([], halfHourSchedule, day, end, 30);
  assert.ok(slots.has(480));
  assert.ok(!slots.has(510));
  assert.ok(!slots.has(720));
  assert.ok(slots.has(750));
  assert.ok(slots.has(780));
  assert.ok(!slots.has(810));
  assert.ok(!slots.has(1020));
  assert.ok(slots.has(1050));

  const comfortableLabels = transitionLabelMinutes(slots, 30, 64);
  assert.deepEqual([...comfortableLabels], [510, 750, 810, 1050]);
  const compactLabels = transitionLabelMinutes(slots, 30, 44);
  assert.deepEqual([...compactLabels], [510, 750, 810, 1050]);

  // Tight 15-minute transition (08:15 is only 8px below 08:00) is skipped to avoid overlap.
  const tightSchedule = readHostSchedule({
    schedule: {
      workStart: '08:15',
      workEnd: '17:30',
      isLunchBreakEnabled: false,
    },
  });
  const tightSlots = compressedMinutes([], tightSchedule, day, end, 15);
  const tightLabels = transitionLabelMinutes(tightSlots, 15, 32);
  assert.ok(!tightLabels.has(495));
  assert.ok(tightLabels.has(1050));
  assert.equal(transitionLabelMinutes(new Set(), 30, 64).size, 0);
  assert.equal(transitionLabelMinutes(slots, 60, 128).size, 0);
});

test('non-grid work boundaries like 17:40 get axis labels when clearance permits', () => {
  const custom = readHostSchedule({
    schedule: {
      isWorkStartEndEnabled: true,
      workStart: '08:30',
      workEnd: '17:40',
      isLunchBreakEnabled: true,
      lunchBreakStart: '12:00',
      lunchBreakEnd: '13:15',
    },
  });
  const rows = Array.from({ length: 48 }, (_, i) => ({
    minute: i * 30,
    top: i * 64,
    height: 64,
  }));
  const labels = boundaryAxisLabels(custom, rows, 30, new Set([510]));
  assert.deepEqual(
    labels.map((entry) => entry.text),
    ['13:15', '17:40'],
  );
  // Boundary only 2 minutes away from 18:00 collides and is skipped.
  const tight = readHostSchedule({
    schedule: {
      isWorkStartEndEnabled: true,
      workStart: '09:00',
      workEnd: '17:58',
      isLunchBreakEnabled: false,
    },
  });
  assert.deepEqual(boundaryAxisLabels(tight, rows, 30, new Set()), []);
});

test('completed, archived and preview occupancy restores the shared range', () => {
  const values = [
    item('07:00', '07:15', day, { done: true }),
    item('12:15', '12:45', day, { archived: true }),
    item('18:00', '19:00', end, { preview: true }),
  ];
  const original = structuredClone(values);
  const slots = compressedMinutes(values, schedule, day, '2026-12-19', 30);
  for (const minute of [420, 720, 750, 1080, 1110]) assert.ok(!slots.has(minute));
  assert.ok(slots.has(390));
  assert.ok(slots.has(450));
  assert.ok(slots.has(1140));
  assert.deepEqual(values, original);
});

test('all-day rows do not fabricate timed occupancy', () => {
  const slots = compressedMinutes(
    [item('00:00', '23:59', day, { allDay: true })],
    schedule,
    day,
    end,
    30,
  );
  assert.ok(slots.has(0));
  assert.ok(slots.has(720));
});

test('cross-day and fractional-minute task ends protect all occupied rows', () => {
  const task = item('23:30', '00:30', day, { end: atTime(end, '00:30') + MINUTE / 2 });
  const slots = compressedMinutes([task], schedule, day, '2026-12-18', 30);
  assert.ok(!slots.has(1410));
  assert.ok(!slots.has(0));
  assert.ok(!slots.has(30));
  assert.ok(slots.has(60));
});

test('coarse slots touching work remain expanded; disabled hours are not invented', () => {
  const slots = compressedMinutes([], schedule, day, end, 60);
  assert.ok(!slots.has(480));
  assert.ok(!slots.has(1020));
  const disabled = { ...schedule, workEnabled: false, lunchEnabled: false };
  assert.equal(compressedMinutes([], disabled, day, end, 30).size, 0);
  assert.equal(
    compressedMinutes([], { ...schedule, available: false }, day, end, 30).size,
    0,
  );
  assert.equal(compressedMinutes([], schedule, day, end, 0).size, 0);
});

test('actual nonuniform rows support reversible time and pixel conversion', () => {
  const rows = [
    { minute: 0, top: 10, height: 16 },
    { minute: 30, top: 26, height: 64 },
    { minute: 60, top: 90, height: 16 },
  ];
  for (const minute of [0, 15, 30, 45, 60, 75, 90]) {
    assert.equal(gridMinute(gridTop(minute, rows, 30), rows, 30), minute);
  }
  assert.equal(gridTop(45, rows, 30), 58);
  assert.equal(gridMinute(-200, rows, 30), 0);
  assert.equal(gridMinute(5000, rows, 30), 90);
  assert.equal(gridTop(0, [], 30), 0);
});

test('rest expansion is a device-local preference with a safe blocked-storage fallback', (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  const entries = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
    },
  });
  assert.equal(readRestExpanded(), false);
  saveRestExpanded(true);
  assert.equal(readRestExpanded(), true);
  assert.deepEqual([...entries], [[REST_EXPANDED_KEY, 'true']]);
  entries.set(REST_EXPANDED_KEY, 'not-a-boolean');
  assert.equal(readRestExpanded(), false);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get: () => {
      throw new Error('blocked');
    },
  });
  assert.equal(readRestExpanded(), false);
  assert.doesNotThrow(() => saveRestExpanded(true));
});
