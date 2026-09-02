# DesktopConsole StyleSeed Design Lock

Status: Direction locked — Attention Spine implementation

Locked on: 2026-09-01

This document is the design and interaction authority for the DesktopConsole refactor. Product
requirements in this document take precedence over legacy visual behavior. Existing runtime code
may be reused only when it satisfies this contract or can be isolated behind a compatible boundary.

## StyleSeed lock

- App domain: ai-assistant
- Surface adapter: product-ui
- Page type: detail
- Output grammar: consumer-service
- Grammar fallback: consumer-service
- Brand recipe: calm-consumer
- Palette recipe: quiet-mineral
- Key color: #276B5E
- Palette character: calm
- Palette mode: light
- Palette harmony: tonal
- Surface temperature: neutral
- Aesthetic profile: minimal-mono
- Motion: silk restrained

`detail` is applied at the individual tile-artifact level: one subject, one current state, and one
clear next action. The runtime product is a small set of independent desktop-layer tiles, never a
full-screen dashboard. StyleSeed compiles the light palette as its baseline; the application
contract below defines light, dark, and system-following themes.

## Product and engineering lock

| Decision | Locked requirement |
| --- | --- |
| Primary job | Surface the next useful piece of information and make the next safe action immediate. |
| Runtime posture | Long-running, calm, desktop-layer utility; not a destination dashboard. |
| Primary surfaces | A few edge-snapped or desktop-layer tiles, plus tray and keyboard entry points. |
| Tile sizes | Collapsed, compact, and expanded. Events never resize a tile automatically. |
| Attention | Peripheral by default; intensity rises only in the affected local region. |
| Themes | Light, dark, and follow-system. No pure black or pure white large-area canvas. |
| Input | Pointer, keyboard, system tray, configurable global shortcuts, and assistive technology. |
| Platform | Electron, React, TypeScript, and CSS on Windows first; APIs remain portable where practical. |
| Code style | Google TypeScript, JavaScript, HTML/CSS, JSON, and Markdown style guidance. |
| Iteration rule | Minimum sufficient, reversible changes with an explicit legacy-complexity firewall. |
| Quality floor | StyleSeed score at least 85, WCAG 2.2 AA, passing build/tests, visual and temporal review. |

## SimpleCodex scope firewall

| Class | Treatment in this refactor |
| --- | --- |
| Must preserve | Multi-display lifecycle, DPI-safe geometry, tile snapping, layout persistence, tray, shortcuts, crash markers, backups, and domain services that pass tests. |
| Preserve but do not extend | Compatibility adapters for legacy layout and saved data while migration is active. |
| Must replace | Full-screen dashboard shell, visible-grid-first composition, hard-coded neon/cyan skin, equal-card widget wall, and monolithic UI orchestration. |
| Must not propagate | Global state shortcuts, renderer/main boundary leaks, untyped IPC payloads, arbitrary colors, `transition: all`, focus suppression, and drag-only controls. |
| Unknown until tested | Exact behavior across mixed-DPI monitor hot-plug, virtual desktops, sleep/resume, Explorer restart, and GPU process recovery. |

The first implementation slice will build one representative tile and the shared runtime contracts.
It will not redesign every historical widget at once.

## 1. Information hierarchy and attention model

The product uses four attention levels plus one orthogonal interaction state. Severity and keyboard
focus are never conflated.

| Layer | User question | Typical content | Visual allocation |
| --- | --- | --- | --- |
| L0 — Presence | Is the assistant available? | Identity, connection health when relevant | Neutral surface; no status decoration when healthy |
| L1 — Next | What happens next? | Next class, next appointment, nearest deadline | One dominant line and one supporting line |
| L2 — Context | What changed? | Group summary, sync result, device update | Small status marker, icon, or local text change |
| L3 — Action | What should I do? | Snooze, mark handled, resolve conflict, retry | One primary and at most one secondary action |
| L4 — Detail | Why, and what else? | Source, history, merged events, settings | Available only in expanded or focused detail |

Attention is budgeted per tile. An event may change only the smallest region necessary: first the
status marker, then an icon or local label, then a leading border. Large-area surface color, glow,
automatic expansion, and repeated motion are never escalation tools.

