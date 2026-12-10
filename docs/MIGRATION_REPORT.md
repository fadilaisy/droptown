# Migration report: Jakarta to droptown

Date: 2026-12-10. Branch: migration/jakarta-to-droptown. Canonical repo: https://github.com/fadilaisy/droptown

## Baseline

| Repo | main head | Commits on main | Other branches |
|---|---|---|---|
| droptown | 9cfcada (2026-11-30) | 11 | drop-city-core, town-loop, testnet-path-appeals (merged); claude/project-thread-pr3m9r (1 commit) |
| Jakarta | 7823cf8 (2026-12-10) | 21 | codex/drop-city-ux-polish (6 unmerged commits, 2026-12-10); three merged claude/* branches |

Finding: droptown main is an ancestor of Jakarta main (git merge-base --is-ancestor exit 0).
droptown main has no commit that Jakarta lacks.

## Preserved (unique to droptown)

| Item | Result |
|---|---|
| claude/project-thread-pr3m9r commit 2d5e214 (docs/kiro-prompts.md) | Same content already on Jakarta main (git diff --quiet exit 0). Nothing lost. Branch untouched. |
| Merged feature branches | Untouched. |

## Migrated

1. Jakarta main 9cfcada..7823cf8, by fast-forward (no history rewrite):
   - Scout risk score (agents/src/risk.js), 10-day appeal window, review decisions (agents/src/review.js, review-cli.js), learned weights.
   - City model (agents/src/city.js, web/lib/city.js), city screen (web/app/city/page.js, web/components/CityCanvas.js), Night theme.
   - Docs: README tx tables, threat model, docs/DEPLOY.md, docs/kiro-prompts.md.
   - Tests: agents/test city, review, risk, risk.learn, risk.weights; extended appeals.test.js; web/e2e/city.e2e.mjs.
2. Jakarta codex/drop-city-ux-polish (6 commits, one merge commit): claimer status beside the map, house-reveal-to-claim guidance, streets routed around buildings, touch and keyboard polish, playable builder mission demo.

Files changed vs droptown main: 29 from Jakarta main, 12 from the UX branch.

## Conflicts

None. Fast-forward plus a clean merge. No new dependencies beyond Jakarta's; only a new "review" npm script in agents.

## Secrets

Diff scanned for 64-hex keys, PRIVATE_KEY=, Anthropic key prefixes, PEM headers and tracked .env files: no hits.

## Regression tests

Local: not run at migration time (about 300 MB free memory; Foundry not installed).
CI on PR #4 (run 48454174117): all steps success - forge test (unit, fuzz, invariant), Shanghai bytecode check, agents npm test with anvil end-to-end.
Web e2e (web/e2e/*.e2e.mjs) is not in CI and is not verified yet.

## Handover documents

AGENTS.md, DROP_CITY_HANDOVER.md and IMPLEMENTATION_PLAN.md added at repo root from the owner's handover zip.
The earlier Jakarta audit stays a hypothesis until each item is checked on this branch.