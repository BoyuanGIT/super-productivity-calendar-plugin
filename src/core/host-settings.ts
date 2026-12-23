import type { Settings } from '../types';

export const INBOX_ID = 'INBOX_PROJECT';
export const TODAY_ID = 'TODAY';

export interface HostSchedule {
  available: boolean;
  workEnabled: boolean;
  lunchEnabled: boolean;
  workStart: string;
  workEnd: string;
  lunchStart: string;
  lunchEnd: string;
}

function clock(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)
    ? value
    : fallback;
}

export function readHostSchedule(config: unknown): HostSchedule {
  const section =
    config && typeof config === 'object' ? Reflect.get(config, 'schedule') : undefined;
  const source = section && typeof section === 'object' ? section : {};
  const workStart = clock(Reflect.get(source, 'workStart'), '09:00');
  const workEnd = clock(Reflect.get(source, 'workEnd'), '17:00');
  const lunchStart = clock(Reflect.get(source, 'lunchBreakStart'), '13:00');
  const lunchEnd = clock(Reflect.get(source, 'lunchBreakEnd'), '14:00');
  return {
    available: !!section && typeof section === 'object',
    workEnabled: Reflect.get(source, 'isWorkStartEndEnabled') !== false,
    lunchEnabled:
      Reflect.get(source, 'isLunchBreakEnabled') === true && lunchEnd > lunchStart,
    workStart: workEnd > workStart ? workStart : '09:00',
    workEnd: workEnd > workStart ? workEnd : '17:00',
    lunchStart,
    lunchEnd,
  };
}

export function withHostSchedule(settings: Settings, config: unknown): Settings {
  const schedule = readHostSchedule(config);
  return {
    ...settings,
    workStart: schedule.workEnabled ? schedule.workStart : '',
    workEnd: schedule.workEnabled ? schedule.workEnd : '',
    lunchStart: schedule.lunchEnabled ? schedule.lunchStart : '',
    lunchEnd: schedule.lunchEnabled ? schedule.lunchEnd : '',
  };
}