The underlying event priority is independent from visual focus:

| Priority | State | Meaning |
| --- | --- | --- |
| P0 | Dormant | No unhandled information that deserves attention |
| P1 | Aware | Useful change with no immediate action required |
| P2 | Actionable | A concrete, safe action is available or a deadline is approaching |
| P3 | Critical | Material loss, conflict, or imminent failure requires acknowledgement |
| Interaction | Focused | Pointer/keyboard interaction is active while P0–P3 remains intact |

## 2. Five states

### Dormant

The normal state for most of the day. It shows identity and the next relevant fact without a status
dot, unread zero, glow, or idle animation. Healthy connectivity is implied and is not decorated.

### Aware

An informational change has arrived. The tile may show a small semantic marker, a matching icon,
and one concise local line. It does not ask for an action, steal focus, play sound, or resize.

### Actionable

The user can or should act. The tile names the action and offers `Handle`, `Snooze`, or an
event-specific equivalent. It plays one short entrance transition and then remains completely
still. Actionable content persists until handled, explicitly dismissed, or no longer relevant.

### Critical

The event threatens an imminent schedule, an explicit command, or reliable operation. Critical
always combines semantic color, a non-color icon, and explicit text such as `Schedule conflict` or
`Sync failed`. It remains static after one restrained entrance and never uses continuous flashing,
pulsing, or a full-tile saturated background.

### Focused

Focused means the user is interacting with a tile. It is not a severity. A focused tile preserves
its Dormant/Aware/Actionable/Critical marker and adds a high-contrast focus ring, exposes relevant
controls, and becomes the keyboard navigation scope. On exit, the base attention state remains.

## 3. State transition rules

| From | Trigger | To | Required behavior |
| --- | --- | --- | --- |
| Dormant | Informational message, successful refresh, non-blocking device change | Aware | Update only marker/icon/local copy; announce politely when appropriate |
| Dormant or Aware | User action is available, configured keyword matches, deadline threshold is reached | Actionable | Show explicit action; play the one-shot entrance once |
| Actionable | Imminent schedule conflict, repeated operation failure, or configured high-impact deadline | Critical | Add icon and explicit critical text; retain actions and event provenance |
| Aware | Transient acknowledgement expires or the information is reviewed | Dormant | Remove decoration without motion beyond a short opacity change |
| Actionable | Handled, no longer relevant, or explicitly dismissed | Dormant | Record resolution and restore focus predictably |
| Critical | Acknowledged or snoozed while unresolved | Actionable | Lower visual severity but keep the unresolved event visible |
| Critical | Root cause resolved | Dormant or Aware | Use Aware only for a short resolution confirmation |
| Any base state | Pointer activation or keyboard focus enters | Focused overlay | Preserve the base state; reveal only relevant controls |
| Focused overlay | Escape, focus leaves, or action completes | Previous base state | Return focus to the invoking control or next logical target |

Unread count alone never escalates priority. A tile never changes size because of a transition.
Critical escalation must be explainable in the event history and reversible when caused by a user
rule.

## 4. Collapsed, compact, and expanded tile structures

All geometry is stored in Electron device-independent pixels. The snap unit is 8 DIP, while the
grid itself is hidden by default and appears only during an explicit move/resize operation when the
user enables guides.

| Size | Default footprint | Structure | Allowed content |
| --- | --- | --- | --- |
| Collapsed | 48 × 48 DIP | Identity icon, optional local state marker, full-tile activation target | No body copy, no zero badge, no hidden hover-only action |
| Compact | 320 × 112 DIP | Leading identity/status, one dominant fact, one supporting line, up to two actions | No scrolling; text truncates safely; ordinary events preserve footprint |
| Expanded | 400 × 520 DIP, bounded to the work area | Header, current summary, ordered event/detail region, primary/secondary actions, quiet footer | Internal scrolling; one primary action per decision region |

Collapsed tiles expose a descriptive accessible name and open compact mode on activation. Compact
mode is the default persistent presentation. Expanded mode is user-invoked and may become a
temporary focused detail surface; it does not become a full-screen dashboard.

