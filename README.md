<p align="center">
  <img src="assets/icon.png" alt="Desktop Widget Panel" width="128" />
</p>

# Desktop Widget Panel / 桌面小组件面板

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Electron](https://img.shields.io/badge/Electron-28-47848F.svg)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB.svg)](https://reactjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6.svg)](https://www.typescriptlang.org/)

Windows 桌面磁贴面板程序，基于 Electron + React + TypeScript 构建。支持可拖拽调整的磁贴网格布局、多种内置组件、任务自动化、跨磁贴联动，以及插件扩展系统。

## 功能特性

- 24 列网格布局，磁贴可自由拖拽和调整大小
- 多显示器支持，系统托盘管理
- 全局快捷键 `Ctrl+Shift+D` 切换面板置顶，面板边缘可通过鼠标拖动以控制大小
- 7 种内置磁贴 + 插件扩展系统
- 右键菜单配置每个磁贴的样式和功能
- 全局面板设置（背景模式、网格样式、背景图片）
- 数据自动持久化到本地 JSON 文件

## 安装与运行

```bash
# 安装依赖
npm install

# 开发模式（Vite + Electron 并行），运行后直接启动程序
npm run dev

# 或单独启动vite，便于构建测试
npx vite

# 构建主进程
npm run build

# 启动应用
npm start
```

## 项目结构

```
desktop-widget-panel/
├── package.json                     # 项目配置与依赖
├── tsconfig.json                    # 渲染进程 TypeScript 配置
├── tsconfig.main.json               # 主进程 TypeScript 配置
├── vite.config.ts                   # Vite 构建配置
├── index.html                       # 渲染进程入口 HTML
├── LICENSE                          # MIT 开源许可证
│
├── src/
│   ├── shared/
│   │   └── types.ts                 # 共享类型定义
│   │
│   ├── main/                        # Electron 主进程
│   │   ├── index.ts                 # 应用入口与 IPC 注册
│   │   ├── storage.ts               # 数据持久化
│   │   ├── system-monitor.ts        # 系统资源监控
│   │   ├── qq-bridge.ts             # QQ 消息桥接
│   │   ├── task-scheduler.ts        # 任务调度引擎
│   │   └── plugin-loader.ts         # 插件加载器
│   │
│   ├── preload/
│   │   └── index.ts                 # contextBridge API 暴露
│   │
│   └── renderer/                    # React 渲染进程
│       ├── main.tsx                 # React 入口
│       ├── App.tsx                  # 核心容器与布局管理
│       ├── App.css                  # 全局样式
│       ├── plugin-runtime.ts        # 插件沙箱运行时
│       │
│       ├── components/              # 通用 UI 组件
│       │   ├── WidgetContainer.tsx   # 磁贴外壳容器
│       │   ├── WidgetContainer.css
│       │   ├── ContextMenu.tsx      # 右键菜单与表单控件
│       │   ├── ContextMenu.css
│       │   ├── PanelSettingsMenu.tsx # 全局面板设置
│       │   ├── ImageViewer.tsx       # 图片查看器
│       │   └── ImageViewer.css
│       │
│       └── widgets/                 # 磁贴组件
│           ├── index.ts             # 注册表与插件注册
│           ├── CommonSettingsPanel.tsx # 通用样式设置面板
│           ├── ClockWidget.tsx       # 时钟
│           ├── ClockSettingsPanel.tsx
│           ├── SystemWidget.tsx      # 系统监控
│           ├── SystemSettingsPanel.tsx
│           ├── ApiWidget.tsx         # API 数据
│           ├── ApiSettingsPanel.tsx
│           ├── QQWidget.tsx          # QQ 消息
│           ├── QQWidget.css
│           ├── QQSettingsPanel.tsx
│           ├── CalendarWidget.tsx    # 日程表
│           ├── CalendarWidget.css
│           ├── CalendarSettingsPanel.tsx
│           ├── LauncherWidget.tsx    # 快捷启动
│           ├── LauncherWidget.css
│           ├── LauncherSettingsPanel.tsx
│           ├── TaskSchedulerWidget.tsx # 任务计划
│           ├── TaskSchedulerWidget.css
│           └── TaskSchedulerSettingsPanel.tsx
│
├── examples/
│   ├── api-server.js                # 示例 API 服务器
│   └── plugins/                     # 示例插件
│       ├── hello-world/             # 最简示例插件
│       └── countdown/               # 倒计时插件
│
├── docs/
│   ├── API磁贴使用指南.md
│   └── 插件开发指南.md
│
└── scripts/
    └── dev-electron.js              # 开发启动脚本
```

## 运行时数据

应用数据存储在 `%APPDATA%/desktop-widget-panel/panel-data/`：

```
panel-data/
├── layout.json              # 磁贴布局（位置与大小）
├── panel-settings.json      # 全局面板设置
├── widgets/                 # 磁贴实例配置
│   ├── clock-1.json
│   ├── system-1.json
│   └── ...
├── tasks/
│   └── task-log.jsonl       # 任务执行日志
└── plugins/                 # 用户安装的插件
    └── my-plugin/
        ├── manifest.json
        ├── widget.js
        └── ...
```

## 内置磁贴

| 磁贴 | 说明 |
|------|------|
| 时钟 | 实时时钟，支持 12/24 小时制、日期显示 |
| 系统监控 | CPU/内存环形图、进程占用图例、网络流量 |
| API 数据 | 通用 HTTP API 数据展示，支持 GET/POST、嵌套路径提取、字段别名 |
| QQ 消息 | 通过 NapCat API 收发 QQ 群聊/私聊消息，支持图片、表情、@等消息类型 |
| 日程表 | 日程管理，支持重复事件、ICS 导入导出、系统通知提醒 |
| 快捷启动 | 可配置的程序/URL 快捷方式网格，自动提取 exe/lnk 图标 |
| 任务计划 | 定时自动执行任务，支持 QQ/自定义 API 通知，可联动日程和快捷启动 |

## 插件系统

在 `panel-data/plugins/` 目录下创建插件文件夹，包含 `manifest.json` + `widget.js` 即可扩展自定义磁贴。

详见 [插件开发指南](docs/插件开发指南.md)。

示例插件位于 `examples/plugins/`，可直接复制到插件目录使用。

## 架构概览

```
┌─────────────────────────────────────────────────┐
│                  Electron Main                  │
│  index.ts ─ storage.ts ─ system-monitor.ts      │
│  qq-bridge.ts ─ task-scheduler.ts               │
│  plugin-loader.ts                               │
└──────────────────┬──────────────────────────────┘
                   │ IPC (contextBridge)
┌──────────────────┴──────────────────────────────┐
│                 React Renderer                  │
│  App.tsx (网格布局 + 磁贴管理 + 跨磁贴通信)        │
│  ├── WidgetContainer (磁贴外壳 + 右键菜单)        │
│  ├── 内置磁贴 (Clock/System/API/QQ/Calendar/...) │
│  ├── plugin-runtime.ts (插件沙箱加载)            │
│  └── 插件磁贴 (动态注册)                         │
└─────────────────────────────────────────────────┘
```

### 数据流

1. 磁贴设置变更 → `updateWidgetSettings` → 防抖 1s → IPC → `storage.ts` 写入 JSON
2. 系统数据 → `system-monitor.ts` 定时采集 → IPC 广播 → `SystemWidget` 渲染
3. QQ 消息 → `qq-bridge.ts` 轮询 NapCat API → IPC 广播 → `QQWidget` 渲染
4. 任务调度 → `task-scheduler.ts` 每秒检查 → 执行 + 日志 + 通知广播
5. 跨磁贴 → 任务计划通过 IPC 中转 → App.tsx 注入目标磁贴 settings
6. 插件 → Main 读取文件 → IPC 传输代码 → Renderer 沙箱执行 → 注册到 widgetRegistry

### 磁贴样式系统

每个磁贴的视觉样式通过 `WidgetStyle` 接口定义，由 `WidgetContainer` 转换为 CSS 变量驱动渲染：

- `--w-bg` 背景色 + 透明度
- `--w-border` 边框色
- `--w-accent` 强调色
- `--w-glow` 发光效果
- `--w-font-size/color/family` 字体
- `--w-header-bg` / `--w-title-color` 标题栏

## 技术栈

- Electron 28
- React 18 + TypeScript 5
- Vite 5
- react-grid-layout（网格布局）
- systeminformation（系统数据采集）

## 参与贡献

1. Fork 本仓库
2. 创建特性分支 (`git checkout -b feature/my-feature`)
3. 提交更改 (`git commit -m 'feat: add my feature'`)
4. 推送到分支 (`git push origin feature/my-feature`)
5. 创建 Pull Request

提交信息建议遵循 [Conventional Commits](https://www.conventionalcommits.org/) 规范。

## 许可证

本项目基于 [MIT License](LICENSE) 开源。