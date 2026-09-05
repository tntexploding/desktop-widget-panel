# Settings & Sources — StyleSeed review and score

Date: 2026-09-03

Artifact: `settings-sources`

Rule set: `consumer-service × product-ui × ai-assistant × settings × calm-consumer × quiet-mineral × minimal-mono`

## Outcome

**StyleSeed score: 93 / 100 (A)** — above the project floor of 85.

| Category | Score |
| --- | ---: |
| Color discipline | 16 / 16 |
| Hierarchy and typography | 15 / 16 |
| Layout and rhythm | 11 / 12 |
| Cards and elevation | 9 / 10 |
| States and accessibility | 17 / 18 |
| Motion and interaction | 6 / 6 |
| Coherence | 11 / 12 |
| Distinctiveness | 8 / 10 |

The deductions reflect deliberate limits of this first low-frequency control surface: typography still uses platform CJK fallbacks, several fixed window/control dimensions have not yet been promoted to shared geometry tokens, and no manual NVDA/JAWS pass has been recorded. None blocks the 85-point floor.

## Review evidence

- The surface remains neutral in normal operation. Accent and semantic colors are local to selected navigation, status marks, validation messages, connection results, and primary actions.
- Light-theme text contrast against the primary surface is 19.17:1, 7.93:1, and 5.32:1 for primary, muted, and subtle text. Dark-theme equivalents are 12.92:1, 8.33:1, and 5.91:1.
- Focus rings use the opaque semantic Focus color and reach 6.37:1 in light mode and 8.62:1 in dark mode. Input boundaries use the strong border token and reach 3.29:1 and 3.83:1 respectively.
- The 1040×760 overview, schedule, and dark information screens, plus the 760×720 validation screen, were rendered and inspected at actual pixels. The narrow render has no horizontal page or panel overflow.
- Loaded, empty, disabled, busy, success, warning, validation-error, connection-failure, and destructive-confirmation states are present. Critical messages combine semantic color, an icon, and explanatory text.
- Native controls provide their accessible names and keyboard behavior. The manual-event dialog moves focus inside, traps Tab/Shift+Tab, makes background regions inert, closes with Escape, and restores focus to its trigger.
- Status messages use live-region roles. Toasts remove themselves after seven seconds and remain manually dismissible.
- `prefers-reduced-motion` removes transition and animation motion; forced-colors mode preserves control boundaries, state marks, and focus.
- Playwright exercised save-valid, reject-invalid, and read-only connection-test paths. Connection tests did not enable a source or dirty the saved draft, invalid relay data remained unsaved, and the browser console reported zero errors after the final accessibility pass.

## Deterministic scan

`settings-sources-deterministic.json` confirms that the artifact contract, generated manifest, bundle hashes, registered source paths, semantic colors, focus treatment, reduced-motion handling, and icon labels are valid. The scanner reports warning-level `SS002` findings for fixed CSS geometry such as target sizes and window breakpoints. Principal layout dimensions are already named custom properties and spacing uses the shared token scale; the remaining fixed values are recorded as non-blocking normalization work rather than hidden by excluding the component stylesheet.

## Evidence files

- `renders/settings-overview.png`
- `renders/settings-schedule.png`
- `renders/settings-information-dark.png`
- `renders/settings-validation.png`
- `renders/settings-event-dialog.png`
- `settings-sources-deterministic.json`

## Known verification boundary

Native Electron path pickers and real QQ/relay endpoints were intentionally not exercised in the browser preview. A Windows screen-reader matrix and official evidence-run binding remain future acceptance work; the evidence gate intentionally cannot bind uncommitted implementation source roots.