Multi-display placement persists the display identifier, normalized edge anchor, DIP bounds, tile
size, and theme preference. On monitor removal or scale change, the tile is clamped to the nearest
work area and preserves its logical edge. Reconnecting a known display may restore its previous
placement only when it will be fully reachable.

## 5. Light and dark theme design tokens

### Structural tokens

| Token | Value | Purpose |
| --- | --- | --- |
| `space-1` | 4px | Icon/text micro-gap only |
| `space-2` | 8px | Snap unit and compact control gap |
| `space-3` | 12px | Row gap and compact inset |
| `space-4` | 16px | Default content inset |
| `space-6` | 24px | Expanded section separation |
| `radius-control` | 8px | Buttons, fields, menu rows |
| `radius-tile` | 14px | Compact and expanded tile shell |
| `radius-collapsed` | 16px | Collapsed tile shell |
| `border-hairline` | 1px | Normal grouping and Aware state |
| `border-emphasis` | 2px | Focus, Actionable, and Critical local edge |
| `target-min` | 36px | Internal desktop controls; isolated tile target remains 48px |
| `content-compact` | 320px | Compact tile width |
| `content-expanded` | 400px | Preferred expanded tile width |

### Typography tokens

| Token | Value | Usage |
| --- | --- | --- |
| `font-ui` | `system-ui, "Segoe UI Variable", "Microsoft YaHei UI", sans-serif` | All user interface text |
| `font-mono` | `"Cascadia Mono", "SFMono-Regular", Consolas, monospace` | Code, identifiers, and diagnostic values only |
| `text-caption` | 12px / 16px, 500 | Timestamps and supporting metadata |
| `text-body` | 14px / 20px, 400 | Body and list content |
| `text-control` | 14px / 20px, 600 | Buttons and menu actions |
| `text-title` | 16px / 22px, 650 | Tile title and primary compact fact |
| `text-emphasis` | 20px / 28px, 650 | Expanded next-event value only |

User text scaling must not be blocked. At 200% text zoom, the expanded body scrolls, compact mode
may increase its user-selected footprint, and no action or status label is clipped.

### Elevation and motion tokens

| Token | Light | Dark |
| --- | --- | --- |
| `shadow-rest` | `0 1px 2px rgb(10 12 11 / 0.08)` | `0 1px 2px rgb(0 0 0 / 0.28)` |
| `shadow-raised` | `0 8px 24px rgb(10 12 11 / 0.12)` | `0 10px 28px rgb(0 0 0 / 0.36)` |
| `duration-feedback` | 80ms | 80ms |
| `duration-fast` | 120ms | 120ms |
| `duration-enter` | 180ms | 180ms |
| `duration-resize` | 220ms | 220ms |
| `ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | Same |
| `ease-exit` | `cubic-bezier(0.4, 0, 1, 1)` | Same |

Theme changes crossfade color only for at most 120ms. Moving, snapping, and resizing follow the
pointer directly; they do not use decorative springs or overshoot.

## 6. Semantic colors

The values below are the only source for component color. Light ratios are measured against
`Surface Light`; dark ratios are measured against `Surface Dark` where the role is used as text or
an icon.

| Role | Light | Dark | Contrast or purpose |
| --- | --- | --- | --- |
| Canvas | `#F0F5F3` | `#171B1A` | Desktop-layer backing; near-neutral, never pure white/black |
| Surface | `#FAFDFC` | `#202624` | Tile and menu surface |
| Text | `#0A0C0B` | `#E9ECE8` | 19.17:1 light, 12.92:1 dark |
| Border | `#B5BCBA` | `#4C5954` | Quiet separator; interactive boundaries use `ControlBorder` |
| Accent | `#226B5E` | `#7EC2B3` | Primary action and selected context; 6.12:1/8.11:1 with its foreground |
| Info | `#0060A6` | `#91B9F8` | Informational state; 6.37:1/8.59:1 |
| Success | `#006425` | `#75C99A` | Confirmed completion; 7.16:1/8.28:1 |
| Warning | `#6E4B00` | `#E7B65C` | Time-sensitive caution; 7.64:1/9.11:1 |
| Critical | `#902824` | `#F0928A` | Material failure/conflict; 8.11:1/7.74:1 |
| Focus | `#0060A6` | `#A9C1FF` | Keyboard focus ring; at least 3:1 against adjacent colors |

