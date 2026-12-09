# ADR 0001 — Frontend stack and conventions

- Status: Accepted (frontend owner) · Date: 2026-12-08 · Owner: Claude Code
- Context: spec §04 recommends React, strict TypeScript, Vite, React Router, Tailwind, Radix-style primitives,
  Lucide, TanStack Query/Table/Virtual, dnd-kit, React Hook Form + schema validation, Motion, a light chart library,
  Vitest, Playwright and axe. Versions were checked against the npm registry on 2026-12-08 and pinned exactly.

## Decisions

| Area | Decision | Notes |
|---|---|---|
| Runtime | React 19.3.1, React Router 8.5.3 (data router, `lazy` routes) | Router API is compatible with v7 patterns used here |
| Build | Vite 8.4.1 + `@vitejs/plugin-react` 6.3.1, Tailwind CSS 4.3.5 via `@tailwindcss/vite` | |
| Language | TypeScript **6.0.3** (not 7.x) | `typescript-eslint` 8.75 supports `<6.1`; TS 7 (native) would break type-aware linting. Re-evaluate when typescript-eslint supports 7. Root workspace keeps its own TS 5.9 for contract checks. |
| Lint | ESLint 10.16 + typescript-eslint strict + react-hooks 7 | `eslint-plugin-jsx-a11y` 6.10 does not support ESLint 10 (peer range ≤9) and ESLint 9 is end-of-life, so jsx-a11y is **not** used. Accessibility is enforced at runtime instead: axe-core in component tests and @axe-core/playwright (WCAG 2.2 AA incl. contrast) on real pages in both themes. |
| Primitives | `radix-ui` 1.8.4 (unified package) wrapped in `src/design-system` | Shadcn-style local wrappers; no copied proprietary assets |
| Server state | TanStack Query 5.108.6 | One adapter, scoped keys, cancellation, optimistic transition with rollback |
| Icons / font | lucide-react 1.89.0; `@fontsource-variable/inter` (self-hosted, unicode-range subsets) | No external font/CDN requests |
| Tests | Vitest 5.1.2 + jsdom 31 + Testing Library; Playwright 1.65.2 using the installed Chrome channel | No MSW yet: unit tests stub `fetch` locally; integration runs hit the real API only |
| Deferred | TanStack Table/Virtual, dnd-kit, React Hook Form + zod, Motion, chart library | Added only in the slice that uses them (spec §04: no unused/overlapping libraries) |

## Conventions

- Typed API adapter over generated `paths`; DTO aliases only in `src/api/contract.ts`.
- No authentication data or domain data in Web Storage. The single exception is non-sensitive UI preferences
  (`src/lib/ui-preferences.ts`), enforced by ESLint `no-restricted-globals/properties`.
- Status always conveyed by icon + text. Motion via CSS tokens (120–260 ms) collapsed to 0 under `prefers-reduced-motion`.
- Overlays restore focus to their invoker via `useReturnFocus` (Radix only restores to its own `Trigger`).
- Token deviation: `--muted` light is `#5B677B` instead of the spec's `#64748B`, which measures 4.31:1 on the hover
  surface (below AA). Logged in `ui-handoff.md`; proposed as a spec amendment to the owner.

## Consequences

- Dependency installation: Codex's root workspace install hoists `apps/web` dependencies; `apps/web` keeps its own
  TS 6 because the root pins TS 5.9. Any change to `apps/web/package.json` needs a Codex lockfile sync.
