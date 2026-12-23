import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atTime, MINUTE } from '../src/dates';
import {
  datedTimeRange,
  endClock,
  shiftedReminder,
  timeRange,
  titleLineCount,
} from '../src/event-times';

test('estimated end formatting uses the interval, including midnight', () => {
  const start = atTime('2026-12-11', '23:30');
  assert.equal(endClock(start, start + 90 * MINUTE), '01:00 (+1)');
  assert.equal(timeRange(start, start + 30 * MINUTE), '23:30 - 00:00 (+1)');
  assert.equal(
    datedTimeRange(start, start + 90 * MINUTE),
    '2026-12-11 23:30 - 2026-12-12 01:00',
  );
});

test('same-day range is concise and does not add a date suffix', () => {
  const start = atTime('2026-12-11', '09:00');
  assert.equal(timeRange(start, start + 30 * MINUTE), '09:00 - 09:30');
  assert.equal(datedTimeRange(start, start + 30 * MINUTE), '09:00 - 09:30');
});

test('end suffix counts calendar days across month and year boundaries', () => {
  const start = atTime('2026-12-31', '23:00');
  assert.equal(endClock(start, atTime('2027-01-02', '01:00')), '01:00 (+2)');
});

test('adaptive title capacity keeps only whole lines after reserving time', () => {
  assert.equal(titleLineCount(150, 15, 17), 7);
  assert.equal(titleLineCount(49, 15, 17), 2);
  assert.equal(titleLineCount(48.5, 15, 17), 1);
  assert.equal(titleLineCount(10, 15, 17), 0);
  assert.equal(titleLineCount(14, 0, 14), 1);
  assert.equal(titleLineCount(150, 15, 0), 0);
});

test('rescheduling shifts reminders by the same offset and skips unchanged or unscheduled tasks', () => {
  const ten = atTime('2026-12-16', '10:00');
  const fifteen = atTime('2026-12-16', '15:00');
  assert.equal(
    shiftedReminder(
      { dueWithTime: ten, dueDay: null, remindAt: ten - 10 * MINUTE },
      fifteen,
      null,
    ),
    fifteen - 10 * MINUTE,
  );
  assert.equal(
    shiftedReminder(
      { dueWithTime: ten, dueDay: null, remindAt: ten - 10 * MINUTE },
      ten,
      null,
    ),
    undefined,
  );
  assert.equal(
    shiftedReminder({ dueWithTime: ten, dueDay: null, remindAt: null }, fifteen, null),
    undefined,
  );
  assert.equal(
    shiftedReminder(
      {
        dueWithTime: null,
        dueDay: '2026-12-16',
        remindAt: atTime('2026-12-16', '09:00'),
      },
      fifteen,
      null,
    ),
    fifteen,
  );
  assert.equal(
    shiftedReminder(
      {
        dueWithTime: null,
        dueDay: '2026-12-16',
        remindAt: atTime('2026-12-16', '09:00'),
      },
      null,
      '2026-12-18',
    ),
    atTime('2026-12-18', '09:00'),
  );
  assert.equal(
    shiftedReminder({ dueWithTime: ten, dueDay: null, remindAt: ten }, null, null),
    undefined,
  );
});