Companion roles are `TextMuted` (`#4E5050` / `#B7C1BC`), `ControlBorder` (`#68716E` /
`#74827C`, 4.91:1/3.83:1 against Surface), and semantic foregrounds. The light values match the
compiled StyleSeed key-color palette; `ControlBorder` is the stronger accessibility boundary.
Pure white is permitted only as small text on a qualifying semantic fill, never as a large
surface. Semantic fills cover a button, icon, marker, or narrow edge—not the whole tile.

## 7. Per-state visual and motion rules

| State | Color | Icon | Text | Border | Shadow | Motion |
| --- | --- | --- | --- | --- | --- | --- |
| Dormant | Canvas/Surface/Text only | Product identity; no healthy-status glyph | Current or next fact in neutral text | `Border` hairline | `shadow-rest` or none when wallpaper contrast permits | None |
| Aware | Info or Success in one local region | `info` or `check-circle`, never color alone | One concise result line; normal weight | Optional 1px leading segment in the same semantic role | Unchanged from Dormant | One opacity reveal up to 120ms; no loop |
| Actionable | Accent by default; Warning only for genuine time risk | Event-specific action icon | Explicit verb and consequence | 2px local leading segment; rest remains subtle | `shadow-raised` only while newly surfaced or focused | One 180ms opacity plus 4px translation, then static |
| Critical | Critical role plus neutral surface | `error-triangle` or event-specific failure icon | Explicit label and consequence; never icon/color only | 2px Critical local segment | Restrained local critical-tinted shadow, then static | One 180ms entrance; no flash, pulse, breathing, or repeat |
| Focused | Focus role added over the base state | Base-state icon retained | Controls become available without hiding the status text | 2px focus ring with 2px offset; base marker remains visible | No extra decorative lift | Immediate or 80ms color/opacity feedback; no geometry motion in reduced mode |

Hover never carries information unavailable to keyboard or touch users. Focus rings are never
removed. An actionable control may brighten on hover/focus, but the tile shell does not glow or
float continuously.

## 8. Event presentation rules

| Event | Initial state | Compact presentation | Actions | Escalation |
| --- | --- | --- | --- | --- |
| Message notification | Aware, or Actionable when a configured relevance rule matches | Source, topic summary, count when greater than one, and relative time | Open summary, mark handled, mute source | Never by volume alone; Actionable only through configured relevance or explicit mention |
| Schedule conflict | Actionable when future; Critical when imminent or impossible to satisfy | `Schedule conflict`, both times, and the conflicting titles | Review, snooze, resolve/choose | Critical at the configured threshold, with icon + text + Critical marker |
| Sync complete | Aware with Success role | `Sync complete` plus source and time | View details only when useful | Returns to Dormant after four seconds; result remains in history |
| Sync failed | Aware for a passive first failure; Actionable for a user-invoked failure | `Sync failed`, affected source, plain-language reason | Retry, details, mute source | Three consecutive failures or 15 minutes unresolved becomes Actionable; Critical only when an imminent action is blocked |
| Device offline | Aware when no task depends on it | Device name, last seen, expected availability | Reconnect, details, mute device | Actionable when a command/sync is pending; Critical only for a user-designated critical device blocking an imminent task |

Message content respects per-source privacy settings. On a shared display, compact mode may show
only source, topic, and count; full content requires Focused or expanded mode.

## 9. Notification lifecycle and priority rules

Events merge only when source, event family, conversation or device, topic, and intended action
match. Message events use a five-minute rolling window; sync progress uses a thirty-second window.
The merged item shows the latest meaningful summary and a count only when the count is greater than
one. Critical events do not merge across different root causes.

Transient visual acknowledgement follows these rules:

- Sync completion is visible for four seconds, then moves to history.
- An Aware entrance treatment ends within eight seconds; the quiet marker may remain until reviewed.
- Actionable persists until handled, dismissed, expired by domain logic, or explicitly snoozed.
- Critical persists until acknowledged or resolved. Acknowledgement lowers it to Actionable when the root cause remains.
- Snooze always states the return time and is reversible from tray/history.

