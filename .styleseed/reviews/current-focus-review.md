# Current Focus — StyleSeed review and score

Date: 2026-09-05

后续界面调整：当前关注已改为只读展示，原有录入、编辑和事项操作统一归入事项页；关注数量和进行中标记也在事项页设置。下列评分和截图保留为调整前的历史记录，不代表当前界面的复核结果。

Artifact: `attention-spine`

Rule set: `consumer-service × product-ui × ai-assistant/detail × calm-consumer × quiet-mineral × minimal-mono`

## Outcome

**StyleSeed score: 95 / 100 (A)** — above the project floor of 85.

| Category | Score |
| --- | ---: |
| Color discipline | 16 / 16 |
| Hierarchy and typography | 15 / 16 |
| Layout and rhythm | 11 / 12 |
| Cards and elevation | 9 / 10 |
| States and accessibility | 18 / 18 |
| Motion and interaction | 6 / 6 |
| Coherence | 12 / 12 |
| Distinctiveness | 8 / 10 |

The deductions cover three bounded limitations: long queues require scrolling, typography still relies on platform CJK fallbacks, and no manual Windows screen-reader matrix has been recorded. None blocks the 85-point floor.

## Review evidence

- The default state remains neutral and low-chroma. Accent is local to the attention spine, selected tab, current-task marker, status icon, and primary capture action.
- Light-theme primary, muted, and subtle text use the previously verified 19.17:1, 7.93:1, and 5.32:1 token pairs. Dark-theme equivalents are 12.92:1, 8.33:1, and 5.91:1.
- Three formal tasks and the queue are rendered in one ordered document. In Current Focus mode, the compact surface shows the explicitly marked active task; without one, it falls back to a quiet local time and full date. Transient notices cannot replace that state.
- The 400×520 expanded and 320×112 compact states were captured at 2× device pixels. Light, dark, scrolled queue, empty, loading, error, active-task, date/time fallback, and transient-notice states were inspected at actual pixels.
- The transient notice plays one 160 ms opacity entrance, begins its exit at 7.5 seconds, and is removed at 8 seconds. Manual dismissal restored the ordinary schedule card within 250 ms. A current active task prevented the notice from replacing the compact card.
- `prefers-reduced-motion` and the deterministic preview override reduce the measured animation and transition durations to 1 ms.
- Tabs expose tablist/tab/tabpanel semantics and support Arrow Left, Arrow Right, Home, and End. Playwright confirmed that Arrow Right moved both focus and selection from Current Focus to Actions.
- Formal-focus and queue sections have accessible names. Priority controls state their 0–100 range and ordering direction; active selection uses text, icon, border, and `aria-pressed`, not color alone.
- Loading uses a named status, failures use icon plus explanatory `alert` text, and compact notifications have an accessible group name and a direct dismiss action.
- Browser verification reported zero console errors and zero warnings.
- The packaged Windows build was rebuilt and started after verification. Its compact Current Focus fallback uses the live local clock while preserving the previously verified native rounded window shape.

## Deterministic scan

`current-focus-deterministic.json` records detector revision `styleseed-check-v1`, inventory hash `sha256:977ede02e7cd54d906b7cdc8fde0e1f77746178ea25d6eb611a98b658d0a2972`, and zero findings.

## Evidence files

- `renders/current-focus-expanded-light-final.png`
- `renders/current-focus-expanded-light-queue.png`
- `renders/current-focus-expanded-dark.png`
- `renders/current-focus-empty.png`
- `renders/current-focus-loading.png`
- `renders/current-focus-error.png`
- `renders/current-focus-compact-active.png`
- `renders/current-focus-compact-notice-settled.png`
- `../../output/playwright/focus-compact-active.png`
- `../../output/playwright/focus-compact-unmarked.png`
- `../../output/playwright/focus-compact-empty.png`
- `../../output/playwright/focus-compact-unmarked-dark.png`
- `../../output/playwright/focus-compact-clock-light.png`
- `../../output/playwright/focus-compact-clock-dark.png`
- `../../output/playwright/focus-compact-clock-empty.png`
- `../../output/playwright/native-compact-after.png`
- `../../output/playwright/native-focus-compact-after.png`
- `current-focus-deterministic.json`

## Known verification boundary

The preview injected representative QQ, cloud, and timer states without connecting a real external account. Native NVDA, JAWS, and Narrator passes remain a later acceptance step; semantic keyboard behavior was verified through the browser accessibility tree.
