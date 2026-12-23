import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHostSchedule, withHostSchedule } from '../src/host-settings';
import { workingIntervals } from '../src/engine';
import { atTime, parseDay, addDays } from '../src/dates';
import { DEFAULT_SETTINGS } from '../src/types';
import { hostLanguage, text, weekdayLabels } from '../src/i18n';

const day = '2026-12-10';
test('host work and lunch settings replace the legacy plugin values without mutating them', () => {
  const original = { ...DEFAULT_SETTINGS, workStart: '06:00', workEnd: '22:00' };
  const result = withHostSchedule(original, {
    schedule: {
      isWorkStartEndEnabled: true,
      workStart: '08:00',
      workEnd: '16:00',
      isLunchBreakEnabled: true,
      lunchBreakStart: '11:00',
      lunchBreakEnd: '12:00',
    },
  });
  assert.deepEqual(workingIntervals(day, result), [
    { start: atTime(day, '08:00'), end: atTime(day, '11:00') },
    { start: atTime(day, '12:00'), end: atTime(day, '16:00') },
  ]);
  assert.equal(original.workStart, '06:00');
});
test('disabled work window means the whole day, disabled lunch does not block time', () => {
  const settings = withHostSchedule(DEFAULT_SETTINGS, {
    schedule: {
      isWorkStartEndEnabled: false,
      isLunchBreakEnabled: false,
      workStart: '10:00',
      workEnd: '11:00',
      lunchBreakStart: '09:00',
      lunchBreakEnd: '16:00',
    },
  });
  assert.deepEqual(workingIntervals(day, settings), [
    { start: parseDay(day).getTime(), end: parseDay(addDays(day, 1)).getTime() },
  ]);
});
test('lunch can be independently enabled when the work window is disabled', () => {
  const settings = withHostSchedule(DEFAULT_SETTINGS, {
    schedule: {
      isWorkStartEndEnabled: false,
      isLunchBreakEnabled: true,
      lunchBreakStart: '12:00',
      lunchBreakEnd: '13:00',
    },
  });
  assert.equal(workingIntervals(day, settings).length, 2);
});
test('malformed or missing host configuration has a safe, explicit fallback', () => {
  assert.equal(readHostSchedule(null).available, false);
  const schedule = readHostSchedule({
    schedule: {
      workStart: '25:00',
      workEnd: '00:00',
      isLunchBreakEnabled: true,
      lunchBreakStart: '14:00',
      lunchBreakEnd: '13:00',
    },
  });
  assert.equal(schedule.workStart, '09:00');
  assert.equal(schedule.workEnd, '17:00');
  assert.equal(schedule.lunchEnabled, false);
});
test('weekday labels are independent copies and language follows native Chinese variants', () => {
  const labels = weekdayLabels('zh');
  labels.reverse();
  assert.equal(weekdayLabels('zh')[0], '一');
  assert.equal(hostLanguage('zh-TW'), 'zh');
  assert.equal(hostLanguage('en-US'), 'en');
  assert.equal(text({ language: 'zh' }, 'calendar'), '日历');
});