Priority escalation is deterministic and recorded. Unread count, repeated animation, inactivity,
and elapsed time without a domain deadline are not escalation reasons. Quiet hours suppress sound
and operating-system toasts according to user settings; only user-authorized Critical categories
may bypass quiet hours. Tiles themselves remain visible but calm.

## 10. Keyboard, assistive technology, color vision, and reduced motion

### Keyboard

- Every action is reachable by Tab and Shift+Tab in visual order.
- Enter or Space activates the focused control; Escape closes transient detail and restores focus.
- Arrow keys navigate true composite controls only; they do not replace ordinary Tab navigation.
- Moving and resizing have menu-driven keyboard alternatives with 8-DIP nudging, edge selection, and display selection.
- Global shortcuts are configurable, collision-checked, and always have tray/menu alternatives.
- Modal focus is trapped only while a genuine modal is open, then returned to its invoker.

### Screen readers

- Tiles use a named region with a real heading; controls use native buttons and descriptive names.
- Aware and ordinary Actionable updates use a deduplicated polite live region.
- A newly created Critical event uses one assertive announcement containing event, consequence, and available next action.
- Existing Critical content is not re-announced on every render, focus change, or countdown tick.
- Relative times have an exact accessible label; icon-only controls expose visible tooltip and accessible name.

### Color vision and contrast

- Every status combines text and/or an icon with color. Shape and wording remain distinguishable in grayscale.
- Normal text targets at least 4.5:1, large text at least 3:1, and controls/focus indicators at least 3:1.
- The internal control target is at least 36 × 36 DIP and never below the WCAG 2.2 24 × 24 CSS-pixel minimum without an allowed exception.
- Text zoom to 200%, high-contrast/forced-colors mode, and Windows text scaling are verification targets.

### Reduced motion

- `prefers-reduced-motion: reduce` and an in-app override disable translation, scale, spring, parallax, and animated resize.
- State changes become immediate or use at most an 80ms opacity change.
- Live progress uses text and a determinate value; it does not depend on a continuously rotating indicator.
- No product state uses infinite animation. Necessary operating-system progress remains outside decorative motion rules.

## 11. Prohibited visual and interaction anti-patterns

- A full-screen dashboard or equal-weight wall of cards as the default experience
- A permanently visible layout grid or decorative grid texture
- Neon cyan, blue-purple AI glow, large gradients, glass blur everywhere, or luminous borders
- Pure black or pure white as a large canvas/surface
- Full-tile red/orange fills for urgency
- Status communicated by color alone
- Meaningless zero badges, healthy-state dots, decorative chips, or generic sparkle icons
- Automatic tile resizing or focus stealing when ordinary messages arrive
- Continuous pulse, breathing, flashing, shimmer, marquee, or looping entrance animation
- `transition: all`, spring overshoot during direct manipulation, or animation that delays action
- Hover-only controls, drag-only positioning, hidden focus outlines, or icon buttons without names
- Body copy below 12px, low-contrast muted text, clipped text at 200% zoom, or fixed-height detail regions without scroll
- Stacked duplicate toasts, unread-count escalation, unexplained priority changes, or disappearing actionable/critical events
- Hard-coded component colors, ad hoc spacing, renderer-owned operating-system behavior, or unvalidated IPC payloads

## 12. Components and theme code for the current stack

The implementation will use these contracts in React and TypeScript. Focus is represented
orthogonally so severity is not lost while a tile is being operated.

```ts
export type AttentionLevel = 'dormant' | 'aware' | 'actionable' | 'critical';
export type TileSize = 'collapsed' | 'compact' | 'expanded';
export type ThemePreference = 'system' | 'light' | 'dark';

export interface TileVisualState {
  readonly attention: AttentionLevel;
  readonly focused: boolean;
  readonly size: TileSize;
}

export interface AssistantTileModel extends TileVisualState {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly statusLabel: string | null;
  readonly count: number;
}

export const ATTENTION_ICON = {
  dormant: null,
  aware: 'info',
  actionable: 'action-required',
  critical: 'error-triangle',
} as const satisfies Readonly<Record<AttentionLevel, string | null>>;

export function visibleCount(count: number): string | null {
  return count > 1 ? String(count) : null;
}
```

