# 日历 · Calendar for Super Productivity

An independent calendar workspace plugin for [Super Productivity](https://super-productivity.com) (requires `v20.3.2` or newer).

Super Productivity 独立日历插件，支持桌面端与 Android 移动端。

## Features / 主要特性

- **Day, 3-Day, Week & Month Views / 多视图切换**：桌面端支持日、周、月视图并本机记住视图偏好；手机端默认日视图，提供日、3 天、周、月菜单切换、顶部可滑周日期条及主体左右横滑翻页。
- **Completed Task Retention / 保留已完成任务位置**：自动记录无具体时刻任务的显示位置，任务完成后仍保留在日历原位，不修改原生任务模型、完成或计时逻辑。
- **Compact Empty Rest Hours / 空白休息时段压缩**：读取原软件的工作起止与午休设置，按整小时压缩空闲休息时段（有任务时自动展开），保持每小时内半点虚线居中对齐，支持一键展开/折叠。
- **Native Projects, Tags & Actions / 原生项目与标签**：沿用 SP 原生项目配色、标签与收件箱；支持拖拽改期、上下边实时吸附时长提示、右键菜单与原生任务详情入口。
- **Bilingual UI / 中英文界面**：跟随原软件语言或手动切换中文 / English，自适应浅色与深色主题。

## Installation / 安装方式

**English:**

1. Download `calendar-workspace-x.y.z.zip` from the [Releases](../../releases) page.
2. Open Super Productivity → **Settings → Plugins → Community → Install from file** and select the downloaded ZIP.
3. Updating only requires importing a newer ZIP; no need to uninstall first.

**中文：**

1. 从 [Releases](../../releases) 页面下载最新版 `calendar-workspace-x.y.z.zip`。
2. 在 Super Productivity 中打开 **设置 → 插件 → 社区 → 从文件安装**，选择下载的 ZIP。
3. 升级时直接导入新版 ZIP 覆盖更新即可，无需先卸载。

## Build from Source / 从源码构建

Requires Node.js 20+.

```bash
npm ci
npm run build
```

The installable plugin package is generated at `dist/calendar-workspace-<version>.zip`, along with its SHA-256 checksum in `dist/SHA256.txt`.

To run the local isolated demo preview (demo data only, port `4387`):

```bash
npm run dev
```

## License

MIT
