import { atTime, clockTime, DAY, dayKey, MINUTE } from './dates';
import type { Interval, Task } from '../types';

function offGrid(timestamp: number, snapMs: number): boolean {
  if (snapMs <= MINUTE) return false;
  const date = new Date(timestamp);
  const ms =
    (date.getHours() * 60 + date.getMinutes()) * MINUTE + date.getSeconds() * 1000;
  return ms % snapMs !== 0;
}

/**
 * Magnetically dock a drag-selection start onto an off-grid neighbor's end
 * (e.g. a 02:00–02:20 task when 15-min snap starts the selection at 02:15).
 */
export function magneticSelection(
  start: number,
  end: number,
  peers: readonly Interval[],
  snapMinutes: number,
): Interval {
  const snapMs = Math.max(1, snapMinutes) * MINUTE;
  let snappedStart = start;
  for (const peer of peers) {
    if (!offGrid(peer.end, snapMs)) continue;
    if (peer.start < start && peer.end > start && peer.end - start < snapMs) {
      if (peer.end > snappedStart) snappedStart = peer.end;
    }
  }
  if (snappedStart === start) return { start, end };
  const nextEnd = end > snappedStart ? end : snappedStart + Math.max(snapMs, end - start);
  return { start: snappedStart, end: nextEnd };
}

/**
 * Magnetically dock a dropped task onto an adjacent off-grid neighbor's edge
 * on the same day without disturbing normal grid-aligned drops.
 */
export function magneticDrop(
  start: number,
  duration: number,
  peers: readonly Interval[],
  snapMinutes: number,
): number {
  const snapMs = Math.max(1, snapMinutes) * MINUTE;
  let best = start;
  let bestDistance = snapMs;
  for (const peer of peers) {
    if (
      offGrid(peer.end, snapMs) &&
      peer.start < start &&
      peer.end > start &&
      peer.end - start < bestDistance
    ) {
      bestDistance = peer.end - start;
      best = peer.end;
    }
    const end = start + duration;
    if (
      offGrid(peer.start, snapMs) &&
      peer.start < end &&
      peer.end > end &&
      end - peer.start < bestDistance
    ) {
      bestDistance = end - peer.start;
      best = peer.start - duration;
    }
  }
  return best;
}

export function shiftedReminder(
  task: Pick<Task, 'dueWithTime' | 'dueDay' | 'remindAt'>,
  nextDueWithTime: number | null | undefined,
  nextDueDay: string | null | undefined,
): number | undefined {
  if (typeof task.remindAt !== 'number' || !Number.isFinite(task.remindAt))
    return undefined;
  if (typeof nextDueWithTime === 'number' && Number.isFinite(nextDueWithTime)) {
    if (typeof task.dueWithTime === 'number' && Number.isFinite(task.dueWithTime)) {
      return nextDueWithTime === task.dueWithTime
        ? undefined
        : task.remindAt + (nextDueWithTime - task.dueWithTime);
    }
    return nextDueWithTime;
  }
  if (nextDueDay) {
    const oldDay =
      typeof task.dueWithTime === 'number' && Number.isFinite(task.dueWithTime)
        ? dayKey(task.dueWithTime)
        : task.dueDay || null;
    if (oldDay && oldDay !== nextDueDay) {
      return task.remindAt + (atTime(nextDueDay, '00:00') - atTime(oldDay, '00:00'));
    }
  }
  return undefined;
}

export function endClock(start: number, end: number): string {
  const calendarDay = (value: number) => {
    const date = new Date(value);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  };
  const days = Math.round((calendarDay(end) - calendarDay(start)) / DAY);
  return `${clockTime(end)}${days > 0 ? ` (+${days})` : ''}`;
}

export function timeRange(start: number, end: number): string {
  return `${clockTime(start)} - ${endClock(start, end)}`;
}

export function datedTimeRange(start: number, end: number): string {
  return dayKey(start) === dayKey(end)
    ? timeRange(start, end)
    : `${dayKey(start)} ${clockTime(start)} - ${dayKey(end)} ${clockTime(end)}`;
}

export function titleLineCount(
  available: number,
  topHeight: number,
  lineHeight: number,
): number {
  return lineHeight > 0
    ? Math.max(0, Math.floor((available - topHeight + 0.1) / lineHeight))
    : 0;
}

// Measure the readable shape segment, not just the full event bounding box.
export function layoutEventTimes(node: HTMLElement): void {
  const label = node.querySelector<HTMLElement>('.event-label');
  const title = node.querySelector<HTMLElement>('.event-title');
  const topline = node.querySelector<HTMLElement>('.event-topline');
  if (!label || !title || !topline) return;
  node.classList.remove('end-at-bottom');
  label.classList.remove('short-label', 'inline-label');
  title.style.removeProperty('-webkit-line-clamp');
  title.style.removeProperty('max-height');
  const box = node.getBoundingClientRect();
  const labelBox = label.getBoundingClientRect();
  let available = Math.min(
    box.bottom - labelBox.top - 4,
    label.style.maxHeight ? parseFloat(label.style.maxHeight) : Infinity,
  );
  const footer = node.querySelector<HTMLElement>('.event-end-time');
  const lineHeight = parseFloat(getComputedStyle(title).lineHeight);
  const topHeight = topline.getBoundingClientRect().height;
  if (footer && box.height >= 80 && Number(footer.dataset.endSpace || 1000) >= 18) {
    node.classList.add('end-at-bottom');
    const bottom = footer.getBoundingClientRect();
    const capacity = Math.min(available, bottom.top - labelBox.top - 3);
    if (
      footer.scrollWidth <= bottom.width + 0.5 &&
      capacity >= topHeight + lineHeight * 2
    )
      available = capacity;
    else node.classList.remove('end-at-bottom');
  }
  label.classList.toggle('short-label', available < topHeight + lineHeight * 2);
  label.classList.toggle('inline-label', available < 28);
  const inline = label.classList.contains('inline-label');
  if (inline)
    available = Math.min(
      available + 4,
      box.bottom - label.getBoundingClientRect().top - 2,
    );
  label.style.maxHeight = `${Math.max(0, available)}px`;
  const actualLineHeight = parseFloat(getComputedStyle(title).lineHeight);
  const lines = titleLineCount(
    available,
    inline ? 0 : topline.getBoundingClientRect().height,
    actualLineHeight,
  );
  title.style.webkitLineClamp = String(Math.max(1, lines));
  title.style.maxHeight = `${(inline ? Math.min(1, lines) : lines) * actualLineHeight}px`;
}