The tile primitive owns semantics and slots, not product-specific data fetching:

```tsx
interface AssistantTileProps {
  readonly model: AssistantTileModel;
  readonly onActivate: () => void;
  readonly onEntranceEnd?: () => void;
  readonly playEntrance?: boolean;
  readonly children?: React.ReactNode;
}

export function AssistantTile({
  model,
  onActivate,
  onEntranceEnd,
  playEntrance = false,
  children,
}: AssistantTileProps): React.JSX.Element {
  const count = visibleCount(model.count);
  const accessibleSummary = [model.title, model.statusLabel, count, model.summary]
    .filter(Boolean)
    .join('. ');

  if (model.size === 'collapsed') {
    return (
      <button
        aria-label={accessibleSummary}
        className="assistant-tile assistant-tile--collapsed"
        data-attention={model.attention}
        type="button"
        onClick={onActivate}
      >
        <span aria-hidden="true" className="assistant-tile__identity" />
        {count && <span className="assistant-tile__count">{count}</span>}
      </button>
    );
  }

  const statusRole = model.attention === 'critical' ? 'alert' : 'status';
  const enter = playEntrance && model.attention === 'actionable' ? 'actionable' : undefined;

  return (
    <section
      aria-labelledby={`${model.id}-title`}
      className="assistant-tile"
      data-attention={model.attention}
      data-enter={enter}
      data-focused={model.focused || undefined}
      data-size={model.size}
      onAnimationEnd={onEntranceEnd}
    >
      <header className="assistant-tile__header">
        <h2 id={`${model.id}-title`}>{model.title}</h2>
        {model.statusLabel && (
          <span aria-atomic="true" className="assistant-tile__status" role={statusRole}>
            {model.statusLabel}
          </span>
        )}
      </header>
      <p className="assistant-tile__summary">{model.summary}</p>
      {children}
      <button className="assistant-tile__primary" type="button" onClick={onActivate}>
        Open details
      </button>
    </section>
  );
}
```

Theme values are centralized and selected through `data-theme`; absence of the attribute means
follow the operating system.

