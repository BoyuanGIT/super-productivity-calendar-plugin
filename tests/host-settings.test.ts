import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHostSchedule, withHostSchedule } from '../src/core/host-settings';
import { DEFAULT_SETTINGS } from '../src/types';
import { hostLanguage, text, weekdayLabels } from '../src/core/i18n';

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
  assert.equal(result.workStart, '08:00');
  assert.equal(result.workEnd, '16:00');
  assert.equal(result.lunchStart, '11:00');
  assert.equal(result.lunchEnd, '12:00');
  assert.equal(original.workStart, '06:00');
});

test('disabled work window clears work bounds while lunch can remain independently enabled', () => {
  const disabledAll = withHostSchedule(DEFAULT_SETTINGS, {
    schedule: {
      isWorkStartEndEnabled: false,
      isLunchBreakEnabled: false,
      workStart: '10:00',
      workEnd: '11:00',
      lunchBreakStart: '09:00',
      lunchBreakEnd: '16:00',
    },
  });
  assert.equal(disabledAll.workStart, '');
  assert.equal(disabledAll.workEnd, '');
  assert.equal(disabledAll.lunchStart, '');

  const lunchOnly = withHostSchedule(DEFAULT_SETTINGS, {
    schedule: {
      isWorkStartEndEnabled: false,
      isLunchBreakEnabled: true,
      lunchBreakStart: '12:00',
      lunchBreakEnd: '13:00',
    },
  });
  assert.equal(lunchOnly.workStart, '');
  assert.equal(lunchOnly.lunchStart, '12:00');
  assert.equal(lunchOnly.lunchEnd, '13:00');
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
  assert.equal(text({ language: 'zh' }, 'reopen'), '取消完成');
  assert.equal(text({ language: 'en' }, 'reopen'), 'Mark undone');
});
