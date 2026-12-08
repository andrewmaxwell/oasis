# CLAUDE.md — Oasis Diaper Ministry Manager

Steering file for AI assistants and new contributors. Read this before making changes.

> **Companion docs:** [docs/ISSUES.md](docs/ISSUES.md) (known defects, prioritized) ·
> [docs/ROADMAP.md](docs/ROADMAP.md) (enhancements toward modern best practices & better UX)

---

## 1. What this app is

Oasis is an internal admin tool for a non-profit that distributes diapers to refugee
families. A handful of staff and volunteers use it to:

1. Maintain a roster of **families** (`parent`) and their **children** (`kid`, each with a
   diaper size), plus the **volunteers** who deliver to them (`deliverer`).
2. Once a month, snapshot that roster into an **order** (`order_record`) — freezing which
   families, which kids, which diaper sizes, and which deliverer, so the historical record
   isn't rewritten when the roster changes later.
3. Produce the operational outputs: per-size diaper totals, per-zip and per-deliverer
   breakdowns, printable 4"×2" address labels, and pre-filled `mailto:` emails to
   deliverers.

**Audience reality check:** users are non-technical volunteers, often on phones or tablets,
sometimes in a car mid-delivery. The data is PII about refugee families — names, addresses,
phone numbers, country of origin, and estimated household income. Both facts should drive
design decisions.

## 2. Stack

| Layer | Choice |
| --- | --- |
| Build | Vite 8 (Rolldown), TypeScript 5.9 (strict), ESM |
| UI | React 19, MUI 9 (`@mui/material`, `@mui/x-data-grid` v9), Emotion |
| Routing | `react-router-dom` 7, **hash router** (`createHashRouter`) |
| Forms | `react-hook-form` 7 |
| Server state | TanStack Query 5 (`@tanstack/react-query`) |
| Backend | Supabase (Postgres + Auth + Realtime + Edge Functions/Deno) |
| Hosting | GitHub Pages via GitHub Actions, served under `/oasis/` |
| Lint | ESLint 10 flat config, `@eslint-react` + Prettier (`singleQuote`, `bracketSpacing: false`) |

`base: '/oasis/'` in [vite.config.ts](vite.config.ts) and the hash router exist **because of
GitHub Pages** — it can't do SPA server-side rewrites. Don't switch to `createBrowserRouter`
without also changing hosting.

## 3. Repo layout

```
src/
  main.tsx                 Root render; MUI dark theme + CssBaseline
  App.tsx                  Route table (lazy-loaded), session gate
  supabase.ts              THE ONLY module that talks to Supabase. All queries live here.
  types.ts                 Hand-written DB row/insert/update types + form field types
  queryClient.ts           The QueryClient and the `queryKeys` map — the only place keys live
  hooks/                   One hook per data-loading concern (useParent, useKid, useTable…)
  components/
    Oasis*.tsx             The shared design-system layer (Form, Table, TextField, Select, Switch)
    cellRenderers.tsx      DataGrid cell renderers (links, chips, map/tel/mailto anchors)
    pages/                 One file per route; each default-exports its page component
  utils/                   Pure functions only; each has a colocated *.test.ts
supabase/
  functions/user-management/index.ts   Deno edge fn wrapping supabase.auth.admin.*
dataModel.sql              Schema + views (hand-applied; NOT a migration system)
scripts/                   One-off Node scripts: fake data, prod import, policy generation
```

## 4. Architecture, in the order data flows

### Data access
Every Supabase call goes through [src/supabase.ts](src/supabase.ts). Pages and hooks never
import `createClient`. Keep it that way — it's the single seam for adding typed clients later.

Above that seam sits **TanStack Query**. Reads are `useQuery` (wrapped in a hook under
`src/hooks/`), writes are `useMutation` in the page. The rule that makes this work: a
mutation invalidates the keys it affected, and **every key comes from `queryKeys` in
[src/queryClient.ts](src/queryClient.ts)** — never an inline array, or the invalidation
silently misses. Defaults are 30 s `staleTime`, two retries with backoff, and
refetch-on-focus.

Two families of read helpers:
- `getAllRecords` / `getRecord` / `getTableCount` — raw tables, always filtered by
  `is_deleted = false`. `getAllRecords` takes an optional `SortSpec[]`.