```css
:root,
:root[data-theme='light'] {
  color-scheme: light;
  --color-canvas: #f0f5f3;
  --color-surface: #fafdfc;
  --color-text: #0a0c0b;
  --color-text-muted: #4e5050;
  --color-border: #b5bcba;
  --color-control-border: #68716e;
  --color-accent: #226b5e;
  --color-accent-foreground: #fafcfc;
  --color-info: #0060a6;
  --color-info-foreground: #fafcfc;
  --color-success: #006425;
  --color-success-foreground: #fafcfc;
  --color-warning: #6e4b00;
  --color-warning-foreground: #fafcfc;
  --color-critical: #902824;
  --color-critical-foreground: #fafcfc;
  --color-focus: #0060a6;
  --shadow-rest: 0 1px 2px rgb(10 12 11 / 0.08);
  --shadow-raised: 0 8px 24px rgb(10 12 11 / 0.12);
}

:root[data-theme='dark'] {
  color-scheme: dark;
  --color-canvas: #171b1a;
  --color-surface: #202624;
  --color-text: #e9ece8;
  --color-text-muted: #b7c1bc;
  --color-border: #4c5954;
  --color-control-border: #74827c;
  --color-accent: #7ec2b3;
  --color-accent-foreground: #13211e;
  --color-info: #91b9f8;
  --color-info-foreground: #101c2a;
  --color-success: #75c99a;
  --color-success-foreground: #10231a;
  --color-warning: #e7b65c;
  --color-warning-foreground: #261a08;
  --color-critical: #f0928a;
  --color-critical-foreground: #2a1110;
  --color-focus: #a9c1ff;
  --shadow-rest: 0 1px 2px rgb(0 0 0 / 0.28);
  --shadow-raised: 0 10px 28px rgb(0 0 0 / 0.36);
}

@media (prefers-color-scheme: dark) {
  :root:not([data-theme]) {
    color-scheme: dark;
    --color-canvas: #171b1a;
    --color-surface: #202624;
    --color-text: #e9ece8;
    --color-text-muted: #b7c1bc;
    --color-border: #4c5954;
    --color-control-border: #74827c;
    --color-accent: #7ec2b3;
    --color-accent-foreground: #13211e;
    --color-info: #91b9f8;
    --color-info-foreground: #101c2a;
    --color-success: #75c99a;
    --color-success-foreground: #10231a;
    --color-warning: #e7b65c;
    --color-warning-foreground: #261a08;
    --color-critical: #f0928a;
    --color-critical-foreground: #2a1110;
    --color-focus: #a9c1ff;
    --shadow-rest: 0 1px 2px rgb(0 0 0 / 0.28);
    --shadow-raised: 0 10px 28px rgb(0 0 0 / 0.36);
  }
}

.assistant-tile {
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  border-radius: 14px;
  box-shadow: var(--shadow-rest);
  color: var(--color-text);
  transition:
    border-color 120ms cubic-bezier(0.2, 0, 0, 1),
    box-shadow 120ms cubic-bezier(0.2, 0, 0, 1),
    opacity 120ms cubic-bezier(0.2, 0, 0, 1);
}

.assistant-tile[data-attention='actionable'],
.assistant-tile[data-attention='critical'] {
  border-inline-start-width: 2px;
}

.assistant-tile[data-attention='actionable'] {
  border-inline-start-color: var(--color-accent);
}

.assistant-tile[data-enter='actionable'] {
  animation: tile-enter 180ms cubic-bezier(0.2, 0, 0, 1) 1;
}

.assistant-tile[data-attention='critical'] {
  border-inline-start-color: var(--color-critical);
}

.assistant-tile:focus-within {
  outline: 2px solid var(--color-focus);
  outline-offset: 2px;
}

@keyframes tile-enter {
  from {
    opacity: 0;
    translate: 4px 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .assistant-tile {
    animation: none;
    scroll-behavior: auto;
    transition-duration: 80ms;
    transition-property: color, background-color, border-color, opacity;
  }
}
```

The production component will use the project icon registry rather than emoji, split live-region
announcements from persistent text to prevent duplicate speech, and validate all main/renderer IPC
payloads before state changes.

## 13. StyleSeed Studio direction gate

The state machine, accessibility contract, notification lifecycle, and semantic roles above are
direction-independent. StyleSeed Studio requires one human-selected visual direction before token
and component implementation is frozen.

### Native — Quiet Windows Utility

| Field | Decision |
| --- | --- |
| Lane | `native` |
| Promise | A familiar Windows utility that remains almost invisible until the next useful action. |
| Grammar | `consumer-service` |
| Recipe | `calm-consumer` |
| Palette | `quiet-mineral` |
| Composition | Independent edge-snapped tile windows; compact horizontal hierarchy; expanded detail grows inward from the edge. |
| Navigation chrome | Tray is the control plane; local context menus and configurable shortcuts expose secondary functions. |
| Type and material | System typography, quiet mineral surfaces, restrained border, platform-familiar menus and controls. |
| Asset direction | No generated imagery; code-native line icons and system materials only. |
| Motion direction | Silk-restrained fades and direct geometry; no overshoot. |
| Signature move | Edge-aware three-size toggle that always preserves the tile's logical anchor. |
| Tradeoffs | Lowest learning cost and implementation risk, but the least distinctive product identity. |
| Cost / risk | Low / low |

### Signature — Attention Spine (selected)

| Field | Decision |
| --- | --- |
| Lane | `signature` |
| Promise | A calm tile whose thin attention spine makes urgency legible without turning the desktop into a dashboard. |
| Grammar | `consumer-service` |
| Recipe | `calm-consumer` |
| Palette | `quiet-mineral` |
| Composition | Independent tiles share a precise leading spine; content aligns to it, and focused detail unfolds inward without moving neighboring tiles. |
| Navigation chrome | Tray and shortcuts remain global; each tile exposes a compact local action rail only while focused. |
| Type and material | System text with a slightly editorial time/priority column, low-chroma mineral surfaces, and one-pixel tonal separators. |
| Asset direction | No raster media; a custom code-native icon set and state-spine geometry carry identity. |
| Motion direction | The state marker travels once into the local action row, then becomes static; reduced motion swaps state instantly. |
| Signature move | `Attention transfer`: activation moves emphasis from the spine to the exact action without resizing the tile. |
| Tradeoffs | Stronger identity and clearer cross-tile consistency; requires a new shared tile primitive and careful focus choreography. |
| Cost / risk | Medium / medium |

