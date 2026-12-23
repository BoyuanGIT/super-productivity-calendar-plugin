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

export interface Settings {
  workStart: string;
  workEnd: string;
  lunchStart: string;
  lunchEnd: string;
  weekStart: 0 | 1;
  snapMinutes: number;
  gridMinutes: number;
  gridColor: string;
  gridWidth: number;
  gridStyle: 'solid' | 'dashed' | 'none';
  fallbackMinutes: number;
  showCompleted: boolean;
  showPreviews: boolean;
  weekendRest: boolean;
  restShading: boolean;
  overlap: 'steps' | 'columns';
  density: 'comfortable' | 'compact';
  language: 'zh' | 'en';
  followHostLanguage: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  workStart: '09:00',
  workEnd: '18:00',
  lunchStart: '12:00',
  lunchEnd: '13:00',
  weekStart: 1,
  snapMinutes: 15,
  gridMinutes: 30,
  gridColor: '',
  gridWidth: 1,
  gridStyle: 'dashed',
  fallbackMinutes: 15,
  showCompleted: true,
  showPreviews: true,
  weekendRest: false,
  restShading: true,
  overlap: 'steps',
  density: 'comfortable',
  language: 'zh',
  followHostLanguage: true,
};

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
  sourceDay: string;
  allDay: boolean;
  task?: Task;
}

export interface ScheduleResult {
  items: CalendarItem[];
  unplaced: Task[];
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
