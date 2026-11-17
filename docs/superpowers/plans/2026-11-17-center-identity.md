# Center identity implementation plan

**Goal:** Apply the user's Center brief to the existing desktop app in one reviewable visual pass.

**Architecture:** Keep the HTML/CSS/JS dashboard and Swift shell. Preserve provider adapters, navigation, native bridge, bundle identifier, and process lifecycle. Render the custom brand mark deterministically with AppKit circles; existing interface icons remain local Font Awesome assets.

**Spec:** `docs/center-theme-brief.md` (user-supplied design).

## Constraints and decisions

- Center is the confirmed name; warm charcoal, ivory, and muted sage are the first palette.
- Reduce the branding area; task titles and live states get the screen space.
- Preserve distinct blue, amber, green, and red labels. Ready means a turn ended, not success.
- No resting animation; short hover/state transitions respect reduced motion.
- The return point is a later feature, not part of this change.
- Keep the existing project path and internal bundle ID to avoid moving user work or losing native identity. Install as `Center.app`; archive the old generated bundle outside Applications for rollback.

## Task 1: Dashboard and brand artwork

- [x] Update `public/index.html`, `public/style.css`, and presentation-only copy/markup in `public/app.js` for the quieter task-focused layout.
- [x] Update `desktop/BuildIcon.swift` to render an irregular, center-weighted ivory point field with a solid sage center. Use fewer, larger dots at 16/32-point sizes. Export PNG brand assets to `public/brand/` and an icon size sheet for inspection.
- [x] Add only those explicit PNG paths to the static allowlist and MIME map in `server.mjs`; update the existing integration test to check the branded page and real PNG response.
- [x] Inspect actual 16/32/64 sizes and native window layout, long titles, idle toggle, keyboard focus, unavailable state styling, and reduced-motion CSS. No tests that just mirror CSS declarations.

## Task 2: Desktop identity and delivery

- [x] Rename visible native window/menu/startup/error copy and bundle display name to Center; build `Center.app` with the new icon. Preserve internal compatibility names.
- [x] Update README and desktop notes, including build/install path and design rationale.
- [x] Run `npm test`, `git diff --check`, and build/signature validation. Quit the old app, archive its generated bundle, install and launch Center.
- [x] Verify both providers, exact Claude chat navigation, native full screen, quit/relaunch and process cleanup. Save a desktop preview and icon size sheet.

## Review focus

Readable secondary text; long task titles; meaning of Ready; small icon clarity; rename must not leave two active app instances. Existing process lifecycle tests remain the regression checks.

## Follow-up prompted by live use

The user flagged an old blocked background job as a false input alert. Claude still listed a September 1 saved job as blocked on November 17, with no tasks in flight in its saved state. Ruling: background `blocked` maps to Paused and is available under Include inactive; it does not establish a current input request. This is a conservative UI policy for an ambiguous source state, not a claim that every blocked job is historical. Explicit waiting still raises attention and running jobs remain visible. Tests for mapping and projection failed before this correction and pass after it. Source job data remains untouched.

Review: separate read-only review found no actionable brand/packaging defects, but noted the blocked-state inference above. Native keyboard focus behavior follows the system WebKit setting; focus CSS and reduced-motion styling were inspected. Provider unavailability remains covered by projection tests and existing state styling.