### Experimental — Desktop Margin

| Field | Decision |
| --- | --- |
| Lane | `experimental` |
| Promise | A quiet desktop margin where a few assistants dock as notches and open into a readable side sheet. |
| Grammar | `editorial-reading` with `consumer-service` fallback |
| Recipe | `editorial-authority` |
| Palette | `quiet-mineral` |
| Composition | A narrow per-display edge rail owns collapsed tiles; compact tiles project inward, while expanded content becomes a page-like margin. |
| Navigation chrome | The margin provides source cycling and spatial memory; tray remains the recovery/settings entry point. |
| Type and material | Stronger typographic rhythm, time-aligned rows, paper/mineral surfaces, almost no card chrome. |
| Asset direction | No generated imagery; code-native ticks, dividers, and typography create the spatial language. |
| Motion direction | One restrained rail-to-sheet continuity transition; direct manipulation remains immediate. |
| Signature move | A tile keeps its edge notch visible while detail opens, preserving where it came from across monitors. |
| Tradeoffs | Highest spatial clarity and distinctiveness, but increased complexity around mixed DPI, hit testing, z-order, and multi-display rails. |
| Cost / risk | High / high |

The project owner selected `Attention Spine` on 2026-09-01 because it balances calm eight-hour
visibility, local state legibility, recognizable product identity, accessibility, and incremental
reuse of the existing desktop runtime. Rejected directions remain recorded for audit history and
must not be averaged into the selected language. The selected direction is compiled into production
tokens, components, scene tests, and a StyleSeed score/review cycle with a hard floor of 85.

## Refactor disposition

| Existing area | Decision | Reason |
| --- | --- | --- |
| Grid snap and layout persistence | Reuse behind a geometry service | Valuable behavior; visual grid becomes opt-in and move-only |
| Multi-display window lifecycle | Reuse and harden | Existing foundation matches the new runtime goal |
| Tray and global shortcuts | Reuse through dedicated modules | Required alternate entry points and recovery controls |
| Crash marker, reload limit, and backups | Reuse and test | Direct match for autonomous recovery requirements |
| Schedule, reminders, summaries, device and sync services | Reuse where contracts/tests hold | Product logic survives visual replacement |
| Full-screen `ResponsiveGridLayout` shell | Replace | Encodes the obsolete dashboard-first product model |
| Default five-widget layout | Remove after migration | Conflicts with a few persistent tiles |
| Cyan/glow widget chrome and decorative corners | Remove | Conflicts with calm, semantic, long-duration use |
| Main-process and renderer monoliths | Split incrementally | Reduce coupling without a risky all-at-once rewrite |
| Legacy saved layouts | Migrate through a versioned adapter | Preserve user data without extending the old model |

## Verification gates after direction selection

| Gate | Pass condition |
| --- | --- |
| Code | Type check, unit/integration tests, production build, validated IPC, and no new lint violations |
| Deterministic StyleSeed | Score at least 85; no hard-coded component colors, arbitrary spacing, `transition: all`, missing reduced-motion path, suppressed focus, or unlabeled icon control |
| Visual | Light/dark/system, collapsed/compact/expanded, Dormant/Aware/Actionable/Critical/Focused, mixed wallpaper contrast, 100%/150%/200% scale |
| Temporal | Actionable entrance plays once; Critical remains static; reduced motion has no transform/scale/loop; no event changes tile size |
| Accessibility | WCAG 2.2 AA contrast, keyboard-only completion, screen-reader announcements, forced colors, 200% text zoom |
| Human | The selected direction is accepted after reviewing real rendered states, not a mock-only description |
