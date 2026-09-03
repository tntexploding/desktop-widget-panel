<p align="center">
  <img src="assets/icon.png" alt="DesktopConsole" width="128" />
</p>

# DesktopConsole

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Electron](https://img.shields.io/badge/Electron-44-47848F.svg)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB.svg)](https://reactjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6.svg)](https://www.typescriptlang.org/)

DesktopConsole 是一款面向个人长期使用的 Windows 常驻桌面助手。当前版本采用 Attention Spine 形态：在所选显示器上运行少量安静的桌面磁贴，通过图标、卡片和完全展开三种尺寸承载日程、事项与信息监控。

> 当前默认界面已经不再使用旧版 24 列网格仪表盘。旧磁贴、任务和插件代码暂时作为兼容基础保留，但不属于当前默认产品入口。准确的完成情况与下一阶段见[当前项目边界](docs/当前项目边界.md)。

## 当前桌面入口

| 入口 | 功能 |
| --- | --- |
| 图标磁贴 | 显示当前注意力状态；点击放大到卡片 |
| 卡片磁贴 | 显示下一项、倒计时和地点；可继续放大或缩小 |
| 完全展开 → 日程 | 下一项、提醒、快速列表、隐藏项和未来 60 项总览 |
| 完全展开 → 事项 | 随时记录、编辑、优先级、计划时间、完成、恢复和删除 |
| 完全展开 → 信息 | 聚合状态、主题摘要、兴趣反馈、忽略和转为事项 |
| 右上角设置 | 主题、提醒开关和两个经过校验的快捷目标 |
| 系统托盘 | 显示器、置顶、常驻设置、备份、日志、运行模式、同步和退出 |

默认快捷键：

- `Ctrl+Shift+D`：显示或隐藏桌面磁贴。
- `Ctrl+Shift+Space`：打开助手入口；可在底层设置中改为允许列表内的组合。
- `Escape`：关闭当前编辑/设置层，或逐级缩小磁贴。
- `Ctrl+Enter`：从图标放大到卡片，或从卡片放大到完全展开。

## 已实现的核心能力

### 日程

- 读取配置后的旧版 `.xls` 时间表，并与本地日历事件合并。
- 计算下一项、正在进行、冲突和未来安排。
- 每个发生项可编辑标题、时间、地点、相关人员和本次备注。
- 同一导入内容或循环事件共享统一备注。
- 修改以本地覆盖形式保存，不回写源文件；支持隐藏、恢复和恢复本次原始内容。
- 完全展开时在日程页底部按日期展示未来总览。

### 事项与提醒

- 快速记录内容会进入可管理的事项列表。
- 支持备注、优先级、计划时间、完成、恢复和删除。
- 日程与事项生成持久化、去重的本地提醒。
- 支持静默时段、稍后提醒、标记已处理和有限执行动作。

### 信息聚合

- 按白名单来源增量读取、去重、保留和聚类本地消息。
- 使用关键词、来源优先级、活跃度和用户反馈计算兴趣度。
- 当前摘要为本地抽取式 `extractive-v1`；尚未接入模型生成式摘要。
- 真实 QQ 数据源默认不启用，未配置时不会主动登录或联网采集。

### 常驻、云端与设备

- 单实例、多显示器、边缘锚定、隐藏网格吸附和 DIP 缩放适配。
- 异常退出识别、渲染进程限次恢复、轮转日志和最近 7 份本地备份。
- `display-safe-v1` 今日简报、Ubuntu/Docker 中继、SQLite 版本保留。
- 逐设备只读凭据、到期/重签/吊销和 320×240 离线参考客户端。
- 默认关闭、有变化才上传、支持网络/电源门控和退避的自动同步。

设备当前只能读取适合显示的简报，不能反向执行桌面操作。

## 快速开始

### 环境

- Windows 10/11 x64
- Node.js `>=22.12.0`
- npm
- 读取旧版 `.xls` 时需要 Microsoft ACE OLEDB 16

### 安装与开发

```powershell
npm ci
Copy-Item config/personal.example.json config/personal.local.json
npm run dev
```

个人配置文件已被 Git 忽略。未准备真实信息源时，可以保持 QQ 与信息聚合关闭。

### 验证与构建

```powershell
npm test
npm run build
npm run pack:win
```

- `npm test`：编译主进程、独立检查渲染器 TypeScript，并运行服务与安全测试。
- `npm run build`：执行两套 TypeScript 检查并生成渲染器生产构建。
- `npm run pack:win`：生成 Windows 免安装目录。

## 配置

复制 [config/personal.example.json](config/personal.example.json) 为 `config/personal.local.json` 后，可配置：

- 导入时间表、第一周日期、时区和时间段；
- NapCat、AstrBot 和个人模式的本地路径与健康检查；
- 信息来源白名单、关键词、轮询和保留上限；
- Ubuntu 中继地址、写入令牌和自动同步策略。

当前重构后的独立“设置与来源”窗口尚未完成，因此部分低频配置仍需修改本地 JSON。下一阶段会消除这一要求。

## 数据位置

为兼容既有安装，Electron 内部应用名仍为“桌面小组件面板”。默认用户数据位于：

```text
%APPDATA%/桌面小组件面板/
├── runtime-settings.json
├── runtime-session.json
├── personal-config.json
├── logs/
├── backups/
└── panel-data/
    ├── assistant-tile/preferences.json
    ├── agenda/customizations.json
    ├── assistant-actions/
    ├── assistant-control/
    ├── information-aggregation/
    ├── assistant-brief-relay-state.json
    └── widgets/
```

可从系统托盘的“运行维护”打开数据、备份和日志目录。备份可能包含私人日程、来源标识和本地配置，只应保存在受信任设备。

## 架构

```text
Electron 主进程
├── 桌面窗口、托盘、快捷键和运行恢复
├── 日程、事项、提醒和信息聚合服务
├── QQ 本地运行模式与受限执行
├── 今日简报、中继、自动同步和设备凭据
└── 统一 IPC 来源与参数校验
          │ contextBridge
          ▼
React 渲染器
└── Attention Spine
    ├── ScheduleTile
    ├── ActionsPanel
    ├── MonitoringPanel
    └── AgendaItemEditor / AgendaOverview
```

渲染器启用 `sandbox`、`contextIsolation` 和 `webSecurity`；生产资源通过受控自定义协议加载。窗口创建、跨源导航、WebView 和权限请求均被拒绝。外部 URL、文件目标、进程路径和 IPC 输入由主进程重新校验。

## 当前边界

现在仍未完成：

- 与新界面一致的独立设置与来源管理窗口；
- 在当前日程页直接创建单次或循环日程；
- 真实 QQ/NapCat/AstrBot 来源接入和长期稳定性验收；
- 模型生成式摘要与跨来源语义整合；
- 设备动作回传、推送与长连接；
- 应用内备份恢复、代码签名、自动更新和正式发布流水线；
- 对未进入当前 Vite 入口的旧网格/磁贴/preload API 做最终删除。

下一项目边界是[“设置与来源 V1”](docs/当前项目边界.md#下一项目边界)，完成后再进入真实 QQ 只读接入试运行。

## 文档

- [当前项目边界](docs/当前项目边界.md)
- [STYLESEED 设计规范](STYLESEED.md)
- [个人助理配置与运行指南](docs/个人助理配置与运行指南.md)
- [QQ群信息聚合 V1](docs/QQ群信息聚合V1.md)
- [今日简报与设备投影 V1](docs/今日简报与设备投影V1.md)
- [云端简报中继 V1](docs/云端简报中继V1.md)
- [V0.2–V0.6 历史阶段文档](docs/V0.6有界自动同步.md)

## 许可证

[MIT](LICENSE)
