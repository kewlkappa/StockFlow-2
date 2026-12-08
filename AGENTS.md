# StockFlow 2 — Autonomous 4-Agent Dev Team Guide

## Project Identity & Constraints

**StockFlow 2** is a private, single-user UK solo reseller inventory, sales, listing, shipping, and bookkeeping web application built exclusively for one owner selling on **Vinted**, **eBay UK**, and **Facebook Marketplace** (currency: **GBP £**, UK carriers, UK Tax Year **6 April – 5 April**).

- **No multi-user or SaaS features:** Never add team roles, user onboarding flows, marketing landing pages, billing, public profiles, or multi-tenant auth.
- **100% Free-Tier Hosting:** Vercel Hobby Free (Vite SPA + TypeScript Vercel Serverless Functions under `api/*` within Hobby's 12-function limit + single-owner Vercel Edge Middleware HMAC-cookie passcode guard + Vercel Cron for Supabase keepalive) + Supabase Free (cloud snapshot sync + photo/label storage).
- **100% Feature Parity + Zero Data Loss:** Preserve every capability of original `kewlkappa/stockflow` (read-only reference — **never modify it**) and support lossless 1-click migration of v1 & v2 JSON backups and Supabase cloud snapshots.
- **Approved Tech Stack:**
  - **Frontend:** Vite 6 + React 19 + TypeScript (`strict: true`) + Tailwind CSS v4 + React Router v7
  - **State & Validation:** Zustand (local-first instant writes + undo/toasts) + IndexedDB (photos) + Zod (runtime validation on all forms, JSON imports, and sync payloads)
  - **Design System:** PaperFlow warm paper light (`#f0ece3` / `#fdfbf7` / `#aa4208` / `#216148`) & warm espresso dark (`#1c1714` / `#28211c` / `#f4b181`) via clean CSS custom properties in `src/styles/tokens.css`. No stacked legacy stylesheets and no `!important` cascade wars. Icons via `lucide-react`; typed SVG charts with real GBP (`£`) axes.
  - **Backend & Security:** TypeScript Vercel Serverless Functions (`/api/*`, staying within Vercel Hobby's 12-function limit) + Vercel Edge Middleware (`middleware.ts`) single-owner passcode/HMAC-cookie guard protecting the entire app AND every `/api/*` endpoint (exempting only cryptographically verified webhooks and OAuth callbacks) + `vercel.json` (SPA rewrites & daily Supabase keepalive cron) + Google Gemini AI (`GEMINI_API_KEY`) + `public/robots.txt` (`Disallow: /`).
  - **Testing:** Vitest + React Testing Library + jsdom (+ Playwright responsive checks in Milestone 6).

---

## 4-Agent Autonomous Team Architecture

All milestone work is executed by four strictly separated roles communicating **exclusively** through untracked files inside `.pipeline/`:

| Order | Role | Skill | Reads | Writes | Forbidden |
|---|---|---|---|---|---|
| 1 | **Planner** | `.agents/skills/planner/SKILL.md` | User request, codebase, read-only `kewlkappa/stockflow` | `.pipeline/specs.md` | Never writes application or test code |
| 2 | **Coder** | `.agents/skills/coder/SKILL.md` | `.pipeline/specs.md`, `.pipeline/verdict.md` (on retry) | App source/config files on feature branch, `.pipeline/changes.md` | Never commits to `main`; never edits `.pipeline/specs.md` or `.pipeline/verdict.md` |
| 3 | **Tester** | `.agents/skills/tester/SKILL.md` | `.pipeline/specs.md`, `.pipeline/changes.md`, app code | Test files (`*.test.ts(x)`, Playwright specs), `.pipeline/test-results.md` | Never weakens assertions, skips tests, or modifies application code to fake passing tests |
| 4 | **Reviewer** | `.agents/skills/reviewer/SKILL.md` | All `.pipeline/*` files, `git status`, `git diff`, source & test files | `.pipeline/verdict.md` **ONLY** | **STRICTLY READ-ONLY** — never modifies any source, config, or test file |

Orchestration is handled by the `/ship` workflow defined in `.agents/skills/ship/SKILL.md`.

---

## Pipeline Handoff Contract (`.pipeline/`)

1. **`.pipeline/specs.md`** (Planner):
   - Exact file paths to create or modify
   - TypeScript domain models, interfaces, Zod schemas, and function/endpoint signatures
   - Edge cases, error handling, and responsive/accessibility requirements
   - Numbered acceptance checklist (`AC-1`, `AC-2`, …) with objective verification criteria
2. **`.pipeline/changes.md`** (Coder):
   - Branch name and iteration number
   - File-by-file summary of every change made
   - Verification log confirming `npm run typecheck && npm run build` passed with exit code `0`
   - Any fixes applied from a prior `.pipeline/verdict.md`
3. **`.pipeline/test-results.md`** (Tester):
   - Test files created/updated and commands executed (`npm test`, etc.)
   - Exact pass/fail counts (zero skipped, zero `.only`)
   - Acceptance criteria traceability table mapping every `AC-*` to specific test names and pass/fail status
   - Detailed failure reproduction if an application defect was found
4. **`.pipeline/verdict.md`** (Reviewer):
   - Git hygiene check (`git status`, branch check, zero tracked `.pipeline/` files)
   - AC-by-AC verification and code/security audit
   - Blocking defects (if any) with exact file paths, line numbers, and required fixes
   - Final line strictly formatted as either:
     - `VERDICT: APPROVED`
     - `VERDICT: REJECTED`

---

## Non-Negotiable Rules (Mandatory Rejection Triggers)

The Reviewer **MUST** emit `VERDICT: REJECTED` if any of the following occur:

1. **Branch discipline:** Application work is on `main` instead of a feature branch (`feat/*`, `fix/*`, `chore/*`).
2. **Untracked pipeline:** Any file inside `.pipeline/` is staged or tracked by git (`git ls-files .pipeline` is non-empty).
3. **Build & types:** `npm run typecheck` or `npm run build` fails, or TypeScript strictness is bypassed with unchecked `any` / `@ts-ignore` hacks.
4. **Test integrity:** Any test fails, is skipped (`it.skip`, `test.skip`, `describe.skip`, `xit`, `xtest`), uses `.only`, or weakens assertions to hide defects.
5. **Input validation:** Forms, JSON imports/backups, URL parameters, or sync/API payloads lack Zod runtime validation.
6. **Security & XSS:** Any `dangerouslySetInnerHTML`, `innerHTML`, unsanitized URL scheme (`javascript:`), hardcoded secret/passcode/API key, or unauthenticated `/api/*` route (except explicitly exempted cryptographically verified webhooks/OAuth callbacks).
7. **Currency accuracy:** Financial calculations introduce floating-point rounding drift instead of exact-pence integer math.
8. **UX regressions:** Browser `alert()` / `confirm()` / `prompt()` popups used in place of non-blocking Toasts or accessible Modals; `!important` cascade overrides; touch targets `< 44px` on interactive controls; missing `Escape`/backdrop close on modals.
9. **Reference repo integrity:** Any modification to the read-only `kewlkappa/stockflow` repository.
