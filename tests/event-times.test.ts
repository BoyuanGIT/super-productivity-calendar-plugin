import assert from 'node:assert/strict';
import { test } from 'node:test';
import { atTime, MINUTE } from '../src/core/dates';
import {
  datedTimeRange,
  endClock,
  magneticDrop,
  magneticSelection,
  shiftedReminder,
  timeRange,
  titleLineCount,
} from '../src/core/event-times';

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

test('magneticSelection and magneticDrop dock to off-grid neighbor edges like 02:20', () => {
  const peer = {
    start: atTime('2026-12-16', '02:00'),
    end: atTime('2026-12-16', '02:20'),
  };
  const selected = magneticSelection(
    atTime('2026-12-16', '02:15'),
    atTime('2026-12-16', '03:00'),
    [peer],
    15,
  );
  assert.equal(selected.start, atTime('2026-12-16', '02:20'));
  assert.equal(selected.end, atTime('2026-12-16', '03:00'));

  // On-grid neighbor (02:15) does not hijack a deliberate 02:30 selection.
  const onGrid = {
    start: atTime('2026-12-16', '02:00'),
    end: atTime('2026-12-16', '02:15'),
  };
  const kept = magneticSelection(
    atTime('2026-12-16', '02:30'),
    atTime('2026-12-16', '03:00'),
    [onGrid],
    15,
  );
  assert.equal(kept.start, atTime('2026-12-16', '02:30'));

  assert.equal(
    magneticDrop(atTime('2026-12-16', '02:15'), 30 * MINUTE, [peer], 15),
    atTime('2026-12-16', '02:20'),
  );
  const laterPeer = {
    start: atTime('2026-12-16', '03:20'),
    end: atTime('2026-12-16', '04:00'),
  };
  assert.equal(
    magneticDrop(atTime('2026-12-16', '03:00'), 30 * MINUTE, [laterPeer], 15),
    atTime('2026-12-16', '02:50'),
  );
});
