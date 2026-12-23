# Calendar · 日历

A calendar plugin for [Super Productivity](https://super-productivity.com) (`v20.3.2`+), supporting desktop and mobile.

Super Productivity 日历插件，支持桌面端与移动端。

## Features / 功能

- Day, 3-day, week, and month views / 日、3 天、周、月视图
- Drag to schedule, resize duration, and edit tasks directly on the calendar / 拖拽排期、拉伸调整时长、在日历内直接新建与编辑任务
- Filter tasks by project, tag, or search / 按项目、标签与关键词筛选任务
- Keep completed tasks visible on the calendar / 在日历中保留已完成任务
- Compact empty rest hours with one-click expand/collapse / 自动压缩空白休息时段，支持一键展开或折叠
- Light/dark themes and Chinese/English UI / 浅色与深色主题，中英文界面

## Installation / 安装

**English**

1. Download the latest `calendar-workspace-*.zip` from [Releases](../../releases).
2. In Super Productivity, go to **Settings → Plugins → Community → Install from file** and select the ZIP.

**中文**

1. 在 [Releases](../../releases) 下载最新 `calendar-workspace-*.zip`。
2. 打开 Super Productivity 的 **设置 → 插件 → 社区 → 从文件安装**，导入下载的 ZIP（更新时直接覆盖导入，无需卸载）。

## Development / 构建与测试

Requires Node.js 20+.

```bash
npm ci
npm run build
npm test
npm run dev
```

## License

MIT
