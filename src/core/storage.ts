import { minuteOfDay } from './dates';
import { DEFAULT_SETTINGS, type HostAPI, type Settings } from '../types';

type StorageAPI = Pick<
  HostAPI,
  'persistDataSynced' | 'loadSyncedData' | 'listSyncedDataKeys'
>;

export function validateSettings(value: unknown): Settings {
  const settings = { ...DEFAULT_SETTINGS };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return settings;
  const input = value as Record<string, unknown>;
  for (const key of [
    'showCompleted',
    'showPreviews',
    'weekendRest',
    'restShading',
    'followHostLanguage',
  ] as const) {
    if (typeof input[key] === 'boolean') settings[key] = input[key];
  }
  for (const key of ['workStart', 'workEnd', 'lunchStart', 'lunchEnd'] as const) {
    if (typeof input[key] !== 'string') continue;
    try {
      if (input[key] === '' && key.startsWith('lunch')) {
        settings[key] = '';
      } else {
        minuteOfDay(input[key]);
        settings[key] = input[key];
      }
    } catch {
      // Imported settings are untrusted; missing/invalid values keep runtime defaults.
    }
  }
  if (minuteOfDay(settings.workEnd) <= minuteOfDay(settings.workStart)) {
    settings.workStart = DEFAULT_SETTINGS.workStart;
    settings.workEnd = DEFAULT_SETTINGS.workEnd;
  }
  if ([5, 10, 15, 30, 60].includes(Number(input.snapMinutes)))
    settings.snapMinutes = Number(input.snapMinutes);
  if ([5, 10, 15, 30, 60].includes(Number(input.gridMinutes)))
    settings.gridMinutes = Number(input.gridMinutes);
  if ([1, 2, 3].includes(Number(input.gridWidth)))
    settings.gridWidth = Number(input.gridWidth);
  if (
    input.gridStyle === 'solid' ||
    input.gridStyle === 'dashed' ||
    input.gridStyle === 'none'
  )
    settings.gridStyle = input.gridStyle;
  if (typeof input.gridColor === 'string' && /^#[\da-f]{6}$/i.test(input.gridColor))
    settings.gridColor = input.gridColor;
  if ([15, 20, 30, 45, 60].includes(Number(input.fallbackMinutes)))
    settings.fallbackMinutes = Number(input.fallbackMinutes);
  if (input.weekStart === 0 || input.weekStart === 1)
    settings.weekStart = input.weekStart;
  if (input.overlap === 'steps' || input.overlap === 'columns')
    settings.overlap = input.overlap;
  if (input.density === 'comfortable' || input.density === 'compact')
    settings.density = input.density;
  if (input.language === 'zh' || input.language === 'en')
    settings.language = input.language;
  return settings;
}

export class SettingsStore {
  private settingKeys = new Set<string>();
  settings: Settings = { ...DEFAULT_SETTINGS };

  constructor(private api: StorageAPI) {}

  async load(): Promise<void> {
    if (typeof this.api.listSyncedDataKeys !== 'function')
      throw new Error('This plugin needs Super Productivity 20.3.2 or newer.');
    const keys = [
      ...new Set([
        ...(await this.api.listSyncedDataKeys('setting:')),
        ...this.settingKeys,
      ]),
    ].filter((key) => key.startsWith('setting:'));
    const settingKeys = new Set<string>();
    const settings: Record<string, unknown> = {};
    await Promise.all(
      keys.map(async (key) => {
        const raw = await this.api.loadSyncedData(key);
        if (!raw) return;
        try {
          settings[key.slice('setting:'.length)] = JSON.parse(raw);
          settingKeys.add(key);
        } catch {
          // A partial import must not prevent calendar display.
        }
      }),
    );
    this.settingKeys = settingKeys;
    // An existing explicit language choice remains explicit after the upgrade.
    if ('language' in settings && !('followHostLanguage' in settings))
      settings.followHostLanguage = false;
    this.settings = validateSettings(settings);
  }

  async saveSettings(input: Settings): Promise<void> {
    const next = validateSettings(input);
    for (const key of Object.keys(next) as Array<keyof Settings>) {
      if (next[key] !== this.settings[key]) {
        const settingKey = `setting:${key}`;
        await this.api.persistDataSynced(JSON.stringify(next[key]), settingKey);
        this.settingKeys.add(settingKey);
      }
    }
    this.settings = next;
  }
}
