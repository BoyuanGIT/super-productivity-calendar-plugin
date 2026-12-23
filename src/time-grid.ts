import { atTime, daysBetween, minuteOfDay, parseDay, addDays } from './dates';
import type { HostSchedule } from './host-settings';
import type { CalendarItem } from './types';

export const REST_HEIGHT_RATIO = 0.25;
export const REST_EXPANDED_KEY = 'calendar-workspace:rest-expanded:v1';
export const MIN_LABEL_GAP_PX = 10;

export interface GridRow {
  minute: number;
  top: number;
  height: number;
}

export function readRestExpanded(): boolean {
  try {
    return localStorage.getItem(REST_EXPANDED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveRestExpanded(value: boolean): void {
  try {
    localStorage.setItem(REST_EXPANDED_KEY, String(value));
  } catch {
    // A display preference must not prevent calendar interaction.
  }
}

export function compressedMinutes(
  items: readonly CalendarItem[],
  schedule: HostSchedule,
  startDay: string,
  endDay: string,
  gridMinutes: number,
): Set<number> {
  const result = new Set<number>();
  if (!schedule.available || !Number.isFinite(gridMinutes) || gridMinutes <= 0)
    return result;
  const workStart = schedule.workEnabled ? minuteOfDay(schedule.workStart) : 0;
  const workEnd = schedule.workEnabled ? minuteOfDay(schedule.workEnd) : 1440;
  const lunchStart = minuteOfDay(schedule.lunchStart);
  const lunchEnd = minuteOfDay(schedule.lunchEnd);
  const localMinute = (value: number) => {
    const date = new Date(value);
    return (
      date.getHours() * 60 +
      date.getMinutes() +
      date.getSeconds() / 60 +
      date.getMilliseconds() / 60_000
    );
  };
  const occupied = daysBetween(startDay, endDay).flatMap((day) => {
    const start = atTime(day, '00:00');
    const end = parseDay(addDays(day, 1)).getTime();
    return items
      .filter((item) => !item.allDay && item.start < end && item.end > start)
      .map((item) => ({
        start: item.start <= start ? 0 : localMinute(item.start),
        end: item.end >= end ? 1440 : localMinute(item.end),
      }));
  });
  for (let minute = 0; minute < 1440; minute += gridMinutes) {
    const end = Math.min(1440, minute + gridMinutes);
    const inWork = minute < workEnd && end > workStart;
    const inLunch = schedule.lunchEnabled && minute >= lunchStart && end <= lunchEnd;
    if (
      (!inWork || inLunch) &&
      !occupied.some((item) => item.start < end && item.end > minute)
    )
      result.add(minute);
  }
  return result;
}

export function transitionLabelMinutes(
  compressed: ReadonlySet<number>,
  gridMinutes: number,
  slotHeightPx: number,
): Set<number> {
  const result = new Set<number>();
  if (
    !compressed.size ||
    !Number.isFinite(gridMinutes) ||
    gridMinutes <= 0 ||
    gridMinutes >= 60 ||
    !Number.isFinite(slotHeightPx) ||
    slotHeightPx <= 0
  )
    return result;
  const spanHeight = (from: number, to: number): number => {
    let height = 0;
    for (let m = from; m < to; m += gridMinutes) {
      height += compressed.has(m) ? slotHeightPx * REST_HEIGHT_RATIO : slotHeightPx;
    }
    return height;
  };
  let lastLabelMinute = 0;
  for (let minute = gridMinutes; minute < 1440; minute += gridMinutes) {
    if (minute % 60 === 0) {
      lastLabelMinute = minute;
      continue;
    }
    if (compressed.has(minute - gridMinutes) === compressed.has(minute)) continue;
    const nextHour = Math.min(1440, Math.ceil(minute / 60) * 60);
    if (
      spanHeight(lastLabelMinute, minute) >= MIN_LABEL_GAP_PX &&
      (nextHour >= 1440 || spanHeight(minute, nextHour) >= MIN_LABEL_GAP_PX)
    ) {
      result.add(minute);
      lastLabelMinute = minute;
    }
  }
  return result;
}

export function gridTop(
  minute: number,
  rows: readonly GridRow[],
  interval: number,
): number {
  if (!rows.length || interval <= 0) return 0;
  const bounded = Math.max(0, Math.min(1440, minute));
  const row = rows[Math.min(rows.length - 1, Math.floor(bounded / interval))];
  return (
    row.top + row.height * Math.min(1, Math.max(0, (bounded - row.minute) / interval))
  );
}

export function gridMinute(
  top: number,
  rows: readonly GridRow[],
  interval: number,
): number {
  if (!rows.length || interval <= 0) return 0;
  const row = rows.find((entry) => top < entry.top + entry.height) || rows.at(-1)!;
  const fraction = row.height > 0 ? (top - row.top) / row.height : 0;
  return Math.max(
    0,
    Math.min(1440, row.minute + Math.max(0, Math.min(1, fraction)) * interval),
  );
}
