<p align="center">
  <img src="assets/icon.png" alt="Desktop Widget Panel" width="128" />
</p>

# Desktop Widget Panel / 桌面小组件面板

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Electron](https://img.shields.io/badge/Electron-44-47848F.svg)](https://www.electronjs.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB.svg)](https://reactjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6.svg)](https://www.typescriptlang.org/)

Windows 桌面磁贴控制台，基于 Electron + React + TypeScript 构建。面板以透明无边框窗口覆盖桌面，在 24 列网格中承载可拖拽、缩放和持久化的磁贴。项目已经包含系统监控、通用 API 展示、QQ 消息、日程、信息聚合、行动收件箱、今日简报、主动提醒、快捷执行、认证云端投影、任务自动化和本地插件扩展能力。

## 功能特性

- 24 列正方形网格布局，磁贴可自由拖拽并通过右下角调整大小
- 多显示器支持：每个启用的显示器对应一个独立面板窗口
- 单实例常驻：第二次启动只唤回现有面板，不重复初始化服务
- 系统托盘管理：显示/隐藏面板、选择显示器、切换置顶、QQ 模式、重启与退出
- 全局快捷键 `Ctrl+Shift+D` 显示或隐藏所有面板；可配置助手快捷键默认 `Ctrl+Shift+Space`
- 安装版可选择随 Windows 启动及自启时静默驻留；`Alt+F4` 默认隐藏到托盘
- 异常会话识别、渲染进程限次恢复、凭据脱敏轮转日志和最近 7 份本地快照
- 首次启动引导与运行维护中心，集中管理常驻行为、备份、核心布局和只读诊断
- 助手中心集中呈现下一项日程、快速捕获、到期提醒、Codex 与娱乐入口
- 行动提醒可直接完成、按 ID 安全打开目标或定位原行动；最近执行结果脱敏留痕
- 日程和行动可在后台生成去重提醒，支持静默时段、稍后提醒、忽略及重启恢复
- 可信设备中心按屏幕签发独立只读凭据，支持到期、重签、吊销和最后读取检查
- 默认关闭的有界自动同步：语义变化去重、离线/电池门控、指数退避、有限日志和一键暂停
- 13 种内置磁贴和本地插件扩展系统
- 磁贴右键设置：标题、类型专属配置、背景、边框、透明度和发光效果
- 面板空白处右键设置：网格背景、图片背景和图片模式下的默认磁贴透明度
- 布局、磁贴配置、面板设置和任务日志持久化到本地文件

## 内置磁贴

| 磁贴 | 说明 |
|------|------|
| 时钟 | 实时时钟，支持 12/24 小时制、日期和秒数显示 |
| 系统监控 | CPU/内存环形图、进程占用图例、网络上传和下载速率 |
| API 数据 | 拉取 JSON 接口，支持 GET/POST、自定义请求头、请求体、嵌套路径和字段别名 |
| QQ 消息 | 通过 NapCat HTTP API 收发群聊或私聊消息，支持文本、图片、表情、@ 和回复片段 |
| 日程表 | 日程增删改、重复规则、提醒、ICS 导入导出和系统通知 |
| 快捷启动 | 启动程序、快捷方式和 URL，支持自动提取 exe/lnk 图标及自定义图标 |
| 任务计划 | 定时执行文件、URL、命令或 QQ 消息，支持日志、通知以及跨磁贴联动 |
| 下一项 | 合并学校课表与手动日程，显示最近安排、倒计时、地点和后续事项 |
| 群聊聚合 | 后台采集指定 QQ 群，按主题聚类、兴趣排序，并通过关注/忽略反馈学习偏好 |
| 配置诊断 | 结构化编辑个人配置，检查课表、QQ 路径、聚合规则、隐私与存储；深度检查只访问 localhost，不操作进程 |
| 聚合实验室 | 粘贴或导入模拟群聊，使用生产聚合引擎查看聚类边界、逐项评分和可逆兴趣学习，全程不连接 QQ |
| 行动收件箱 | 手动捕获事项，或把聚合主题转成可追踪行动；支持优先级、计划时间、完成/恢复、打开目标和加入日程 |
| 今日简报 | 合并下一项日程、待处理行动和高相关主题，提供桌面/设备视图、JSON 导出、手动或有界自动发布、同步记录和可信设备管理 |

QQ 图片消息可以打开内置图片查看器，进行缩放、平移、复制、保存以及保存后打开所在文件夹。

## 安装与运行

```bash
# 安装依赖
npm install

# 开发模式：并行启动 Vite 和 Electron
npm run dev

# 构建 Electron 主进程、preload 和 React 渲染进程
npm run build

# 生成 Windows 免安装目录 release/win-unpacked
npm run pack:win

# 生成 Windows x64 NSIS 安装程序
npm run dist:win

# 检查 React 渲染进程类型
npx tsc -p tsconfig.json --noEmit

# 启动已构建的应用
npm start
```

`scripts/dev-electron.js` 会先编译主进程，再启动 Electron，并通过环境变量让窗口加载 `http://localhost:5173`。执行 `npm run build` 后，`npm start` 会通过受控的 `desktop-console://app/` 协议加载 `dist/renderer` 中的生产构建。`npm run dist:win` 输出 `release/DesktopConsole-Setup-0.6.0-x64.exe`；当前未配置发布者代码签名证书，Windows 可能显示“未知发布者”。

在 Windows PowerShell 执行策略阻止 `npm.ps1` 时，可将命令写为 `npm.cmd` 和 `npx.cmd`。

## 使用方式

1. 首次启动按三步引导确认定位、常驻方式和推荐工作台；开机自启默认关闭。
2. 全新数据目录默认创建“下一项、今日简报、行动收件箱、群聊聚合、配置诊断”；已有布局不会被覆盖。
3. 拖动磁贴标题栏移动位置，拖动右下角调整大小。
4. 右键磁贴配置内容和样式；右键面板空白处配置全局背景。
5. 点击右下角“助手”或按默认 `Ctrl+Shift+Space` 打开助手中心；可直接捕获行动、完成或定位提醒事项，并启动 Codex 和 Bilibili。
6. 点击右下角 `+` 添加其他磁贴，点击“维护”管理常驻、备份、日志和诊断。
7. 通过系统托盘选择其他显示器，或使用 `Ctrl+Shift+D` 显示/隐藏面板；默认只有托盘“退出”会结束常驻服务。关闭“关闭时驻留托盘”后，关闭最后一个面板也会退出。

个人课表路径、节次、QQ/AstrBot/NapCat 安装路径和可选设备中继通过本地配置提供。可以复制 `config/personal.example.json` 为 `config/personal.local.json` 后填写，也可以在“配置诊断”磁贴中结构化编辑；本地文件已被 Git 忽略。QQ 磁贴中的 NapCat 地址留空时，会自动读取当前快速登录账号对应的 OneBot HTTP 配置和令牌。

暂不接入真实 QQ 时，可先添加“聚合实验室”“行动收件箱”和“今日简报”，使用内置样例或自己的脱敏聊天文本调试群优先级、关键词、主题时间窗和兴趣反馈，再把感兴趣的主题转成行动并汇入只读简报。实验室、刷新和预览都只读取本地数据；只有配置中继后主动点击“发布到设备”才会访问网络。

可选 Ubuntu 中继位于 `services/brief-relay`，使用 Windows 管理/写入令牌、逐设备只读令牌、V1 Schema 校验和 SQLite 保留。配置中继后，可在“今日简报 → 设备”注册、重签或吊销屏幕；一次性设备令牌不会写入桌面状态。Docker 部署、HTTPS 反向代理与 1.0 迁移见[云端简报中继 V1](docs/云端简报中继V1.md)。

QQ 磁贴和系统托盘都提供“个人 / Bot”切换。切换优先请求目标程序正常退出；若失败，只会在磁贴中明确确认后按已配置安装目录结束对应进程。Bot 启动失败时默认回退到个人 QQ。详见[个人助理配置与运行指南](docs/个人助理配置与运行指南.md)。

## 项目结构

```text
desktop-widget-panel/
├── package.json                     # 依赖与 npm 脚本
├── tsconfig.json                    # 渲染进程 TypeScript 配置
├── tsconfig.main.json               # 主进程和 preload TypeScript 配置
├── vite.config.mjs                  # Vite 渲染进程 ESM 构建配置
├── index.html                       # 渲染进程 HTML 入口
├── assets/
│   └── icon.png                     # 应用与托盘图标
├── config/
│   └── personal.example.json        # 不含个人路径与密钥的配置模板
│
├── src/
│   ├── shared/
│   │   └── types.ts                 # IPC、磁贴和面板共享类型
│   ├── main/
│   │   ├── index.ts                 # Electron 生命周期、窗口、托盘和 IPC
│   │   ├── storage.ts               # 布局、磁贴和面板设置持久化
│   │   ├── system-monitor.ts        # 系统资源采集与广播
│   │   ├── qq-bridge.ts             # NapCat HTTP API 桥接
│   │   ├── qq-runtime-manager.ts     # 个人 QQ / Bot 安全切换与健康检查
│   │   ├── agenda-service.ts         # 课表解析、手动日程合并与下一项计算
│   │   ├── assistant-action-service.ts # 本地行动校验、去重、排序与持久化
│   │   ├── assistant-brief-service.ts # 日程、行动和主题的只读设备投影
│   │   ├── assistant-brief-relay.ts # 手动发布、超时控制和本地失败队列
│   │   ├── assistant-device-service.ts # 逐设备注册、重签、吊销和元数据缓存
│   │   ├── assistant-control-service.ts # 主动提醒、静默时段、去重和快捷目标
│   │   ├── assistant-execution-service.ts # 行动 ID 绑定、安全目标策略与固定执行枚举
│   │   ├── brief-relay-endpoint.ts # HTTPS / 本机 HTTP 地址安全策略
│   │   ├── aggregation-engine.ts      # 群消息标准化、主题聚类与兴趣评分
│   │   ├── aggregation-simulator.ts   # 本地模拟数据解析、评分轨迹与反馈沙盒
│   │   ├── config-diagnostics.ts      # 配置草稿、只读检查与安全边界
│   │   ├── information-aggregation-service.ts # 采集、去重、持久化和反馈
│   │   ├── personal-config.ts        # 个人配置加载、路径解析与校验
│   │   ├── task-scheduler.ts        # 任务执行、调度、日志和通知
│   │   ├── ipc-security.ts          # 渲染进程 IPC 来源统一校验
│   │   ├── renderer-protocol.ts     # 受控渲染资源和本地图片协议
│   │   └── plugin-loader.ts         # 用户插件文件扫描与读取
│   ├── preload/
│   │   └── index.ts                 # contextBridge API 暴露
│   └── renderer/
│       ├── main.tsx                 # React 入口
│       ├── App.tsx                  # 网格布局、磁贴管理和跨磁贴通信
│       ├── plugin-runtime.ts        # 本地插件协议模块导入与注册
│       ├── components/
│       │   ├── AssistantControl/    # 助手中心、快速捕获、提醒、执行记录与设置
│       │   ├── WidgetContainer.tsx  # 磁贴外壳和通用右键设置
│       │   ├── ContextMenu.tsx      # 右键菜单和通用表单控件
│       │   ├── PanelSettingsMenu.tsx # 面板背景设置
│       │   └── ImageViewer.tsx      # QQ 图片查看器
│       └── widgets/
│           ├── index.ts             # 内置磁贴与插件注册表
│           ├── ClockWidget.tsx
│           ├── SystemWidget.tsx
│           ├── ApiWidget.tsx
│           ├── QQWidget.tsx
│           ├── CalendarWidget.tsx
│           ├── AgendaWidget.tsx
│           ├── InformationAggregationWidget.tsx
│           ├── ConfigurationCenterWidget.tsx
│           ├── AggregationLabWidget.tsx
│           ├── AssistantActionWidget.tsx
│           ├── AssistantBriefWidget.tsx
│           ├── AssistantDeviceManager.tsx
│           ├── LauncherWidget.tsx
│           └── TaskSchedulerWidget.tsx
│
├── services/
│   └── brief-relay/                 # Node 24 + SQLite 认证简报中继与 Docker Compose
│       ├── server.js
│       ├── contract.js
│       ├── storage.js
│       ├── Dockerfile
│       └── compose.yaml
│
├── examples/
│   ├── api-server.js                # API 磁贴本地示例服务
│   ├── device-projection/           # 320×240 带凭据、缓存和状态提示的参考客户端
│   └── plugins/
│       ├── hello-world/             # 最简插件和设置面板示例
│       └── countdown/               # 倒计时插件示例
├── docs/
│   ├── schemas/assistant-brief-v1.schema.json
│   ├── 今日简报与设备投影V1.md
│   ├── 云端简报中继V1.md
│   ├── API磁贴使用指南.md
│   └── 插件开发指南.md
└── scripts/
    ├── dev-electron.js              # 开发环境 Electron 启动脚本
    └── read-legacy-xls.ps1          # 只读解析旧版 .xls 课表
```

## 运行时数据

实际数据位置可在“运行维护中心 → 打开数据目录”查看。默认位于 `%APPDATA%/桌面小组件面板/`，使用 `--user-data-dir` 启动时以指定目录为准：

```text
桌面小组件面板/
├── runtime-settings.json    # 常驻、自启、恢复、快照和首次引导设置
├── runtime-session.json     # 上次会话是否正常退出
├── personal-config.json     # 仅当从应用内首次保存个人配置时创建
├── logs/
│   └── desktop-console.log  # 1 MiB 轮转日志，最多保留 3 份
├── backups/                 # 每日/手动本地快照，最多保留 7 份
└── panel-data/
    ├── layout.json              # 磁贴引用、位置和大小
    ├── panel-settings.json      # 全局面板背景设置
    ├── qq-checkpoints.json      # QQ 消息增量读取位置
    ├── information-aggregation/ # 群消息、游标与本地兴趣反馈
    ├── assistant-actions/       # 手动事项与聚合主题生成的本地行动
    ├── assistant-control/       # 提醒状态、静默设置和快捷目标（不保存正文）
    ├── assistant-brief-relay-state.json
    ├── widgets/                 # 每个磁贴独立保存的配置
    ├── tasks/task-log.jsonl     # 任务执行日志，最近 500 条
    └── plugins/                 # 受信任的本地插件
```

布局变化和磁贴配置变化经过约 1 秒防抖后写入 JSON；面板背景设置立即写入文件。本地快照可能包含私人日程、群号和磁贴中保存的请求凭据，仅应存放在受信任设备。项目目录中的 `config/personal.local.json` 不会被自动复制进快照。

## 架构概览

```text
┌──────────────────────────────────────────────────────┐
│                    Electron Main                     │
│  窗口 / 托盘 / IPC                                   │
│  storage · agenda · assistant-action · assistant-control│
│  qq-runtime-manager · qq-bridge · aggregation        │
│  task-scheduler · plugin-loader                      │
└───────────────────────┬──────────────────────────────┘
                        │ contextBridge + IPC
┌───────────────────────┴──────────────────────────────┐
│                    React Renderer                    │
│  App.tsx: 网格布局 · 磁贴管理 · 跨磁贴事件           │
│  WidgetContainer: 外壳 · 通用样式 · 右键设置         │
│  widgets: 十三种内置磁贴                             │
│  plugin-runtime: 受信任本地插件动态注册              │
└──────────────────────────────────────────────────────┘
```

### 核心数据流

1. 磁贴配置变化 → `App.tsx` 防抖 → IPC → `storage.ts` 写入 JSON
2. 系统监控磁贴挂载 → 主进程每 3 秒采集系统数据 → IPC 广播 → 磁贴更新
3. QQ 磁贴每 3 秒请求历史消息 → `qq-bridge.ts` 调用 NapCat → 新消息广播
4. 下一项磁贴请求统一日程 → 旧版课表与手动日程合并 → 返回最近安排
5. QQ 模式切换 → 按安装路径识别进程 → 正常退出 / 明确确认强制退出 → 健康检查
6. 群聊聚合服务轮询指定群 → 本地去重和主题聚类 → 兴趣排序与反馈学习
7. 聚合实验室导入脱敏文本 → 同一生产引擎计算 → 返回主题、评分轨迹与沙盒反馈
8. 配置诊断读取文件与缓存状态 → 可选 localhost 深度探测 → 返回脱敏检查结果
9. 手动输入或聚合主题 → 行动服务校验与来源去重 → 本地排序、计划、完成和恢复
10. 行动加入日程 → IPC 广播 → `App.tsx` 将固定 ID 事件注入第一个日程磁贴
11. 今日简报读取日程、行动和主题缓存 → 生成 `display-safe-v1` 快照 → 桌面展示或手动导出
12. 用户点击发布 → 主进程再次校验隐私标记 → HTTPS 写入 Ubuntu 中继 → SQLite 保留最近版本
13. 设备通过独立读取凭据条件获取最新 V1 JSON；320×240 客户端校验并缓存，离线/过期/吊销状态可见
14. 任务计划磁贴启动调度器 → `task-scheduler.ts` 每秒检查 → 执行、日志和通知
15. 任务启用联动 → IPC 广播 → `App.tsx` 将数据注入第一个日程或快捷启动磁贴
16. 插件启动加载 → 主进程读取文件 → IPC 传输代码 → 渲染进程动态注册磁贴
17. 提醒服务合并日程和行动 → 静默时段与持久化去重 → 系统通知或助手中心待处理列表
18. 助手中心快捷执行 → 主进程校验固定目标 → 启动 Codex 或打开配置后的 Bilibili 地址
19. 提醒执行 → 主进程按提醒 ID 解析原行动 → 完成、按策略打开目标或返回来源定位 → 写入脱敏结果记录

### 跨磁贴联动

行动收件箱和任务计划可以同步到已有磁贴：

- 行动加入日程：使用计划时间创建 30 分钟事件，并默认提前 15 分钟提醒
- 同步到日程：向第一个日程磁贴写入对应事件
- 同步到快捷启动：向第一个快捷启动磁贴写入非命令类型任务

目标磁贴不存在时不会自动创建。联动数据通过固定 ID 去重。

### 磁贴样式系统

每个磁贴的 `settings.style` 由 `WidgetContainer` 转换为 CSS 变量：

- `--w-bg`：背景色和透明度
- `--w-border` / `--w-border-w`：边框颜色和宽度
- `--w-accent`：强调色
- `--w-glow`：发光效果
- `--w-font-size` / `--w-font-color` / `--w-font-family`：字体
- `--w-header-bg` / `--w-title-color`：标题栏

## 文档

- [API 磁贴使用指南](docs/API磁贴使用指南.md)
- [插件开发指南](docs/插件开发指南.md)
- [个人助理配置与运行指南](docs/个人助理配置与运行指南.md)
- [QQ群信息聚合 V1 与接入方案](docs/QQ群信息聚合V1.md)
- [配置诊断与聚合实验室](docs/配置诊断与聚合实验室.md)
- [行动收件箱 V1](docs/行动收件箱V1.md)
- [今日简报与设备投影 V1](docs/今日简报与设备投影V1.md)
- [云端简报中继 V1](docs/云端简报中继V1.md)
- [V0.2 常驻运行与维护](docs/V0.2常驻运行与维护.md)
- [V0.3 主动提醒与快捷执行](docs/V0.3主动提醒与快捷执行.md)
- [V0.4 个人执行闭环](docs/V0.4个人执行闭环.md)
- [V0.5 可信设备投影](docs/V0.5可信设备投影.md)
- [V0.6 有界自动同步](docs/V0.6有界自动同步.md)

## 当前边界

- 项目面向 Windows 桌面环境，其他系统未做完整适配验证。
- Windows x64 NSIS 安装包与免安装目录已经可生成，但尚未配置可信发布者代码签名和自动更新。
- 安装构建已收紧 Electron Fuses 并强制校验/加载 `app.asar`；生产渲染器改用受控自定义协议，并关闭 `file://` 的额外权限。所有渲染进程 IPC 入口会统一校验顶层框架和来源。
- 本地快照当前提供创建、保留和打开目录；应用内校验恢复流程尚未实现，恢复需在应用退出后手动操作。
- QQ 能力依赖本机 NapCat/AstrBot，当前切换管理器只支持 Windows。
- 旧版 `.xls` 课表读取依赖 Windows ACE OLEDB 16；格式无法定位的“其它课程”需手动补入日程。
- 今日简报的只读协议、认证中继、Windows 手动发布、逐设备凭据、离线参考客户端及默认关闭的有界自动同步已经完成；设备动作回传和模型生成式摘要仍属于下一阶段。
- 主动提醒、助手全局快捷键和自动同步依赖 DesktopConsole 进程驻留；退出应用后不会由独立 Windows 服务继续执行。V0.6 仍不主动接入真实 QQ。
- 助手只执行固定动作并按本地 ID 重新解析目标；任意命令、设备反向控制和自动云端执行不在当前边界内。
- 插件是受信任的本地脚本，不应安装来源不明的插件。
- 主进程任务调度器预留了 `cron` 类型，但当前界面只提供单次、每天、每周和间隔触发。

## 技术栈

- Electron 44
- React 18 + TypeScript 5
- Vite 8
- react-grid-layout
- systeminformation
- Node 24 内置 HTTP 与 SQLite（可选云端中继）

## 参与贡献

1. Fork 本仓库
2. 创建特性分支：`git checkout -b feature/my-feature`
3. 提交更改：`git commit -m "feat: add my feature"`
4. 推送分支：`git push origin feature/my-feature`
5. 创建 Pull Request

提交信息建议遵循 [Conventional Commits](https://www.conventionalcommits.org/)。

## 许可证

本项目基于 [MIT License](LICENSE) 开源。
