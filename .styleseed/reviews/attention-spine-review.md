# Attention Spine — StyleSeed review and score

Date: 2026-09-02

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

- Normal state is neutral; semantic colors are isolated to the spine, icon, local label, and bounded message surfaces (`theme.css`, `AssistantTile.css:39–48`, `ScheduleTile.tsx:313`).
- Critical uses color, warning icon, heading, and explanatory text (`ScheduleTile.tsx:313–320`).
- Actionable uses one entrance animation and then remains still (`AssistantTile.css:65–79`). Loading skeletons are static.
- Empty, loading, error, due-reminder, focused, capture, maintenance, and feedback states are present (`ScheduleTile.tsx:118`, `256`, `313`, `334`, `377`, `401`).
- Icon-only controls have accessible names; keyboard focus is visible; the hidden live region reports state/title changes without announcing the minute-by-minute countdown (`AssistantTile.tsx:32`, `ScheduleTile.tsx:197–222`, `AssistantTile.css:638`, `765`).
- Both OS preference and explicit preview override remove meaningful motion; Windows forced-colors mode preserves borders, focus, and state distinction (`AssistantTile.css`).
- Exact 48×48, 320×112, and 400×520 renders were inspected in light, dark, Focused, Critical, and reduced-motion variants under `renders/`.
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

No score-blocking finding remains. Evidence-run binding is intentionally deferred until the implementation source roots are committed; the official gate refuses to bind dirty source roots by design.
