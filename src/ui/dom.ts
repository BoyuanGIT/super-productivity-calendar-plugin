import {
  createIcons,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Plus,
  Search,
  Settings,
  PanelLeft,
  RefreshCw,
  Check,
  Circle,
  CircleCheck,
  X,
  Trash2,
  Play,
  Square,
  ExternalLink,
  CalendarOff,
  Repeat,
  GripVertical,
  Archive,
  TriangleAlert,
  ArrowRight,
  Moon,
  Sun,
  Inbox,
  Tags,
  ListFilter,
  Pencil,
  FolderInput,
  ChevronDown,
  Ellipsis,
  LocateFixed,
  FoldVertical,
  UnfoldVertical,
  RotateCcw,
} from 'lucide';

export function escapeHTML(value: unknown): string {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[character]!,
  );
}

export function icon(name: string): string {
  return `<i data-lucide="${name}" aria-hidden="true"></i>`;
}

export function iconButton(
  action: string,
  name: string,
  label: string,
  extra = '',
): string {
  return `<button type="button" class="icon-button" data-action="${action}" data-tooltip="${escapeHTML(label)}" aria-label="${escapeHTML(
    label,
  )}" ${extra}>${icon(name)}</button>`;
}

export function hydrateIcons(): void {
  createIcons({
    icons: {
      CalendarDays,
      ChevronLeft,
      ChevronRight,
      Plus,
      Search,
      Settings,
      PanelLeft,
      RefreshCw,
      Check,
      Circle,
      CircleCheck,
      X,
      Trash2,
      Play,
      Square,
      ExternalLink,
      CalendarOff,
      Repeat,
      GripVertical,
      Archive,
      TriangleAlert,
      ArrowRight,
      Moon,
      Sun,
      Inbox,
      Tags,
      ListFilter,
      Pencil,
      FolderInput,
      ChevronDown,
      Ellipsis,
      LocateFixed,
      FoldVertical,
      UnfoldVertical,
      RotateCcw,
    },
    attrs: { width: 18, height: 18, 'stroke-width': 1.7 },
  });
}

export function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error(`Missing UI element: ${id}`);
  return value as T;
}

export function validColor(value: unknown, fallback = '#858b92'): string {
  return typeof value === 'string' && CSS.supports('color', value) ? value : fallback;
}
