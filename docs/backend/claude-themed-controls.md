# Claude handoff · Themed dropdowns and calendars

The owner selected Claude to integrate the controls. Work in apps/web, tests/e2e and docs/frontend. Preserve current edits, including the lookup migration. The owner handles all Git writes and deployment. Codex installed react-aria-components 1.23.0 and @internationalized/date 3.12.4 in @pm/web and updated the shared lockfile. Use those versions and the existing Radix dialogs, sheets, action menus and Lucide icons. No dependency installation is needed in this workspace.

## Start with the current working tree

1. Read the master specification, docs/backend/claude-lookups.md and the 0.21.1 contract. Apply migrations through 018 on the isolated development stack. Use the real API and the existing LookupsGate, useCatalog and scoped queries. Do not restore removed constants to fix tests or compile errors. Finish migrating remaining consumers first.
2. Run node scripts/audit-web-controls.mjs from the repository root. At audit time the production tree had one shared native select in design-system/field.tsx, 33 Select uses, 18 date inputs and one datetime-local. Rerun as the tree changes. Include dev/Gallery.tsx separately.
3. Build shared typed controls under src/design-system. Prove a short list, long list and calendar in the gallery and inside a Radix modal before migrating every screen. Avoid a separate style per screen.

## Control behavior

| Component | Implementation and behavior |
|---|---|
| Choice field | Compose React Aria Select, Button, SelectValue, Popover, ListBox and ListBoxItem. Use stable string keys and a typed value-change callback. Include readable label, chevron, visible selected check, keyboard typeahead and scroll-to-selection. Keep explicit “Unassigned”, “All” and clear actions distinct from a required field with no selection. Preserve null versus omitted API fields. |
| Searchable choice field | Compose ComboBox, Input, Button and a matching listbox. Use for timezones, projects, people and long lists. Keep search text separate from selected ID. Filter small loaded lists locally, use scoped server search and cursor pagination for large record sets. Cancel obsolete requests, preserve the current label across pages, distinguish loading, empty and failure, and offer Retry. Arbitrary text never saves as an ID. Retain multi-owner selection and permission rules. |
| Calendar field | Compose DatePicker, Group, DateInput, DateSegment, Button, Popover, Dialog, Calendar, CalendarGrid and CalendarCell. Provide a month heading, named previous/next buttons, today indicator, selected date, disabled limits and a clear action when optional. Support keyboard entry, month/year navigation and leap days. Match project calendars with Monday-first weeks. |
| Range and time fields | Use DateRangePicker for a closed report range. Keep independent From and To where either filter may be empty. For manual time logs use date and time segments at minute precision with an explicit timezone label. Retain existing instant conversion and validate nonexistent local times. |
| Other controls | Use shared themed checkbox and radio visuals with readable focus and disabled states. Preserve indeterminate bulk selection and accessible swatch names. Keep the platform file input behind the themed attachment button and drop zone. Retain semantic HTML, browser autofill and the accessible one-time-code input. |

Use a typed option model with id, label, disabled and optional secondary text. Transform catalog.options(group) and scoped records into data. Replace CatalogOptions and SpecialtyOptions fragments at the source. Do not scrape option children, manufacture change events or use a native popup behind a styled trigger. Preserve server ordering, disabled historical values and existing Field label, hint and error associations. Respect server capabilities separately from available choices. Do not fabricate fallback lists.

## Calendar data and saves

- GET /api/v1/lookups now includes reportRanges and weekdays. Add these to the existing catalog adapter. Replace the literal 7/30/90 list in ReportsPage with the API labels and Number(code) inclusive days, ending on project today. Replace ProjectSchedule's WEEKDAYS array using API labels matched by ISO weekday code, Monday 1 through Sunday 7. Maintain column and date alignment. If a group is unavailable, disable the dependent shortcut or show retry, never substitute a static array.
- Keep the project calendar and timeline as task views. Retain server paging, project timezone, URL filters, task links and mobile agenda. Apply the same calendar styling. For date-only values use parseDate and CalendarDate.toString() to round-trip YYYY-MM-DD. Avoid converting deadlines through UTC timestamps. Keep min/max, required, clear and cross-field validation. Update both closed-range URL values together.
- TaskProperties currently uses CommitInput. Opening a popover or moving between date segments must never save. Commit one validated value on deliberate selection or confirmation, cancel drafts on Escape and keep conflict rollback. Never submit a parent form from a picker button.

## Visual and interaction details

Use src/styles/index.css tokens for both themes. Match h-control (36px comfortable, 32px compact), rounded-md, bg-surface, border-control, text-ink and text-muted. Use the existing accent for focus, accent-soft with accent-soft-ink for selected rows and a checkmark independent of color. Use rounded-lg, border-border, shadow-lg and the existing 120–180 ms motion with reduced-motion support for popovers. Keep the active month readable, align day numbers and distinguish today from selection. Provide 44px touch targets where possible.

Size popovers to the anchor with viewport collision handling. Scroll the list internally. Use a full-width sheet on small screens when needed. Verify click, touch, wheel, Tab, arrows and Escape inside Dialog and Sheet. The first Escape closes the picker and restores trigger focus. The parent stays open. Resolve portal containment and scroll locking without disabling the parent focus trap. Test at 200% zoom and in both densities.

## Migration checklist

- People invitation, edits and specialty reset. Settings and CreateProjectDialog timezones. Bugs, Reports and Planning project selectors.
- CreateProjectDialog, CreateTaskDialog, TaskFilters, WorkflowDialog, MyWorkPage and TaskProperties. Include sprint, milestone, member, status, sort, priority and type controls.
- SprintsPanel dates and carry-over. Marketing dialogs, TaskSheet and OwnersPicker. TaskSections manual time. ProjectTaskList bulk selection and checklist toggles.
- Replace Playwright selectOption calls with accessible trigger and option interactions. Update date fill helpers, related Testing Library assertions and gallery examples. Test real success, clear, obsolete selection, offline, empty, loading, denied, stale and disabled states. Verify focus restoration, no duplicate saves, no date shifts and no hardcoded fallback after a failed lookup. Test a changed database label and report range without rebuilding.

## Evidence before handoff

Run node scripts/audit-web-controls.mjs --check. It flags explicit native picker tags and literal date/time/color types, including wrappers. It excludes tests, dev and library internals. Review dynamic props and the rendered UI separately. Keep accessible hidden form internals from the library.

Run npm run typecheck --workspace @pm/web, npm run lint --workspace @pm/web, npm test --workspace @pm/web, npm run build --workspace @pm/web, npm run bundle:report --workspace @pm/web and authorized npm run test:browser. Keep calendar imports off the sign-in path. Compare initial compressed JS against the 250 KB budget. Document actual outcomes, screenshots, accessibility checks and unresolved issues in docs/frontend. Include 320, 390, 768, 1024, 1440 and 1920px, light and dark, keyboard and touch. Leave merging and release to the owner.
