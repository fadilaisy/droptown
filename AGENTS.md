# Drop City — engineering instructions

Repository: `fadilaisy/Jakarta`. Read `DROP_CITY_HANDOVER.md` and `IMPLEMENTATION_PLAN.md` before editing. V2 decisions supersede conflicting original decisions. This is a claimer-first B2B2C stablecoin distribution product, not a game with financial features attached.

## Non-negotiable rules
- Inspect current branch, commit, dirty worktree, existing AGENTS.md and repository conventions. Preserve user changes; merge these instructions with existing guidance rather than overwriting it blindly.
- Verify the actual code and test baseline; prior audit is selective and not a runtime certification. Never invent transaction hashes, test results or deployed capabilities.
- Preserve existing contract and agent logic unless a demonstrated defect requires changes. Chain 44005, tUSD8, testnet only. Never use mainnet or expose keys, seed phrases, tokens or .env contents. Ask before real testnet writes, deployment, spending gas, or pushing/merging.
- Enforce contract roles and server-side authorization; organizer UI access is not Mayor/Courier authority. No bypass of 2-of-3 approval, relay caps or revocation. Explicit transaction review and wallet signature; never auto-sign.
- Live, replay and simulation must have separate execution boundaries. Simulation cannot call live write endpoints or request real signatures. Replay is read-only. Label sample data persistently.
- Wallets are not proven unique humans. Risk signals are not proof of fraud. Avoid public stigmatizing labels and unnecessary personal case disclosure. Preserve historical claims when eligibility changes; overturned appeals affect subsequent eligible rounds, not retroactive payout.
- Stable property identity per campaign and wallet; no reshuffling on status changes. Chain is authoritative for financial state. Visual growth is activity, not a trust score.
- Prioritize P0; do not silently expand scope to deferred features. Keep mobile claim actions accessible and animations nonblocking, reduced-motion friendly.
- Use small reviewable commits; no destructive git commands or automatic merge to main. Report changed files, tests actually run, failures, remaining gaps and evidence.

## Windows orchestration (Codex lead, Kiro optional)
Run in PowerShell from the local repository. Discover capabilities rather than assuming CLI flags:
```powershell
Get-Command git, node, npm, kiro-cli -ErrorAction SilentlyContinue
 git status --short --branch
 git rev-parse HEAD
 kiro-cli --version
 kiro-cli --help
```
If Kiro is unavailable, use Codex alone or ask the user to identify its installation/WSL environment. If help advertises a chat command, inspect its help before choosing interactive or noninteractive invocation. Do not assume custom-agent, headless or parallel flags exist. Do not bypass approval prompts or grant unrestricted tool permissions. If local execution is unavailable, provide task briefs for manual Kiro sessions.

Codex owns planning, shared interfaces, integration and independent review. Kiro workers may implement bounded tasks only after the lead confirms tool access and file ownership. Use separate worktrees for parallel tasks, e.g. after checking branch names are free:
```powershell
git worktree add -b drop-city/events ../Jakarta-events HEAD
git worktree add -b drop-city/ui ../Jakarta-ui HEAD
```
Do not start UI integration before event/property contracts are agreed. Each worker receives the handover, plan, exact owned files, dependencies, acceptance tests and prohibited changes. Workers return diff summary, commit ID (if authorized), test commands/results and blockers. Lead reviews diffs and integrates sequentially; resolve conflicts explicitly. No worker merges or pushes without permission. Do not run simultaneous agents in the same worktree. Keep secrets outside prompts and logs.

Start by producing a baseline report and a proposed P0 task graph. Execute approved local changes and tests; stop for external side effects or material scope changes.
