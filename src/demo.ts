import { PluginHooks } from '@super-productivity/plugin-api';
import { addDays, atTime, dayKey, MINUTE, parseDay } from './dates';
import { INBOX_ID } from './host-settings';
import type {
  AppSnapshot,
  HostAPI,
  LayoutBranch,
  PluginTaskRepeatCfg,
  Task,
  Project,
  Tag,
} from './types';

const KEY = 'calendar-workspace.demo.v1';
type Handler = (payload: unknown) => unknown;
interface DemoData {
  tasks: Task[];
  archived: Task[];
  configs: PluginTaskRepeatCfg[];
  storage: Record<string, string>;
  projects: Project[];
  tags: Tag[];
  globalConfig: Record<string, unknown>;
}

function demoProjects(): Project[] {
  return [
    [INBOX_ID, 'Inbox', '#90bba5'],
    ['work', '工作', '#278773'],
    ['design', '设计', '#537fc5'],
    ['personal', '生活与阅读', '#b77639'],
  ].map(([id, title, color]) => ({
    id,
    title,
    theme: { primary: color },
    taskIds: [],
    backlogTaskIds: [],
    noteIds: [],
    advancedCfg: {},
  }));
}

function demoTags(): Tag[] {
  return [
    {
      id: 'focus',
      title: '专注',
      color: '#cf6b78',
      created: 1,
      taskIds: [],
      theme: {},
      advancedCfg: {},
    },
    {
      id: 'reading',
      title: '阅读',
      color: '#43959a',
      created: 1,
      taskIds: [],
      theme: {},
      advancedCfg: {},
    },
  ];
}

function demoConfig(): Record<string, unknown> {
  return {
    tasks: { defaultProjectId: INBOX_ID },
    schedule: {
      isWorkStartEndEnabled: true,
      workStart: '09:00',
      workEnd: '17:00',
      isLunchBreakEnabled: true,
      lunchBreakStart: '12:00',
      lunchBreakEnd: '13:00',
    },
  };
}

function seed(): DemoData {
  const today = dayKey(Date.now());
  const weekday = parseDay(today).getDay();
  const monday = addDays(today, -(weekday === 0 ? 6 : weekday - 1));
  const task = (
    id: string,
    title: string,
    day: string | null,
    time: string | null,
    minutes: number,
    projectId = 'work',
    isDone = false,
  ): Task => ({
    id,
    title,
    notes: '',
    created: atTime(today, '07:00') + Number(id.replace(/\D/g, '') || 1) * 1000,
    projectId,
    isDone,
    dueDay: time ? null : day,
    dueWithTime: day && time ? atTime(day, time) : null,
    timeEstimate: minutes * MINUTE,
    timeSpent: 0,
    subTaskIds: [],
    tagIds: [],
  });
  const tasks = [
    task('demo-1', '整理本周计划', monday, '09:00', 60),
    task('demo-2', '产品设计评审', monday, '09:30', 60),
    task('demo-3', '推进项目方案', monday, '11:00', 90),
    task('demo-4', '阅读与笔记', monday, '15:00', 60, 'personal'),
    task('demo-5', '整理调研资料', addDays(monday, 1), '09:00', 90),
    task('demo-6', '团队沟通', addDays(monday, 1), '11:00', 45),
    task('demo-7', '完成设计稿', addDays(monday, 1), '14:00', 90, 'design', true),
    task('demo-8', '专注：方案整理', today, '09:00', 90),
    task('demo-9', '讨论交互细节', today, '09:45', 75, 'design'),
    task('demo-10', '检查待办清单', today, '11:30', 0, 'personal', true),
    task('demo-11', '准备演示材料', today, '14:00', 60),
    task('demo-12', '项目进度确认', today, '14:30', 60, 'design'),
    task('demo-13', '整理阅读心得', today, '16:00', 45, 'personal'),
    task('demo-14', '完善视觉方案', addDays(monday, 3), '09:30', 120, 'design'),
    task('demo-15', '提交阶段成果', addDays(monday, 4), '10:00', 60),
    task('demo-16', '本周回顾', addDays(monday, 4), '15:00', 45, 'personal'),
    task('demo-17', '回复邮件', null, null, 0, INBOX_ID),
    task('demo-18', '整理书单', null, null, 30, 'personal'),
    task('demo-19', '看看新想法', null, null, 0, 'design'),
    task('demo-20', '今天新增的任务', today, null, 0),
    task('demo-21', '完成：未安排具体时间', today, null, 0, 'personal', true),
  ];
  for (const entry of tasks)
    entry.tagIds = ['demo-4', 'demo-13'].includes(entry.id)
      ? ['reading']
      : ['demo-8', 'demo-9', 'demo-11'].includes(entry.id)
        ? ['focus']
        : [];
  const configs: PluginTaskRepeatCfg[] = [
    {
      id: 'repeat-daily',
      projectId: 'personal',
      title: '晨间阅读',
      tagIds: [],
      isPaused: false,
      repeatCycle: 'DAILY',
      repeatEvery: 1,
      quickSetting: 'DAILY',
      startDate: monday,
      startTime: '08:30',
      defaultEstimate: 30 * MINUTE,
      lastTaskCreationDay: today,
    },
  ];
  const placement: LayoutBranch = {
    schema: 1,
    taskId: 'demo-20',
    actor: 'demo-seed',
    revision: 1,
    clock: { 'demo-seed': 1 },
    writtenAt: Date.now(),
    placement: {
      start: atTime(today, '10:45'),
      end: atTime(today, '11:00'),
      sourceDay: today,
      sourceTime: null,
      mode: 'auto',
    },
  };
  return {
    tasks,
    archived: [
      task('archive-1', '归档：整理资料', addDays(today, -2), '16:00', 30, 'work', true),
    ],
    configs,
    projects: demoProjects(),
    tags: demoTags(),
    globalConfig: demoConfig(),
    storage: {
      [`layout:demo-20:${encodeURIComponent('demo-seed')}`]: JSON.stringify(placement),
    },
  };
}

