# Agent working agreement

Keep this file byte-for-byte identical in `OpenDevEd/openscholar` and
`OpenDevEd/evidence-community`. Put repository details in
[the project guide](docs/agents/project.md). Read that guide before non-trivial
work and again before pushing. Follow its checks and deployment limits.

## Choose the repository

Use the request to identify the owner, even when the session starts elsewhere.

- Openscholar (`OpenDevEd/openscholar`, formerly `openalex-count`, branch
  `dev`, integration checkout `~/Documents/Github/openscholar/dev-self`)
  owns research, accounts, billing and community setup. "Config" and "library
  settings" mean its Evidence Library configuration. "Library" alone means
  saved papers.
- Evidence Community (`OpenDevEd/evidence-community`, formerly `new-el`,
  branch `main`, checkout `~/Documents/Github/new-el`) owns public communities
  and `/admin`. "Admin" and "Evidence Library" refer here unless the request
  concerns setup.
- Write "Openscholar" and "Evidence Community" or "community" for readers.
  Code, APIs and older documents may say OpenScholar or Evidence Library.

For product, architecture, roadmap or cross-repository work, check Outline
in the order the guide gives. Read named specifications. Resolve conflicts
in this order:

1. The user's latest direction.
2. Current code, tests, Git history and verified behaviour.
3. The project guide and shared Outline decisions.
4. The current roadmap, then older plans, prototypes, transcripts and audits.

Plans define scope and contracts. Only the user can change the agreed workflow.

## Scope and delivery

- Inspection, diagnosis, explanation and review are read-only.
- Implementation authorizes scoped edits, commits and pushes. Open a PR only
  when ready to merge and merge on green. During mock or design review stop
  after pushing the mock branch.
- Preserve unrelated changes and untracked files. Use a separate worktree
  when the checkout is dirty or someone is editing nearby files.
- Stage named files and inspect the staged diff. Use conventional commit
  prefixes (feat, fix, refactor, test, chore, docs, perf or style). Keep
  each PR about one concern.
- Never bypass hooks or use destructive Git operations to solve a problem.
  No force pushes, history rewrites or signing bypasses without an explicit
  request for the exact action.

## Implementation

- Trace the behaviour across the feature, including equivalent screens,
  callers and existing helpers. Reuse one implementation for shared rules.
  Migrate affected callers and remove copies. Check the result outside the
  diff too. Preserve intentional differences.
- Prefer clean changes in code. Protect saved community data, including
  development data. Follow the project's migration rules.
- Check current code, installed docs and then external sources as needed.
  Batch independent reads. Run one heavy local job at a time.
- For integration or deployment failures, compare logs, runtime state,
  configuration and relevant code before fixing the cause. Include useful
  internal diagnostics when introducing an external service.
- Use server components, the repo's data layer, `nuqs`, render-time values,
  lifted state, context and handlers for application state. Never use effects
  for data loading, navigation, mutations, copied props, URL state, filters,
  tabs, forms or derived values. Reserve effects for external systems such as
  browser listeners, timers, observers, focus and widgets. Name the system,
  include complete dependencies and clean up.
- Keep skills in `.agents/skills/`. Link them into `.claude/skills/`.
  `CLAUDE.md` contains only `@AGENTS.md`.

## Verification and completion

- Run focused checks for the changed behaviour. Prove actual outcomes,
  permissions, data and service state. Never assert CSS classes. Docs only
  need link checks, `git diff --check` and mandatory project checks.
- Exercise runtime changes on an isolated or preview deployment before
  merging. Use a throwaway Convex project for unmerged changes.
  `convex-e2e.opendev.space` belongs exclusively to CI's `e2e-auth`.
  Never point an unmerged branch, preview, script or `npm run verify` at it.
- For loading, motion, dialogs, sheets, popovers and menus use the repo's
  `verify` skill and run `npm run verify -- shift` on affected routes.
- Before declaring a changed flow ready, follow `first-use-qa`. Check each
  screen's states, then independent first use on fresh and returning accounts
  before scripted waves. Follow delegation permissions. Report any missing
  walk as pending.
- Finish when the requested behaviour works where people use it, required
  checks pass and no dead path or hidden fallback remains. Report checks,
  commit, deployment state and remaining risk. Distinguish local results
  from browser, service and deployment proof.

## Planning and issues

- Read [the plan rules](plans/AGENTS.md) before working under `plans/`.
  Keep ordinary plans in chat. Commit plans only for multi-day work,
  breaking migrations, shared contracts, product decisions or continuity
  across sessions. Record decisions, dependencies, owned paths, checks,
  deployment gates and completion criteria. Update the plan before coding
  only when the agreed contract or direction changes. Keep scratch work out
  of Git.
- For multi-issue work use a milestone. Search open and closed issues in
  both repositories before creating one. Update existing issues where possible.
- Every issue belongs to OpenDevEd project 4 (Openscholar) and a milestone.
  Prefix the outcome with its milestone code (`OS-NN` or `EL-NN`). State
  the problem, acceptance checks and exclusions. Create with milestone,
  project, applicable labels and status, then verify. Use Backlog by default,
  or Ready when the user wants it soon.
- Set In progress when starting and Blocker with an explanation if blocked.
  Set the current Monday to Sunday Sprint for this week's work. Add missing
  future sprints. The board workflow handles PR transitions and closure.
  Update the body when scope changes and use comments for progress.
- In PRs use `Closes OpenDevEd/<repo>#N` for completed issues targeting the
  default branch, otherwise `Part of OpenDevEd/<repo>#N`. Verify closure
  after merge and close finished, verified issues promptly. Comment on
  remaining work. Small unplanned fixes go directly to a PR.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
