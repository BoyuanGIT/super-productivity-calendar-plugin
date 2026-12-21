import { minuteOfDay } from './dates';
import {
  DEFAULT_SETTINGS,
  type Clock,
  type HostAPI,
  type LayoutBranch,
  type Placement,
  type ResolvedLayout,
  type Settings,
} from './types';

type StorageAPI = Pick<
  HostAPI,
  'persistDataSynced' | 'loadSyncedData' | 'listSyncedDataKeys'
>;
const writerQueues = new Map<string, Promise<unknown>>();

export function dominates(a: Clock, b: Clock): boolean {
  let strictlyGreater = false;
  for (const actor of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if ((a[actor] || 0) < (b[actor] || 0)) return false;
    if ((a[actor] || 0) > (b[actor] || 0)) strictlyGreater = true;
  }
  return strictlyGreater;
}

export function resolveBranches(branches: LayoutBranch[]): ResolvedLayout {
  const heads = branches.filter(
    (branch) =>
      !branches.some((other) => other !== branch && dominates(other.clock, branch.clock)),
  );
  const ordered = heads.toSorted((a, b) => {
    const aManual = a.placement?.mode === 'manual' ? 1 : 0;
    const bManual = b.placement?.mode === 'manual' ? 1 : 0;
    return (
      bManual - aManual || b.writtenAt - a.writtenAt || b.actor.localeCompare(a.actor)
    );
  });
  const distinct = new Set(
    heads.map((branch) =>
      branch.placement
        ? JSON.stringify([
            branch.placement.start,
            branch.placement.end,
            branch.placement.sourceDay,
            branch.placement.sourceTime,
          ])
        : 'clear',
    ),
  );
  return {
    placement: ordered[0]?.placement || null,
    alternatives: ordered,
    conflict: distinct.size > 1,
  };
}

export function validateSettings(value: unknown): Settings {
  const settings = { ...DEFAULT_SETTINGS };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return settings;
  const input = value as Record<string, unknown>;
  for (const key of [
    'weekends',
    'showCompleted',
    'showPreviews',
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
  if (input.gridStyle === 'solid' || input.gridStyle === 'dashed')
    settings.gridStyle = input.gridStyle;
  if (typeof input.gridColor === 'string' && /^#[\da-f]{6}$/i.test(input.gridColor))
    settings.gridColor = input.gridColor;
  if ([15, 20, 30, 45, 60].includes(Number(input.fallbackMinutes)))
    settings.fallbackMinutes = Number(input.fallbackMinutes);
  if (input.weekStart === 0 || input.weekStart === 1)
    settings.weekStart = input.weekStart;
  if (input.overlap === 'steps' || input.overlap === 'columns')
    settings.overlap = input.overlap;
  if (['light', 'dark', 'system'].includes(String(input.theme)))
    settings.theme = input.theme as Settings['theme'];
  if (input.density === 'comfortable' || input.density === 'compact')
    settings.density = input.density;
  if (input.language === 'zh' || input.language === 'en')
    settings.language = input.language;
  return settings;
}

export function parseBranch(raw: string | null): LayoutBranch | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const branch = value as Record<string, unknown>;
    if (
      branch.schema !== 1 ||
      typeof branch.taskId !== 'string' ||
      typeof branch.actor !== 'string' ||
      !Number.isSafeInteger(branch.revision) ||
      Number(branch.revision) < 1 ||
      typeof branch.writtenAt !== 'number' ||
      !Number.isFinite(branch.writtenAt) ||
      !branch.clock ||
      typeof branch.clock !== 'object' ||
      Array.isArray(branch.clock)
    )
      return null;
    const clock: Clock = {};
    for (const [actor, revision] of Object.entries(branch.clock)) {
      if (!Number.isSafeInteger(revision) || Number(revision) < 0) return null;
      clock[actor] = Number(revision);
    }
    if (clock[branch.actor] !== branch.revision) return null;
    let placement: Placement | null = null;
    if (branch.placement !== null) {
      if (
        !branch.placement ||
        typeof branch.placement !== 'object' ||
        Array.isArray(branch.placement)
      )
        return null;
      const p = branch.placement as Record<string, unknown>;
      if (
        typeof p.start !== 'number' ||
        typeof p.end !== 'number' ||
        !Number.isFinite(p.start) ||
        !Number.isFinite(p.end) ||
        p.end <= p.start ||
        !(p.sourceDay === null || typeof p.sourceDay === 'string') ||
        !(p.sourceTime === null || typeof p.sourceTime === 'number') ||
        !['auto', 'manual', 'completed'].includes(String(p.mode))
      )
        return null;
      placement = p as unknown as Placement;
    }
    return {
      schema: 1,
      taskId: branch.taskId,
      actor: branch.actor,
      revision: Number(branch.revision),
      clock,
      writtenAt: branch.writtenAt,
      placement,
    };
  } catch {
    return null;
  }
}

export function getActorId(suffix: string): string {
  const key = 'personal-calendar.actor.v1';
  let id: string | null = null;
  try {
    id = localStorage.getItem(key);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(key, id);
    }
  } catch {
    id = crypto.randomUUID();
  }
  return `${id}:${suffix}`;
}