- `getView('some_view')` and the specific `get*Orders` helpers — read from SQL **views**
  that pre-join and pre-aggregate. Views end in `_view` or `_options`.

**A count must agree with the list it summarizes and with the order.** A row's own flags are
not the whole rule: a kid can be active while the family holding them is deactivated or
deleted, and the Kids list and the order roster both drop that child. Counting the raw table
put them back on the dashboard (ISSUES #8, then #48). `COUNT_SOURCE` in `supabase.ts` routes
each dashboard count to its source, and the kid count reads `rostered_kid_view` — kid columns
filtered to live, active parents — so the same `is_active` / `is_deleted` filters still mean
what they meant. A new count belongs behind a view that encodes the same rule, not behind a
second copy of it in TypeScript.

**Sorting is the database's job.** Views carry their own `ORDER BY`; reads of raw tables
pass a `SortSpec[]` to `getAllRecords`. Pages render rows in the order they arrive and don't
re-sort. The house rule for anything with an `is_active` flag is active first, then
alphabetically, and a new list should follow it. (`ORDER BY` inside a view isn't contractual
in SQL, but Postgres preserves it at this size — ISSUES #47.) `e2e/fixtures/database.ts`
mirrors these orderings; keep it in step or the suite and production disagree about what's
at the top of a list.

### Soft deletes
Nothing is ever hard-deleted from the UI. `softDelete()` sets `is_deleted = true`. Every
read path must filter it out. `hardDelete()` exists but is unused — leave it that way.

The confirm dialogs say "This cannot be undone," which is **not true** and is listed as a
UX defect in ISSUES.md.

### The orders snapshot
This is the core domain concept and the easiest thing to break.

- `order_record` — the order itself (date of order, date of pickup, notes).
- `order_parent` — which families were in it, and **who was assigned to deliver**, copied
  from `parent.deliverer_id` at snapshot time.
- `order_kid` — one row per child, with `diaper_size` and `diaper_quantity` **copied** at
  snapshot time.

Quantities come from a fixed lookup in [src/utils/calcDiaperSizes.ts](src/utils/calcDiaperSizes.ts):
sizes P/N/1 → 75 diapers, sizes 2–7 → 50. Changing a kid's size later must not alter a past
order. That's why the values are denormalized into `order_kid` rather than joined.

`order_parent` and `order_kid` are keyed by `(order_id, parent_id)` and `(order_id, kid_id)`.
Not decoration: without it a write that lands twice appends a second copy of every row and the
order silently double-counts its diapers (ISSUES #14).

Snapshot creation lives in `finishOrder` in
[NewOrderPage.tsx](src/components/pages/NewOrderPage/NewOrderPage.tsx#L34-L70), which picks
the roster — active parents with at least one active kid — and hands it to `createOrder` in
[supabase.ts](src/supabase.ts), a single `supabase.rpc('create_order', …)`. **All three
tables are written by that one Postgres function, in one transaction**; do not split it back
into separate inserts, or a partial failure leaves a half-built order the user gets navigated
into (ISSUES #13). It takes the rows the client computed rather than rebuilding the roster in
SQL, so `calcDiaperSizes.ts` stays the only place the diaper-quantity rule lives, and it is
`SECURITY INVOKER`, so RLS still applies to the caller — keep both that way.

There is no write path to `order_parent` or `order_kid` outside that function, so an order is
immutable once created. Adding one (ROADMAP §14) means another transactional function beside
`create_order`, and it must never write back to `parent`, `kid`, or `deliverer` — that would
undo the point of the snapshot.

The E2E mock implements `create_order` too ([supabaseMock.ts](e2e/fixtures/supabaseMock.ts)),
primary-key conflict included — same standing rule as the views: change the SQL, change the
mock, or the suite stays green while production breaks.

### Errors, loading, and feedback
There is no `alert()` and no `confirm()` in `src/`, and adding one back is a regression.

- **Failures.** `fail()` in `supabase.ts` logs and throws. react-query catches the rejection,
  retries, and the page renders `<ErrorState>` from
  [PageStates.tsx](src/components/PageStates.tsx) — message plus Retry. Mutations report
  through `onError` → error toast.
- **Messages.** `useToast()` ([hooks/useToast.ts](src/hooks/useToast.ts)). Successes
  auto-hide; errors stay until dismissed. One optional inline action per toast.
- **Confirmations.** `useConfirm()` ([hooks/useConfirm.ts](src/hooks/useConfirm.ts)) returns
  a promise. Soft-delete copy must not claim the action is permanent — it isn't.
- **Loading.** `FormSkeleton` / `BlockSkeleton`, not `<CircularProgress />`. `OasisTable`
  takes `emptyMessage`, `error`, and `onRetry`.
- **Render throws** hit `<ErrorBoundary>` in [main.tsx](src/main.tsx).

### Forms
`OasisForm` is a declarative renderer. A page defines a module-level
`FormField<T>[]` array (`id`, `label`, `type`, `width` in a 12-col grid, `options`,
`required`, `multiline`) and `OasisForm` maps each to `OasisTextField` / `OasisSelect` /
`OasisSwitch`. Adding a field to a form = adding one object to that array.

Field arrays must stay **module-level constants**, and so must the `origData` object for a
*new* record — `OasisForm` passes it to react-hook-form's `values`, which resets the form
whenever that reference changes. The blank records in `useParent` / `useKid` etc. are
`useMemo`'d for exactly this reason.

Async select options are an `OptionSource` — `{key, load}` — not a bare function. The `key`
is the query-cache key, so two fields sharing a source share one fetch and a mutation can
invalidate it by name.

Updates send only changed keys via `getDifference(formData, original)`.

A dirty form blocks navigation: `OasisForm` calls `useUnsavedChangesPrompt` in
[hooks/useUnsavedChangesPrompt.ts](src/hooks/useUnsavedChangesPrompt.ts), which wraps
react-router's `useBlocker` plus a `beforeunload` handler. Only one blocker can be active
at a time, so keep it to one `OasisForm` per page. Any mutation that navigates on success
must call `allowNextNavigation()` immediately before `navigate()` — otherwise the user gets
a "discard your changes?" dialog right after the save or delete they just confirmed.

Submitting goes through a mutation, which returns immediately, so react-hook-form's own
`isSubmitting` is useless for keeping Save disabled — pass `submitting={mutation.isPending}`
instead.

### Tables
`OasisTable` wraps MUI `DataGrid` with a custom header (title, count subtitle, quick filter,
and a write-gated "Add" button). Columns are `GridColDef` arrays, also module-level. Cell
rendering is shared through `cellRenderers.tsx`.

That header sits *above* the grid rather than in its `toolbar` slot: the slot has a fixed
height and clipped the search box and Add button on a phone. The cost is that the quick
filter is ours to drive, through the grid's `filterModel`; don't move it back into the slot.

Below `sm` a table shows only the fields in its `mobileColumns` prop (defaulting to the first
two), flexed to fill the width with wrapping cells, so no table needs a sideways scroll.
Adding a column means deciding whether it earns a place on a phone. Two things follow from
hiding columns, both load-bearing: `quickFilterExcludeHiddenColumns: false`, so search still
reaches a zip or phone number a phone isn't showing, and inactive rows get the
`oasis-row--inactive` class and are dimmed, because the "Active" chip is one of the columns
that goes.

### Auth & permissions
Three levels — `readOnly`, `readWrite`, `admin` — stored in Supabase
**`app_metadata.access_level`**. Read via `useCanWrite()` / `useIsAdmin()` in
[src/hooks/useAccessLevel.ts](src/hooks/useAccessLevel.ts).

> **Never move this to `user_metadata`.** Users can write their own `user_metadata` through
> `supabase.auth.updateUser({data})`, so a level stored there can be self-granted — that was
> the original bug (ISSUES.md #1). `app_metadata` is writable only with the service role key,
> which lives solely in the edge function.

Enforcement happens in three places, and the client hooks are the *least* important of them:

1. **RLS policies** — `SELECT` gated on `public.app_can_read()`, writes on
   `public.app_can_write()`. `public.app_access_level()` reads the JWT's `app_metadata` claim
   and falls back to `auth.users`, so stale tokens resolve correctly and an account with no
   assigned level gets nothing. Generated by `scripts/generateTriggersAndPolicies.js`.
2. **The user-management edge function** — verifies the bearer token and requires `admin`.
3. **`useCanWrite()` / `useIsAdmin()`** — UI affordances (hide buttons, disable forms) only.

Treat #3 as cosmetic. If you add a write path, the policy in #1 is what actually protects it.

### Realtime
`useTable` subscribes to Postgres changes and patches the **query cache** (`setQueryData`),
not component state. It's used only by the new-order flow. It handles soft deletes: an
`UPDATE` setting `is_deleted` drops the row.

### Database schema
[dataModel.sql](dataModel.sql) is the source of truth, applied by hand in the Supabase SQL
editor. There is no migration tool and no generated types — `types.ts` is maintained
manually and **will drift**. Triggers, RLS policies, and grants aren't in that file; they're
printed by `node scripts/generateTriggersAndPolicies.js` and pasted in.

The file does not currently run top-to-bottom without edits (ISSUES.md #10, #11).

## 5. Conventions

- **Components:** arrow functions assigned to a `const`, typed via a local `type XProps = {…}`.
  Pages `export default` (needed for `React.lazy`); shared components use named exports.
- **Imports:** relative, with explicit `.ts` / `.tsx` extensions in most files. Be consistent
  with the file you're editing.
- **Formatting:** Prettier, configured in `.prettierrc.json` and enforced through ESLint's
  `prettier/prettier` rule. Single quotes, no bracket spacing (`{foo}` not `{ foo }`).
  `npm run format` fixes code in place; it skips the markdown docs, which are hand-wrapped.
  Run `npm run lint` before committing.
- **Styling:** MUI `sx` prop — MUI 9 removed the system shorthand props (`mb`, `pb`,
  `fontWeight`, `alignItems`), so spacing and layout go in `sx` and nowhere else. No CSS files. The only global CSS is in
  [index.html](index.html) and the injected print styles in `LabelPage`.
- **Utils:** pure, single-purpose, one export per file.
- **Naming:** DB columns are `snake_case` and that leaks all the way into React props and
  types (`first_name`, `is_active`). This is intentional — don't introduce a mapping layer
  for one field.
- **New route:** add an entry to `routeMap` in [src/App.tsx](src/App.tsx) and create the page
  with a default export. Routes get the toolbar and container automatically; `/labels/:id` is
  deliberately outside that wrapper so it can render bare pages for printing.

## 6. Commands

```bash
npm run dev        # Vite dev server on :5173 (--strictPort; see below)
npm run build      # tsc --noEmit then vite build
npm run preview    # serve dist/
npm run lint       # eslint .
```

```bash
npm run typecheck        # tsc --noEmit
npm run check:functions  # deno check on supabase/functions — see below
npm test                 # vitest run
npm run test:watch       # vitest, watching
npm run format           # prettier --write over **/*.{ts,tsx,js}
npm run test:e2e         # playwright, the browser smoke test
```

**`npm run check:functions` is not optional.** `tsconfig.json` scopes to `["src"]`, so the
Deno edge function is invisible to `tsc`, and ESLint's `no-undef` is off for TypeScript. An
undefined identifier in that file will otherwise build, lint, and deploy cleanly and only
fail at runtime.

CI runs lint, typecheck, test, `test:e2e`, `check:functions`, and build. All six pass clean
— keep them that way.

**Tests.** Vitest. [vitest.config.ts](vitest.config.ts) merges the Vite config and adds
`jsdom`, `globals: true` (React Testing Library registers its auto-cleanup only when the
globals exist), and [src/test/setup.ts](src/test/setup.ts) for the `jest-dom` matchers.
Tests sit next to what they cover — `*.test.ts` for `src/utils/`, `*.test.tsx` for
components — and `tsconfig.json` includes them, so `npm run typecheck` covers them too.

Covered today: all of `src/utils/`, plus `OasisForm`. Component tests mount via `renderForm`
in [src/test/renderForm.tsx](src/test/renderForm.tsx), which supplies the providers the form
reaches for. Note it must be a **data** router (`createMemoryRouter`) — plain `MemoryRouter`
has no `useBlocker` and `useUnsavedChangesPrompt` will throw.

**E2E.** Playwright, in [e2e/](e2e/), run separately with `npm run test:e2e` — Vitest
excludes `e2e/**` so `npm test` stays fast and browserless.
[smoke.spec.ts](e2e/smoke.spec.ts) walks the core flow: sign in → add a family → add a
child → create the order → check the frozen totals.
[mobile.spec.ts](e2e/mobile.spec.ts) runs the roster at 390 px and pins the two things that
broke there before (ISSUES #30): the header controls being clipped by the column headers,
and the table overflowing the viewport.
[ordering.spec.ts](e2e/ordering.spec.ts) pins active-before-inactive on the kids list, the
deliverers list, and the deliverer dropdown.
[dashboard.spec.ts](e2e/dashboard.spec.ts) pins the counts against the lists they summarize
(ISSUES #48).
[passwordReset.spec.ts](e2e/passwordReset.spec.ts) pins the admin "Send password reset
email" button: it emails the user on the page, not the admin, with a link back to this app.

Supabase is **mocked at the network boundary**, not run locally: no Docker, no test
project, no credentials, identical on a laptop and in CI.
[e2e/fixtures/database.ts](e2e/fixtures/database.ts) holds the rows and reimplements the SQL
views in TypeScript; [supabaseMock.ts](e2e/fixtures/supabaseMock.ts) answers the PostgREST
subset the app uses (`select=*`, `col=eq.value`, `count=exact` HEAD, `return=representation`
inserts) and throws on anything outside it, because a mock that silently answers a query it
does not understand is worse than none. Two consequences worth knowing:

- **It tests the app, not the SQL.** If a view definition in `dataModel.sql` changes, update
  `views` in `database.ts` to match or the suite stays green while production breaks. Real
  view and RLS coverage is still ROADMAP §6.4.
- **It must never reach a real database.** The dev server runs on port 5174 in `e2e` mode so
  it loads `.env.e2e`'s placeholders instead of your `.env`, `reuseExistingServer` is off so
  it cannot latch onto a hand-started `npm run dev`, and a lowest-priority catch-all route
  fails the test on any unmocked external request. That guard caught a live request to the
  production project the first time the suite ran; don't remove it.

Pages and hooks still have no unit tests — see ROADMAP §6.

Environment: `cp .env.example .env` and fill in `VITE_SUPABASE_URL` and
`VITE_SUPABASE_KEY` (anon/public key ONLY, never the service role key).
These are baked into the client bundle at build time and are public by design. CI injects
them from repo secrets.

Edge function deploy: `npx supabase functions deploy` (needs the Deno VS Code extension for
editing — see [.vscode/extensions.json](.vscode/extensions.json)).

## 7. Gotchas — read before debugging

1. **Schema changes go through `supabase/migrations/`**, not the SQL editor. `npx supabase
   db push` applies them. The RLS policy migrations are *generated* — edit
   `scripts/generateTriggersAndPolicies.js` and regenerate, never hand-edit the SQL.
   `dataModel.sql` is NOT a migration and still contains `DROP TABLE … CASCADE`; never run it
   against production. Status of the security work is in
   [docs/SECURITY-FIX-DEPLOY.md](docs/SECURITY-FIX-DEPLOY.md).
2. **Errors throw; react-query catches them.** `fail()` in `src/supabase.ts` logs and throws.
   That's deliberate — a rejected promise is how `useQuery` knows to retry and how
   `useMutation` reaches its `onError`. Don't "fix" it by returning an error object.
   `userManagement` is the exception: the edge function returns `{error}` rather than
   rejecting, so the hooks that call it re-throw (`if (fnError) throw new Error(fnError)`).
   Anything new calling it must do the same or the failure disappears.
3. **Session state is one shared store, not per-component.** `useSession` /
   `useSessionState` in [src/hooks/useSession.ts](src/hooks/useSession.ts) read a
   module-level store via `useSyncExternalStore`, populated once at import. Use the `loaded`
   flag to tell "logged out" from "not yet known" — gating on `session` alone reintroduces
   the sign-in / "Access Denied" / disabled-form flash.
4. **Invited users have no password.** The invite link is the only way in, and
   [App.tsx](src/App.tsx) routes `type=invite` / `type=recovery` arrivals to
   `/changePassword`. The fragment is captured at the top of `supabase.ts` *before*
   `createClient`, because supabase-js clears it as soon as the client initializes — and
   because this app uses a *hash* router, so Supabase's `#access_token=...` also collides
   with the route.
5. **There is an error boundary now**, wrapping the router in
   [main.tsx](src/main.tsx) — a render-time throw shows "Something went wrong / Reload"
   rather than a blank page. There's also a `path: '*'` route for unmatched URLs. Note the
   toast and confirm providers sit *outside* the boundary, so a message survives the failure
   that produced it.
6. **Typing is largely fictional past the client boundary.** `from()` in
   [supabase.ts](src/supabase.ts) casts to `any`; call sites use `as unknown as X`.
   TypeScript will not catch a schema mismatch on those paths. `createOrder` is the
   exception and shows what the rest could look like: `supabase.rpc` is genuinely checked
   against the `Functions` entry in `types.ts`, so a wrong argument name or payload shape is
   a compile error. That only works because every `Tables` and `Views` entry carries a
   `Relationships` field — supabase-js's `GenericTable`/`GenericView` require it, and without
   it `Database` fails to satisfy `GenericSchema`, the client's `Schema` resolves to `never`,
   and *every* typed call silently degrades to accepting anything. **Give a new table or view
   `Relationships: []`** or you will switch that checking back off without a single error.
7. **`parent.kid` is not a column.** It's attached client-side in `useParent`. Strip it before
   any update — `ParentPage` does this with `kid: undefined`.
8. **Deliverer options are a cache entry, not a memoized call.** `delivererOptions` in
   `src/utils/delivererOptions.ts` is an `OptionSource`; `DelivererPage` invalidates
   `queryKeys.options('deliverer_options')` after a save, so a new deliverer shows up in the
   parent form immediately. If you add another way to create a deliverer, invalidate it too.
9. **Print output** relies on the `@media print` block in `index.html` plus the `<style>` tag
   `LabelPage` injects into `<head>` on mount. The label sheet is hard-coded to US Letter
   with 4"×2" labels, 10 per page.
10. **The dev server must be on :5173.** `npm run dev` passes `--strictPort` so it fails
    loudly instead of drifting to 5174 when a stale server holds the port. That drift is
    not cosmetic: the `user-management` edge function's CORS allow-list is
    `github.io, localhost:5173, 127.0.0.1:5173`, so from any other port `/users` — the one
    page that calls the function directly rather than through supabase-js — fails with
    "Failed to fetch" while every other page works. 5174 is also reserved for Playwright
    (`--strictPort` there too), so a squatter breaks `npm run test:e2e`. Don't widen the
    allow-list to fix a port conflict; free the port.
11. **Popup blockers eat deliverer emails.** `generateEmails` calls `window.open('mailto:…')`
    once per deliverer in a loop; browsers typically allow only the first.

## 8. Working agreements for AI assistants

- Prefer extending `OasisForm` / `OasisTable` / `cellRenderers` over writing bespoke MUI.
- Any new Supabase query goes in `src/supabase.ts`, wrapped in a `useQuery` hook under
  `src/hooks/`. Writes are a `useMutation` in the page, with a success toast and an
  `invalidateQueries` for every key the write affects.
- Never reintroduce `alert()` or `confirm()`; use `useToast()` / `useConfirm()`.
- A new file in `src/utils/` gets a colocated `*.test.ts`. They are pure functions with no
  setup cost, and they encode the rules that cost the org money when wrong.
- A schema change is **five files**, not one: a migration in `supabase/migrations/`,
  `dataModel.sql`, `src/types.ts` (with `Relationships: []`), the view list in
  `scripts/generateTriggersAndPolicies.js`, and the reimplemented views in
  `e2e/fixtures/database.ts`. Miss the last and the suite stays green while production
  breaks; miss the fourth and the view is unreachable through PostgREST.
- Don't add a dependency without saying why in the PR — the tree is deliberately small.
- Never weaken the `is_deleted` filters, and never surface `hardDelete` in the UI.
- Treat anything in `docs/ISSUES.md` marked **Critical** as blocking for any release that
  touches auth or user management.
- Changing access control means changing `scripts/generateTriggersAndPolicies.js` **and**
  re-running its output against the database. Editing the script alone changes nothing.
