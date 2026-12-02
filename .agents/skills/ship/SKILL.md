---
name: ship
description: End-to-end /ship orchestrator for the StockFlow 2 4-agent dev team. Creates a feature branch from main, clears .pipeline/, runs Planner -> Coder -> Tester -> Reviewer sequentially with up to 2 rejection retries, and commits and pushes the approved branch.
---

# Ship Workflow (`/ship`)

Orchestrates the 4-agent autonomous dev team defined in `AGENTS.md` for a single milestone or feature slice.

## Inputs
- Target feature branch name (e.g. `feat/foundation`, `feat/overview-and-expenses`)
- Milestone scope or task description (or pre-approved `.pipeline/specs.md` if Planning was already completed and approved by the user)

## Sequential Execution Steps

### Step 1: Branch & Pipeline Setup
1. Ensure working tree is clean on `main` and up to date with `origin/main`:
   ```bash
   git checkout main
   git pull --ff-only origin main
   ```
2. Create and switch to the feature branch:
   ```bash
   git checkout -b <branch-name>
   ```
3. Clear `.pipeline/` for a fresh run (unless resuming directly from a user-approved `.pipeline/specs.md` for this exact milestone, in which case preserve `.pipeline/specs.md` and remove only `.pipeline/changes.md`, `.pipeline/test-results.md`, and `.pipeline/verdict.md`):
   ```bash
   rm -rf .pipeline && mkdir -p .pipeline
   ```

### Step 2: Planner Phase
- Follow `.agents/skills/planner/SKILL.md` to produce `.pipeline/specs.md`.
- (Skip if the user already reviewed and approved `.pipeline/specs.md` for this milestone.)

### Step 3: Build → Test → Review Loop (Max 3 Attempts = 1 Initial + Up to 2 Retries)
Set `attempt = 1`, `max_attempts = 3`.

While `attempt <= max_attempts`:
1. **Coder Phase:** Follow `.agents/skills/coder/SKILL.md`.
   - Reads `.pipeline/specs.md` (and `.pipeline/verdict.md` + `.pipeline/test-results.md` when `attempt > 1`).
   - Implements strictly to spec, runs `npm run typecheck && npm run build`, and writes `.pipeline/changes.md`.
2. **Tester Phase:** Follow `.agents/skills/tester/SKILL.md`.
   - Reads `.pipeline/specs.md` and `.pipeline/changes.md`.
   - Writes/updates happy-path and edge-case tests, runs `npm test`, and writes `.pipeline/test-results.md`.
3. **Reviewer Phase (STRICTLY READ-ONLY):** Follow `.agents/skills/reviewer/SKILL.md`.
   - Audits all `.pipeline/*` files, `git status`, and `git diff`.
   - Writes `.pipeline/verdict.md` ending with `VERDICT: APPROVED` or `VERDICT: REJECTED`.
4. **Check Verdict:**
   - If `.pipeline/verdict.md` ends with `VERDICT: APPROVED`: break out of loop and proceed to Step 4.
   - If `.pipeline/verdict.md` ends with `VERDICT: REJECTED`:
     - If `attempt < max_attempts`, increment `attempt` and loop back to **Coder Phase**.
     - If `attempt == max_attempts`, **STOP**, do NOT commit or push, and report all remaining blocking defects from `.pipeline/verdict.md` to the user.

### Step 4: Commit, Push & Report (Only on `VERDICT: APPROVED`)
1. Confirm zero `.pipeline/` files are tracked or staged:
   ```bash
   git ls-files .pipeline
   git status --short
   ```
2. Stage all intended source, config, and test files (never `.pipeline/`):
   ```bash
   git add -A
   git status --short
   ```
3. Commit with a clear conventional commit message referencing the milestone and branch:
   ```bash
   git commit -m "<type>(<scope>): <concise summary>"
   ```
4. Push the feature branch to `origin`:
   ```bash
   git push -u origin <branch-name>
   ```
5. Report back to the user:
   - Branch name and commit SHA
   - Summary of ACs verified and test results
   - Confirmation that the branch is pushed and ready for review/merge into `main`
