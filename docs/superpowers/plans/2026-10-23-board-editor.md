# Board editor implementation plan

**Goal:** Make large board layouts inspectable and editable, permit intentional attachment overlays, and keep hex inserts aligned across the assembled board.

**Architecture:** Extend the existing React/SVG editors with a shared viewport hook and toolbar. Reuse the existing attachment form in a visible selection inspector; identify board tiles by stable piece IDs. Keep mounting validity separate from front-view overlap. Plan all hex slots from a common lattice and use the same slot geometry for previews and exports.

**Constraints:** Preserve existing staged work and saved projects. Work in this checkout because it contains the active application changes. No new dependencies. Board settings that affect all tiles must be labeled as shared. Do not claim physical stacking support or complete seam continuity unless the exported geometry supports it.

- [x] Add bounded cursor-centered SVG zoom, pan, fit, and selection focus to both 2D board editors; test viewport math and verify drag coordinates in browser.
- [x] Show attachment details outside the scrolling catalog; select board tiles from either editor and show dimensions, slot count, editable shared settings, print/remove controls.
- [x] Add explicit intentional footprint-overlap setting and drawing order controls; preserve mount validation, save/load and undo; test behavior.
- [x] Fix the hex planner's lattice/edge omissions; regression-test top rows, horizontal/diagonal joins, several patterns and arbitrary tile counts, preserving preview/export consistency.
- [x] Run affected tests, typecheck/build, browser smoke checks, and independent review.

Review focus: zoomed dragging and picking; selection obscured by catalog scroll; overlay persistence and missing mount warnings; old hex layouts; slots clipped by seams or mounting holes.

Validation: viewport/overlap regressions, actual continuous mesh checks, 48-tile interiors, independent geometry review, isolated browser smoke checks (including individual piece print filtering), typecheck and production build. Full suite is rerun after the final mounting changes.
