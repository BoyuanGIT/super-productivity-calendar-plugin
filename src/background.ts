import { hostLanguage, text } from './core/i18n';
import type { HostAPI } from './types';

declare const PluginAPI: HostAPI;
const api = PluginAPI;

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
