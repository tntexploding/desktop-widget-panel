# Attention Spine — StyleSeed review and score

Date: 2026-09-03

Artifact: `attention-spine`

Rule set: `consumer-service × product-ui × ai-assistant × detail × calm-consumer × quiet-mineral × minimal-mono`

## Outcome

**StyleSeed score: 97 / 100 (A)** — above the project floor of 85.

| Category | Score |
| --- | ---: |
| Color discipline | 16 / 16 |
| Hierarchy and typography | 15 / 16 |
| Layout and rhythm | 12 / 12 |
| Cards and elevation | 9 / 10 |
| States and accessibility | 18 / 18 |
| Motion and interaction | 6 / 6 |
| Coherence | 12 / 12 |
| Distinctiveness | 9 / 10 |

The one-point craft deductions are intentional: compact metadata still relies on the platform CJK fallback rather than a bundled type family; the settings popover uses a stronger elevation than the resident surface; and the calendar glyph is conventional even though the four-pixel Attention Spine is product-specific.

## Review evidence

- Normal state is neutral; semantic colors are isolated to the spine, local icon/label, thin topic priority edge, and bounded message surfaces (`theme.css`, `AssistantTile.css`, `MonitoringPanel.tsx:60`).
- Critical uses color, warning icon, heading, and explanatory text (`ScheduleTile.tsx:230`).
- Actionable uses one entrance animation and then remains still (`AssistantTile.css:65–79`). Loading skeletons are static.
- Empty, loading, error, due-reminder, focused, schedule-editing, captured-action, message-monitoring, and feedback states are present (`ScheduleTile.tsx:194–252`, `AgendaItemEditor.tsx`, `ActionsPanel.tsx`, `MonitoringPanel.tsx`).
- Icon-only controls have accessible names; keyboard focus is visible; the hidden live region reports state/title changes without announcing the minute-by-minute countdown (`AssistantTile.tsx`, `ScheduleTile.tsx:170–196`, `AssistantTile.css`).
- Both OS preference and explicit preview override remove meaningful motion; Windows forced-colors mode preserves borders, focus, and state distinction (`AssistantTile.css`).
- Exact 48×48, 320×112, and 400×520 DIP renders at 2× raster density were inspected in light, dark, Focused, Critical, reduced-motion, agenda-editing, future-overview, captured-action, and monitoring variants under `renders/`.
- Playwright verified both size directions, Escape from editing, a 6.5-second fade start, removal at 7 seconds, and zero browser console errors.
- Deterministic StyleSeed scan: **0 findings** (`deterministic.json`).

## Resolved during review

1. Replaced direct component dimensions with semantic spacing, icon, control, and geometry tokens.
2. Removed the indefinite loading shimmer.
3. Prevented the screen-reader live region from announcing countdown changes every minute.
4. Made Escape close the settings popover before changing tile size.
5. Added a visible focus ring for visually hidden theme radio controls.
6. Replaced the legacy purple/blue neon tray and package icon with the code-native Attention Spine mark.
7. Reflowed native windows when display scale or work-area metrics change, preserving a reachable edge anchor.
8. Restored strong preload typing, failure feedback, and persistence-before-broadcast ordering for tile settings.
9. Removed the obsolete `react-grid-layout` runtime dependency and its unused transitives.
10. Replaced the one-way size cycle with independent enlarge and shrink controls.
11. Added non-destructive local overrides for every agenda item, including course notes, edit, hide, restore, and reset.
12. Promoted quick captures into a complete Actions panel and added a calm information-monitoring panel for future QQ aggregation.
13. Removed maintenance UI from the resident tile and moved backup, recovery, directories, logs, and restart controls into the tray menu.
14. Added a one-way status fade beginning at 6.5 seconds with removal at 7 seconds and reduced-motion compliance.
15. Replaced scenario-bound role, source, period, and shortcut copy with neutral labels while keeping configured content data-driven.
16. Added a date-grouped future overview with direct editing while preserving the compact “next items” scan path.

No score-blocking finding remains. Evidence-run binding is intentionally deferred until the implementation source roots are committed; the official gate refuses to bind dirty source roots by design.
