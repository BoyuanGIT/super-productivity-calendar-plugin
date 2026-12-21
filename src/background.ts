import { addDays, MINUTE } from './dates';
import { buildSchedule, displayDuration, effectiveDay } from './engine';
import { getActorId, LayoutStore } from './storage';
import { withHostSchedule } from './host-settings';
import { hostLanguage, text } from './i18n';
import type { HostAPI, Placement, Task } from './types';

declare const PluginAPI: HostAPI;
const api = PluginAPI;
const store = new LayoutStore(api, getActorId('background'));
let stopped = false;
let refreshQueue: Promise<unknown> = Promise.resolve();

const report = (error: unknown) => {
  api.log.err('Calendar Workspace background request failed', {
    message: error instanceof Error ? error.message : String(error),
  });
};

async function refresh(): Promise<void> {
  if (stopped) return;
  await store.load();
}

function enqueue(operation: () => Promise<void>): void {
  refreshQueue = refreshQueue.catch(report).then(operation).catch(report);
}

async function capture(task: Task, completed: boolean): Promise<void> {
  await store.load();
  if (store.resolved().get(task.id)?.conflict) return;
  const snapshot = await api.getAppState();
  const settings = withHostSchedule(store.settings, snapshot.globalConfig);
  const all = Object.values(snapshot.tasks).map((entry) =>
    entry.id === task.id ? { ...task, isDone: completed ? false : task.isDone } : entry,
  );
  if (!all.some((entry) => entry.id === task.id)) return;
  const map = new Map(all.map((entry) => [entry.id, entry]));
  const day = effectiveDay(task, map);
  if (!day) {
    if (store.resolved().get(task.id)?.placement) await store.write(task.id, null);
    return;
  }
  const old = store.resolved().get(task.id)?.placement;
  let placement: Placement | undefined;
  if (task.dueWithTime) {
    placement = {
      start: task.dueWithTime,
      end: task.dueWithTime + displayDuration(task, settings),
      sourceDay: day,
      sourceTime: task.dueWithTime,
      mode: completed ? 'completed' : 'manual',
    };
  } else if (old?.sourceDay === day && old.sourceTime === null) {
    placement = {
      ...old,
      end:
        old.start +
        (task.timeEstimate > 0
          ? task.timeEstimate
          : old.end - old.start || store.settings.fallbackMinutes * MINUTE),
      mode: completed ? 'completed' : old.mode,
    };
  } else {
    const schedule = buildSchedule(all, store.resolved(), settings, day, addDays(day, 1));
    placement = schedule.proposed.get(task.id);
    if (placement && completed) placement = { ...placement, mode: 'completed' };
  }
  if (placement) {
    const current = (await api.getTasks()).find((entry) => entry.id === task.id);
    if (
      !current ||
      current.dueDay !== task.dueDay ||
      current.dueWithTime !== task.dueWithTime ||
      current.timeEstimate !== task.timeEstimate ||
      current.isDone !== task.isDone
    )
      return;
    await store.write(task.id, placement);
  }
  await refresh();
}

const entryLabel = text(
  { language: hostLanguage(api.getCurrentLanguage?.() || 'zh') },
  'calendar',
);
api.registerHeaderButton({
  label: entryLabel,
  icon: 'calendar_month',
  onClick: () => api.showIndexHtmlAsView(),
});
api.registerMenuEntry({
  label: entryLabel,
  icon: 'calendar_month',
  onClick: () => api.showIndexHtmlAsView(),
});
api.registerHook(api.Hooks.TASK_CREATED, ({ task }) => {
  enqueue(() => capture(task, false));
});
api.registerHook(api.Hooks.TASK_COMPLETE, ({ task }) => {
  enqueue(() => capture(task, true));
});
api.registerHook(api.Hooks.TASK_UPDATE, ({ task, changes }) => {
  if (changes.isDone === true) return;
  enqueue(async () => {
    if ('dueDay' in changes || 'dueWithTime' in changes || 'timeEstimate' in changes)
      await capture(task, false);
    else await refresh();
  });
});
api.registerHook(api.Hooks.TASK_DELETE, (payload) => {
  const { taskId, taskIds } = payload as { taskId?: string; taskIds?: string[] };
  enqueue(async () => {
    await store.load();
    for (const id of taskIds || (taskId ? [taskId] : [])) {
      if (store.resolved().has(id)) await store.write(id, null);
    }
  });
});
api.registerHook(api.Hooks.DATA_CHANGED, () => enqueue(refresh));
api.registerHook(api.Hooks.PERSISTED_DATA_CHANGED, () => enqueue(() => store.load()));
api.registerHook(api.Hooks.DAY_CHANGE, () => {
  enqueue(refresh);
});
api.onReady?.(() => enqueue(refresh));
api.onUnload?.(() => {
  stopped = true;
});