export function createDemoAPI(): HostAPI {
  let data: DemoData;
  try {
    const saved = localStorage.getItem(KEY);
    data = saved ? JSON.parse(saved) : seed();
  } catch {
    data = seed();
  }
  data.projects ??= demoProjects();
  data.tags ??= demoTags();
  data.globalConfig ??= demoConfig();
  const hooks = new Map<string, Set<Handler>>();
  let currentTask: Task | null = null;
  let syncReads = 0;
  const save = () => localStorage.setItem(KEY, JSON.stringify(data));
  const emit = (hook: string, payload?: unknown) => {
    for (const handler of hooks.get(hook) || []) queueMicrotask(() => handler(payload));
  };
  const changed = () => {
    save();
    emit(PluginHooks.DATA_CHANGED);
  };
  const snapshot = (): AppSnapshot => ({
    tasks: Object.fromEntries(data.tasks.map((task) => [task.id, structuredClone(task)])),
    projects: Object.fromEntries(
      data.projects.map((project) => [project.id, structuredClone(project)]),
    ),
    tags: Object.fromEntries(data.tags.map((tag) => [tag.id, structuredClone(tag)])),
    notes: {},
    taskRepeatCfgs: Object.fromEntries(
      data.configs.map((config) => [config.id, structuredClone(config)]),
    ),
    simpleCounters: {},
    globalConfig: structuredClone(data.globalConfig),
  });
  const api = {
    Hooks: PluginHooks,
    getCurrentLanguage: () => 'zh',
    registerHook(hook: string, handler: Handler) {
      const set = hooks.get(hook) || new Set();
      set.add(handler);
      hooks.set(hook, set);
    },
    getAppState: async () => snapshot(),
    getTasks: async () => structuredClone(data.tasks),
    getArchivedTasks: async () => structuredClone(data.archived),
    getAllProjects: async () => structuredClone(data.projects),
    getAllTags: async () => structuredClone(data.tags),
    async addProject(input: Partial<Project>) {
      const id = crypto.randomUUID();
      data.projects.push({
        id,
        title: input.title || '',
        theme: { primary: '#90bba5' },
        taskIds: [],
        backlogTaskIds: [],
        noteIds: [],
        advancedCfg: {},
        ...input,
      });
      changed();
      return id;
    },
    async updateProject(id: string, updates: Partial<Project>) {
      const project = data.projects.find((entry) => entry.id === id);
      if (!project) throw new Error('Project not found');
      Object.assign(project, updates);
      changed();
    },
    async addTag(input: Partial<Tag>) {
      const id = crypto.randomUUID();
      data.tags.push({
        id,
        title: input.title || '',
        created: Date.now(),
        color: '#858b92',
        taskIds: [],
        theme: {},
        advancedCfg: {},
        ...input,
      });
      changed();
      return id;
    },
    getDayContext: async () => ({
      todayStr: dayKey(Date.now()),
      startOfNextDayDiffMs: 0,
    }),
    async addTask(input: Partial<Task>) {
      const id = crypto.randomUUID();
      const task: Task = {
        id,
        title: input.title || '',
        notes: input.notes || '',
        created: Date.now(),
        projectId: input.projectId || INBOX_ID,
        tagIds: input.tagIds || [],
        subTaskIds: [],
        parentId: input.parentId || null,
        timeEstimate: input.timeEstimate || 0,
        timeSpent: 0,
        isDone: false,
        dueDay: input.dueDay || null,
        dueWithTime: null,
      };
      data.tasks.push(task);
      changed();
      emit(PluginHooks.TASK_CREATED, { taskId: id, task: structuredClone(task) });
      return id;
    },
    async updateTask(id: string, updates: Partial<Task>) {
      const task = data.tasks.find((entry) => entry.id === id);
      if (!task) throw new Error('Task not found');
      if (updates.projectId !== undefined && task.parentId) {
        throw new Error(
          'Subtasks cannot be moved directly. Move the parent task instead.',
        );
      }
      Object.assign(task, updates);
      if (updates.dueWithTime) task.dueDay = null;
      else if (updates.dueDay) task.dueWithTime = null;
      if (updates.isDone === true) task.doneOn = Date.now();
      if (updates.isDone === false) task.doneOn = null;
      changed();
      const payload = { taskId: id, task: structuredClone(task), changes: updates };
      emit(PluginHooks.TASK_UPDATE, payload);
      if (updates.isDone === true) emit(PluginHooks.TASK_COMPLETE, payload);
    },
    async deleteTask(id: string) {
      data.tasks = data.tasks.filter((task) => task.id !== id);
      changed();
      emit(PluginHooks.TASK_DELETE, { taskId: id });
    },
    async selectTask(_id: string) {},
    async startTracking(id: string) {
      const task = data.tasks.find((entry) => entry.id === id);
      if (!task || task.isDone) throw new Error('Task cannot be tracked');
      const previous = currentTask;
      currentTask = task;
      emit(PluginHooks.CURRENT_TASK_CHANGE, { current: task, previous });
    },
    async stopTracking() {
      const previous = currentTask;
      currentTask = null;
      emit(PluginHooks.CURRENT_TASK_CHANGE, { current: null, previous });
    },
    async persistDataSynced(value: string, key = '') {
      data.storage[key] = value;
      save();
      emit(PluginHooks.PERSISTED_DATA_CHANGED);
    },
    loadSyncedData: async (key = '') => {
      syncReads++;
      return data.storage[key] || null;
    },
    listSyncedDataKeys: async (prefix = '') =>
      Object.keys(data.storage)
        .filter((key) => key.startsWith(prefix))
        .sort(),
    async triggerSync() {
      emit(PluginHooks.PERSISTED_DATA_CHANGED);
    },
    async addTaskRepeatCfg(taskId: string, schedule: Record<string, unknown>) {
      const task = data.tasks.find((entry) => entry.id === taskId);
      if (!task) throw new Error('Task not found');
      const id = crypto.randomUUID();
      const config: PluginTaskRepeatCfg = {
        id,
        projectId: task.projectId,
        title: task.title,
        tagIds: task.tagIds,
        isPaused: false,
        repeatCycle: 'DAILY',
        repeatEvery: 1,
        startDate:
          task.dueDay ||
          (task.dueWithTime ? dayKey(task.dueWithTime) : dayKey(Date.now())),
        defaultEstimate: task.timeEstimate,
        lastTaskCreationDay: dayKey(Date.now()),
        ...schedule,
      };
      const preset = schedule.quickSetting;
      const weekdays = [
        'monday',
        'tuesday',
        'wednesday',
        'thursday',
        'friday',
        'saturday',
        'sunday',
      ] as const;
      if (preset === 'MONDAY_TO_FRIDAY') {
        config.repeatCycle = 'WEEKLY';
        weekdays.forEach((key, index) => (config[key] = index < 5));
      }
      if (preset === 'WEEKLY_CURRENT_WEEKDAY') {
        config.repeatCycle = 'WEEKLY';
        const weekday = (parseDay(config.startDate!).getDay() + 6) % 7;
        weekdays.forEach((key, index) => (config[key] = index === weekday));
      }
      if (preset === 'MONTHLY_CURRENT_DATE') config.repeatCycle = 'MONTHLY';
      if (preset === 'YEARLY_CURRENT_DATE') config.repeatCycle = 'YEARLY';
      data.configs.push(config);
      task.repeatCfgId = id;
      changed();
      return id;
    },
    async updateTaskRepeatCfg(id: string, updates: Record<string, unknown>) {
      const config = data.configs.find((entry) => entry.id === id);
      if (!config) throw new Error('Series not found');
      Object.assign(config, updates);
      changed();
    },
    __injectBranch: async (branch: LayoutBranch) => {
      data.storage[
        `layout:${encodeURIComponent(branch.taskId)}:${encodeURIComponent(branch.actor)}`
      ] = JSON.stringify(branch);
      save();
      emit(PluginHooks.PERSISTED_DATA_CHANGED);
    },
    __reset: async () => {
      data = seed();
      changed();
      emit(PluginHooks.PERSISTED_DATA_CHANGED);
    },
    __updateConfig: async (config: Record<string, unknown>) => {
      data.globalConfig = { ...data.globalConfig, ...config };
      changed();
    },
    __syncReads: () => syncReads,
  };
  save();
  return api as unknown as HostAPI;
}
