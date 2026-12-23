import type {
  PluginAPI,
  PluginAppState,
  PluginTaskRepeatCfg,
  Project,
  Tag,
  Task,
} from '@super-productivity/plugin-api';

export type { Task, Project, Tag, PluginTaskRepeatCfg };
export type HostAPI = PluginAPI;
export type AppSnapshot = PluginAppState;
export type Clock = Record<string, number>;

export interface Settings {
  workStart: string;
  workEnd: string;
  lunchStart: string;
  lunchEnd: string;
  weekends: boolean;
  weekStart: 0 | 1;
  snapMinutes: number;
  gridMinutes: number;
  gridColor: string;
  gridWidth: number;
  gridStyle: 'solid' | 'dashed';
  fallbackMinutes: number;
  showCompleted: boolean;
  showPreviews: boolean;
  overlap: 'steps' | 'columns';
  theme: 'light' | 'dark' | 'system';
  density: 'comfortable' | 'compact';
  language: 'zh' | 'en';
  followHostLanguage: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  workStart: '09:00',
  workEnd: '18:00',
  lunchStart: '12:00',
  lunchEnd: '13:00',
  weekends: false,
  weekStart: 1,
  snapMinutes: 15,
  gridMinutes: 30,
  gridColor: '',
  gridWidth: 1,
  gridStyle: 'dashed',
  fallbackMinutes: 15,
  showCompleted: true,
  showPreviews: true,
  overlap: 'steps',
  theme: 'system',
  density: 'comfortable',
  language: 'zh',
  followHostLanguage: true,
};

export interface Placement {
  start: number;
  end: number;
  sourceDay: string | null;
  sourceTime: number | null;
  mode: 'auto' | 'manual' | 'completed';
}

export interface LayoutBranch {
  schema: 1;
  taskId: string;
  actor: string;
  revision: number;
  clock: Clock;
  writtenAt: number;
  placement: Placement | null;
}

export interface ResolvedLayout {
  placement: Placement | null;
  alternatives: LayoutBranch[];
  conflict: boolean;
}

export interface Interval {
  start: number;
  end: number;
}

export interface CalendarItem extends Interval {
  id: string;
  taskId?: string;
  repeatId?: string;
  title: string;
  projectId: string | null;
  done: boolean;
  archived: boolean;
  preview: boolean;
  automatic: boolean;
  sourceDay: string;
  allDay: boolean;
  conflict: boolean;
  task?: Task;
}

export interface ScheduleResult {
  items: CalendarItem[];
  unplaced: Task[];
  proposed: Map<string, Placement>;
}

export interface StepSegment extends Interval {
  left: number;
  right: number;
}

export interface StepShape {
  id: string;
  lane: number;
  segments: StepSegment[];
}

declare global {
  interface Window {
    PluginAPI?: HostAPI;
    __CALENDAR_DEMO__?: boolean;
    __calendarDebug?: {
      items: () => CalendarItem[];
      getTask: (id: string) => Promise<Task | undefined>;
      layouts: () => LayoutBranch[];
      injectBranch?: (branch: LayoutBranch) => Promise<void>;
      reset?: () => Promise<void>;
      snapshot?: () => Promise<AppSnapshot>;
      updateConfig?: (config: Record<string, unknown>) => Promise<void>;
      selectedTask?: () => string | null;
      mutateTask?: (id: string, updates: Partial<Task>) => Promise<void>;
      addTask?: (input: Parameters<HostAPI['addTask']>[0]) => Promise<string>;
      syncReads?: () => number;
    };
  }
}