export class LayoutStore {
  private branches = new Map<string, LayoutBranch>();
  private pending = new Map<string, LayoutBranch>();
  private settingKeys = new Set<string>();
  private listeners = new Set<() => void>();
  settings: Settings = { ...DEFAULT_SETTINGS };

  constructor(
    private api: StorageAPI,
    readonly actor: string,
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  allBranches(): LayoutBranch[] {
    return [...this.branches.values()];
  }

  resolved(): Map<string, ResolvedLayout> {
    const groups = new Map<string, LayoutBranch[]>();
    for (const branch of this.branches.values()) {
      const list = groups.get(branch.taskId) || [];
      list.push(branch);
      groups.set(branch.taskId, list);
    }
    return new Map(
      [...groups].map(([taskId, branches]) => [taskId, resolveBranches(branches)]),
    );
  }

  async load(): Promise<void> {
    if (typeof this.api.listSyncedDataKeys !== 'function')
      throw new Error('This plugin needs Super Productivity 20.3.2 or newer.');
    const keys = [
      ...new Set([
        ...(await this.api.listSyncedDataKeys()),
        ...this.branches.keys(),
        ...this.pending.keys(),
        ...this.settingKeys,
      ]),
    ];
    const loaded = new Map<string, LayoutBranch>();
    const settingKeys = new Set<string>();
    const settings: Record<string, unknown> = {};
    for (let offset = 0; offset < keys.length; offset += 12) {
      await Promise.all(
        keys.slice(offset, offset + 12).map(async (key) => {
          const raw = await this.api.loadSyncedData(key);
          if (key.startsWith('layout:')) {
            const branch = parseBranch(raw);
            if (!branch) return;
            if (key !== this.key(branch.taskId, branch.actor)) return;
            loaded.set(key, branch);
          } else if (key.startsWith('setting:') && raw) {
            try {
              settings[key.slice('setting:'.length)] = JSON.parse(raw);
              settingKeys.add(key);
            } catch {
              // A partial import must not prevent task display.
            }
          }
        }),
      );
    }
    for (const [key, branch] of this.pending) loaded.set(key, branch);
    this.branches = loaded;
    this.settingKeys = settingKeys;
    // An existing explicit language choice remains explicit after the upgrade.
    if ('language' in settings && !('followHostLanguage' in settings))
      settings.followHostLanguage = false;
    this.settings = validateSettings(settings);
    this.emit();
  }

  private key(taskId: string, actor = this.actor): string {
    return `layout:${encodeURIComponent(taskId)}:${encodeURIComponent(actor)}`;
  }

  async write(taskId: string, placement: Placement | null): Promise<LayoutBranch> {
    const queueKey = this.key(taskId);
    const previous = writerQueues.get(queueKey) || Promise.resolve();
    const operation = async () => {
      // Read the durable own branch under the origin-wide lock before allocating a revision.
      const own = parseBranch(await this.api.loadSyncedData(queueKey));
      if (own) this.branches.set(queueKey, own);
      const observed = this.allBranches().filter((branch) => branch.taskId === taskId);
      const clock: Clock = {};
      for (const branch of observed) {
        for (const [actor, revision] of Object.entries(branch.clock))
          clock[actor] = Math.max(clock[actor] || 0, revision);
      }
      const revision = (clock[this.actor] || 0) + 1;
      clock[this.actor] = revision;
      const branch: LayoutBranch = {
        schema: 1,
        taskId,
        actor: this.actor,
        revision,
        clock,
        writtenAt: Date.now(),
        placement,
      };
      const key = this.key(taskId);
      const previousBranch = this.branches.get(key);
      this.branches.set(key, branch);
      this.pending.set(key, branch);
      try {
        await this.api.persistDataSynced(JSON.stringify(branch), key);
      } catch (error) {
        if (previousBranch) this.branches.set(key, previousBranch);
        else this.branches.delete(key);
        throw error;
      } finally {
        this.pending.delete(key);
      }
      this.emit();
      return branch;
    };
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        if (typeof navigator !== 'undefined' && navigator.locks) {
          return await navigator.locks.request(
            `personal-calendar:${queueKey}`,
            operation,
          );
        }
        return await operation();
      });
    writerQueues.set(queueKey, next);
    try {
      return await next;
    } finally {
      if (writerQueues.get(queueKey) === next) writerQueues.delete(queueKey);
    }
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
    this.emit();
  }
}
