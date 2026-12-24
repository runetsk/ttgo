<div align="center">

# 🧪 TTGO

**Self-hosted, source-available test management — own your data, automate everything.**

[![License: PolyForm Shield 1.0.0](https://img.shields.io/badge/license-PolyForm%20Shield%201.0.0-blue.svg)](LICENSE)
[![Go 1.25](https://img.shields.io/badge/Go-1.25-00ADD8.svg?logo=go&logoColor=white)](#tech-stack)
[![React 19.2](https://img.shields.io/badge/React-19.2-61DAFB.svg?logo=react&logoColor=black)](#tech-stack)
[![Docker ready](https://img.shields.io/badge/Docker-ready-2496ED.svg?logo=docker&logoColor=white)](#deployment-docker)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](#)

<img src="docs/images/01-test-library.png" alt="TTGO test library — folder tree, filterable test grid and categories" width="100%">

<sub><i>The test library — hierarchical folders, a filterable test grid, categories and bulk actions.</i></sub>

</div>

---

> [!NOTE]
> **This README has two parts.** Part 1 is the quick tour — what TTGO does, screenshots, and how it compares to other test management tools. [Part 2](#technical-documentation) is the technical reference — stack, local setup, configuration, deployment and API. If you just want to run it, [skip to the setup](#technical-documentation).

# Part 1 · Overview

## Why TTGO?

Test management usually forces a trade-off: a polished commercial SaaS (TestRail, Xray, qTest) that bills per seat and keeps your data on someone else's servers — or a free, self-hosted tool that feels a decade old.

**TTGO is both.** It's a modern, self-hosted, source-available platform with the features QA teams actually expect — rich test cases with version history, run execution with defect tracking, analytics with flaky-test detection, requirements traceability, AI test generation, a first-class CLI, and real-time collaboration — all running as a single Go binary against one SQLite file. Your infrastructure, your data, no per-seat pricing.

## Highlights

- 🏠 **Self-hosted — own your data.** Runs entirely on your own infrastructure as a single Go binary and one SQLite file. Source-available under PolyForm Shield — no per-seat SaaS bills, nothing leaving your network.
- 🤖 **AI test generation.** Draft test cases from a requirement — or from a free-text prompt alone — using your own LLM provider (bring your own key). A review-and-approve flow with editing, regeneration and coverage analysis means nothing is saved until you accept it.
- 🔍 **AI failure triage — and it grades itself.** When tests fail, TTGO classifies each failure with your own LLM — product bug, flaky test, environment, test data or infrastructure — grounded in that test's own recent history and how your team triaged it before. It offers the verdict as a *suggested* defect type you accept with one click, never writing the decision for you, then reports how often its suggestions actually matched your calls, split by confidence, so you can see whether it's worth trusting.
- ⌨️ **CLI & agent automation.** A first-class `ttgo` CLI drives tests, runs, analytics and more from the terminal or CI. The bundled Claude Code skill lets an agent operate TTGO in plain English — even read your app's code to draft test cases — and slot it into your automation loop. And since the skill is just Markdown in your repo, you can have your agent extend it for your own workflows.
- ⚡ **Real-time collaboration.** WebSocket-powered live sync keeps every open tab and teammate up to date as runs are executed and test cases change.

…plus built-in defect tracking, rich-text editing with full version history, scheduled SQLite backups, API tokens & webhooks, and Jira / Confluence integrations. See the [full feature list](#features) below.

## Feature tour

|  |  |
|:--|:--|
| <img src="docs/images/02-test-case-detail.png" width="100%"><br>**Rich test cases** — TipTap rich-text descriptions, ordered steps with expected results, full version history, and tabs for runs, defects and linked requirements. | <img src="docs/images/03-test-run-execution.png" width="100%"><br>**Run execution** — snapshot-based runs with per-result pass/fail, defect classification (product / automation / system) with AI-suggested triage you accept or override, defect links, durations and comments. |
| <img src="docs/images/04-analytics-dashboard.png" width="100%"><br>**Analytics** — pass-rate trends, flaky-test detection, slowest tests, component health and side-by-side run comparison across any date range. | <img src="docs/images/05-traceability-matrix.png" width="100%"><br>**Requirements & traceability** — a coverage-at-a-glance matrix linking requirements to test cases and surfacing the gaps. |
| <img src="docs/images/07-defects.png" width="100%"><br>**Native defect tracking** — lightweight bugs with severity, status and an owner, linked to failing results and worked as a triage queue in the Quality workspace: tiles for what needs attention, filters and sorting, bulk assign and close, and a one-click retest of the tests a defect affects; optionally reference an external Jira issue. | <img src="docs/images/06-ai-generate.png" width="100%"><br>**AI test generation** — pick a requirement for context (or skip it and just describe what to test), and let your configured model draft test cases for review. |

## How TTGO compares

How TTGO stacks up against popular commercial and self-hosted test management tools:

| Capability | **TTGO** | TestRail | Xray | qTest | Kiwi TCMS | Qase |
|---|:---:|:---:|:---:|:---:|:---:|:---:|
| Self-hosted / on-prem | ✅ | ⚠️ <sup>1</sup> | ⚠️ <sup>2</sup> | ✅ | ✅ | ⚠️ <sup>4</sup> |
| Source-available / open source | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ |
| Free to self-host (no per-seat license) | ✅ | ❌ | ❌ | ❌ | ✅ | ❌ <sup>5</sup> |
| Built-in AI test generation | ✅ | ✅ | ✅ | ✅ | ❌ | ✅ |
| First-class CLI | ✅ | ✅ | ❌ | ❌ | ⚠️ | ✅ |
| REST API | ✅ | ✅ | ✅ | ✅ | ⚠️ <sup>3</sup> | ✅ |
| Webhooks / push notifications | ✅ | ✅ | ⚠️ <sup>6</sup> | ✅ | ⚠️ | ⚠️ <sup>6</sup> |
| Requirements & traceability matrix | ✅ | ✅ | ✅ | ✅ | ⚠️ | ✅ |
| Native Jira integration | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |

<sub>✅ yes · ⚠️ partial, paid-tier-only, or caveated · ❌ no</sub>

<sub>
<b>1.</b> TestRail self-hosting is the customer-managed <i>Server</i> edition (seat minimum + annual contract); the default product is Cloud SaaS.&nbsp;
<b>2.</b> Xray runs as an app inside Jira, so on-prem requires Jira Data Center; Xray Cloud is SaaS.&nbsp;
<b>3.</b> Kiwi TCMS exposes a JSON-RPC / XML-RPC API rather than a conventional REST API.&nbsp;
<b>4.</b> Qase self-hosting is an Enterprise-tier dedicated-installation add-on; the standard product is SaaS.&nbsp;
<b>5.</b> Qase offers a free <i>cloud</i> plan (not self-hosted).&nbsp;
<b>6.</b> Webhooks vary by plan/host — e.g. Qase webhooks require a paid tier, and Xray typically relies on Jira's automation engine.
</sub>

> Competitor capabilities and pricing are summarized from public documentation as of mid-2026 and change frequently — verify the current details with each vendor. Spotted something out of date? [Open a PR](https://github.com/runetsk/ttgo/pulls).

---

<a id="technical-documentation"></a>

# Part 2 · Technical documentation

A self-hosted test case management tool built with Go and React.

## Features

- **Test Suite & Folder Management** — hierarchical organization with drag-and-drop reordering
- **Test Cases** — rich text descriptions and steps, full version history with diff view
- **Test Runs** — snapshot-based execution, per-step pass/fail, screenshots, comments, native defect linking
- **Defect Tracking** — native, lightweight defects (title, description, severity, status, owner) linked to test results and managed on a dedicated Defects page that works as a triage queue: tiles for what needs triage, filters, search and sorting, bulk assign / set severity / mark verified & close, and a one-click retest run built from the tests a defect affects; optionally reference an external issue (e.g. Jira)
- **Real-time Updates** — WebSocket-powered live sync across open browser tabs
- **Analytics** — pass rate trends, flaky test detection, duration tracking, run comparisons
- **Requirements & Traceability** — link test cases to requirements, traceability matrix view
- **Jira Integration** — import requirements from Jira and post generated test cases back to the ticket
- **Confluence Import** — import requirements from Confluence pages
- **AI Test Generation** — generate test cases from a requirement or from a free-text prompt alone, using your own LLM provider; review, edit, regenerate, and accept drafts (nothing is saved until you approve), with coverage analysis and an optional critic pass
- **AI Failure Analysis** — classify failing results (product bug / flaky test / environment / test data / infrastructure) using your own LLM provider, grounded in the test's own recent failures, its linked defects and requirements, and how your team triaged it before. Verdicts are surfaced as a *suggested* defect type with one-click accept — never written automatically — and TTGO tracks how often its suggestions matched your actual decisions, broken down by verdict and confidence. Secrets are redacted before anything is sent, and automatic analysis is opt-in per provider
- **Database Backups** — manual and scheduled SQLite backups with restore support
- **API Tokens & Webhooks** — automate runs and receive push notifications
- **CLI** — `ttgo` command-line tool for managing tests, runs, analytics, and more from the terminal
- **Swagger Docs** — full API documentation at `/swagger/`
- **User Auth** — session-based auth with admin and regular user roles
- **Demo Data** — one-click seed for exploring the UI

## Tech Stack

| Layer | Technology |
|---|---|
| Backend | Go 1.25, GORM, SQLite (`mattn/go-sqlite3`) |
| CLI | Cobra, tabwriter, JSON/table/plain output |
| API | `net/http` + `routegroup`, Gorilla WebSocket |
| Frontend | React 19.2, Vite, React Router |
| UI | TipTap (rich text), Recharts (analytics), @dnd-kit (drag & drop) |
| Deployment | Docker, Docker Compose, Nginx |

## Quick Start (local)

**System requirements**

TTGO is deliberately light — a single Go binary and one SQLite file. Measured
footprint (see [Performance](#performance)): ~30 MB RAM idle, under 200 MB even
at maximum load with 1,000 live WebSocket clients; the database grows roughly
2 GB per million stored results.

| | Minimum (evaluation / small team) | Recommended (busy CI, large history) |
|---|---|---|
| CPU | 1 core | 2+ cores (the ~500 results/s ingest ceiling was measured on 10) |
| RAM | 512 MB | 1 GB (covers Docker + nginx comfortably) |
| Disk | 1 GB | 10 GB+ — ~2 GB per 1M results, plus WAL headroom during sustained CI bursts |

Any small VPS or spare machine qualifies. Building from source needs the Go
toolchain (1.25+, CGO with a C compiler for SQLite FTS5) and Node 22 for the
frontend; the Docker deployment needs neither.

**Backend**

```bash
cd backend
make setup             # one-time: enables the required sqlite_fts5 build tag (needs CGO + gcc)
cp .env.example .env   # optionally set ADMIN_EMAIL/ADMIN_PASSWORD (else create the admin in-browser on first run)
go run ./cmd/server/
```

Runs on `http://localhost:8080`. API docs at `http://localhost:8080/swagger/`.

**Frontend**

```bash
cd frontend
npm install
npm run dev
```

Runs on `http://localhost:5173`.

**Both at once**

```bash
scripts/dev-start.sh    # or scripts\dev-start.ps1 on Windows
scripts/dev-stop.sh     # or scripts\dev-stop.ps1
```

Builds the backend and starts it on `:8090`, with the frontend on `:5173` proxying `/api` to it, both in the background; logs and PIDs go to `.dev/`. Override the ports with `TTGO_BACKEND_PORT` / `TTGO_FRONTEND_PORT`. The admin defaults to `admin@example.com` / `changeme123` unless `ADMIN_EMAIL` / `ADMIN_PASSWORD` are set.

**CLI**

```bash
cd backend
make setup                     # if not already done
go build -o ttgo ./cmd/ttgo/
ttgo config set-server http://localhost:8080
ttgo config set-token <your-api-token>
ttgo tests list
```

Run `ttgo --help` for all available commands (tests, runs, folders, analytics, requirements, AI, backups, and more).

**Claude Code & agent automation**

Any agent or script can drive TTGO — every operation is a `ttgo` command — so it drops straight into an agent's loop. To make that turnkey, the repo ships a Claude Code skill (`.claude/skills/ttgo/SKILL.md`) that teaches an agent the whole command surface. It's a deliberately lightweight alternative to an MCP server: no separate integration to build, run, or keep in sync with the API — the skill just points your agent at the CLI, so it works with any agent that can run a shell. With [Claude Code](https://claude.com/claude-code) installed (the skill loads automatically when you work in this repo), just describe what you need:

```
> "Run the smoke tests and report the results"
> "Find all flaky tests and show their recent executions"
> "Import REQ-42 from Jira and generate test cases for it"
```

The agent translates each request into `ttgo` commands, parses the output, and chains multi-step workflows on its own.

**From code to coverage.** Point the agent at your own application and let it make the analysis-to-authoring hop — read the frontend or backend, work out what needs testing, and create the cases in TTGO for you:

```
> "Analyze the checkout flow in frontend/src and write test cases for it in TTGO"
> "Review the payments handlers in backend/ and add coverage for the edge cases we're missing"
```

It reads the code, drafts the cases, and creates them through the CLI — either authoring them directly or routing through TTGO's AI generation and its review-and-approve flow so nothing lands unchecked.

**Close the loop.** Point the same setup at your CI and let the agent react after every build:

```
> "After the nightly run, open a defect for each new failure, pull the flaky-test
>  history for anything intermittent, and draft test cases for the requirements
>  that dropped below full coverage."
```

The same commands run headless in CI (e.g. `claude -p "<prompt>"`), so the loop works unattended as well as interactively.

**Make the skill yours.** The skill is plain Markdown in your repo — nothing is baked into TTGO. Ask your agent to extend it for the way your team works: add your smoke-run recipe, your defect-triage conventions, a release-readiness check, or a CI entrypoint, then commit it. As the `ttgo` CLI grows, tell your agent to refresh the skill to match.

### Property definitions (opt-in)

[Property testing guide](docs/property-based-testing/README.md) · [QA and engineering pilot](docs/property-based-testing/pilot/START-HERE.md) · [Two-minute demo](docs/property-based-testing/TTGO-30-vs-41.mp4)

Set `TTGO_PROPERTY_AUTHORING=true` on the backend and restart it. In one library folder, choose **New property**. Start blank or select **Event credit** or **Integer round trip**. Describe the rule, valid inputs, starting state and independent expectation. Optional goals count accepted trials that meet a specific condition. Use unique lowercase keys and positive integer minima. Save, then open **Engineering binding** and copy the JSON into the service repository.

One case represents a rule across many inputs. An example case still uses steps. The kind is fixed at creation. Renaming or moving a case preserves its UUID. **Copy** starts a new case with the saved definition. History and JSON export include both revisions. Turning off authoring keeps existing definitions, bindings and history readable. The service owns the executable tests. The service runs the property. Only the separate report endpoint can supply automated evidence. Manual passes stay in run history.

For a batch, select the property rows in the library and choose **Property bindings**. Review the names, UUIDs, rules and goals. **Download bindings** saves `property-bindings.json` in selection order. **Select all matching** keeps checked cases first and adds the remaining matches in ID order. Above 500 matches, the button offers the first 500 by ID. If a checked case falls outside that group, the selection stays unchanged. Narrow the filters to include all the cases you need. The download includes only saved bindings. If a binding changed while the dialog was open, review the new values before downloading again. Remove any example cases from the selection.

To check the service repository’s copy, select the same cases, choose the JSON file under **Compare a binding file** and click **Check file**. A single object or an array with one binding per selected case is accepted. TTGO compares by case ID and flags a file order that differs from the selection. For valid JSON, entry errors count from 1. TTGO looks up the exact revision pair for each case and checks the file’s goal keys against that revision. Review historical rules, goal changes and code reference differences separately. A different goal key order gets a separate notice. The pilot verifier requires the original order. If you edit the file on disk, choose **Clear file** and select it again. The check sends only case and revision IDs from the file. It cannot confirm that the service code implements the rule.

The binding carries `case_id`, `rule_revision`, `goal_revision`, `goal_keys` and an optional `code_reference`. A read-scoped client can POST an array of 1–500 bindings to `/api/tests/resolve-properties`. Lookup uses the case ID and both revisions. Each response includes `case_name`, the pinned `property` and separate `historical_rule` and `historical_goals` flags, in request order. For a historical pair, `current_property` gives the current definition in the same database snapshot. For a current pair, `property` already contains the current definition, including its latest code reference. Unknown revision pairs return 400 with the zero-based binding index and case ID. No run or result is created.

For `PUT /api/tests/{id}`, omit `property` to keep the definition. Supplying a definition replaces it in full. Include all goals and the code reference you want to retain. Omitting goals inside that object clears them. To detect concurrent changes, take `edit_token` from the current case and send it as `expected_edit_token` in the JSON body of the update or `POST /api/tests/{id}/versions/{vid}/restore`. A stale token returns 409 with the latest case and makes no change. Legacy callers that omit the token still write unconditionally.

To exercise the pilot against a disposable stack with authoring enabled, run `TTGO_PROPERTY_AUTHORING=true npm run test:e2e -- property.spec.js` from `frontend/` with `TTGO_E2E_BASE_URL` pointing at that stack. The explicit flag makes the suite fail if the backend has authoring disabled.

To identify the executable parts in CI, create a trusted manifest beside the service's npm lockfile. For example, a project with three separate modules might use this `property-manifest.json` file.

```json
{
  "check": { "files": ["checks.js", "assertions.js"] },
  "setup": { "files": ["setup.js"] },
  "generator": {
    "files": ["generators.js"],
    "dependencies": ["node_modules/fast-check", "node_modules/pure-rand"]
  }
}
```

Run `node frontend/e2e/reporters/property-identity.js /path/to/property-manifest.json` from the TTGO checkout with Node 22+. The helper prints separate SHA-256 identities for the three roles. Paths are relative to the manifest. Include shared helpers in every role that uses them and list relevant direct and transitive packages by their exact paths in `package-lock.json`. Keep the implementation under test out of these lists. Missing files and unpinned packages fail the command. Review the lists when imports change because the helper cannot detect omissions.

#### Check the service copy in CI

Use the read-only check as a separate step in a trusted job. Configure `TTGO_SERVER_URL` with the TTGO server root and `TTGO_API_TOKEN` with a read-scoped token from the CI secret store. Use HTTPS outside loopback. From the TTGO checkout, run

```sh
node frontend/e2e/reporters/property-check.js /path/to/property-bindings.json /path/to/property-manifest.json
```

The binding file accepts one copied object or a downloaded array of up to 500 cases. The optional manifest described above adds check, setup and generator identities to the output. Add a top-level `case_ids` array of expected UUIDs in the reviewed order to detect missing, substituted or reordered cases. Without it the tool checks only the supplied cases and returns `order_checked: false`. Compare the reported identities with your reviewed values separately.

| Exit | JSON status | Next step |
| --- | --- | --- |
| 0 | `current` | The bindings matched at lookup time. Run the service tests and examine coverage. |
| 1 | `review` | Inspect historical rules or goals, file order, goal key order and code references. Confirm the change with QA before replacing the service file. |
| 2 | `error` | Check the file, manifest, server and read access. An unknown revision pair cannot be confirmed. |

The command sends only case and revision IDs. Standard output includes the pinned revisions, issue codes and goal minima, with current minima beside historical ones. Errors go to standard error. The command never runs code references or uploads results. Keep the original test job verdict independent. A goal minimum of 100 means 100 qualifying trials, even when a single trial contains several matching events.

#### Measure added CI time

Run the baseline job and a variant including the property checks and report generation on the same commit, runner type and cache state. Alternate which runs first and repeat. Capture each job's full elapsed time, including setup. The binding helper's `elapsed_ms` covers only its own work. Keep the job links and all failures for review.

Save successful pairs in `paired-jobs.json`. Replace these illustrative numbers and IDs with actual job data.

```json
[
  {
    "baseline":  {"id":"job-301","commit":"abc123","runner":"linux-x64","cache":"warm","status":"success","wall_ms":24500},
    "candidate": {"id":"job-302","commit":"abc123","runner":"linux-x64","cache":"warm","status":"success","wall_ms":26200}
  }
]
```

Run `node frontend/e2e/reporters/property-cost.js paired-jobs.json`. It reports each candidate minus its baseline and the minimum, median and maximum differences. Mismatched environments, reused IDs and unsuccessful jobs invalidate the comparison. The service owner still needs to confirm what changed between jobs and agree on a budget.

#### Property evidence and replay (opt-in)

A green exploration can miss a known bug. For instance, an event counter might pay 3¢ for `[0,1,0]` and still pass 30 trials that contain no separated retries. TTGO keeps the original failure open alongside the latest sample and its measured goals.

Set `TTGO_PROPERTY_REPORTS=true` on the backend to accept trusted service reports through `POST /api/runs/property-reports`. The [QA and engineering walkthrough](scripts/property-ci/README.md) covers both starter checks, the report schema, direct replay, review and removal. The isolated job uses fast-check. In Settings create a write token with **Property report source** set to `ttgo-starters` for this job. Older unassigned tokens cannot upload reports. A source assignment restricts the token to publishing and property lookups. Use a separate reviewer session. After running A, run `node scripts/property-ci/job.js bindings.json A --missed-goal` to reproduce the green sample with a missed goal. Ordinary TTGO builds require no new testing framework.

Open the saved property or expand an imported result to review **Automated evidence**. Check the latest exploration by source and environment, then review **Known failures** separately. Each verification needs a passing direct replay on a named build and a signed-in reviewer's reason. Traceability and linked requirements show the latest results per source and environment, goal gaps and unresolved findings, including those from prior rules. A duplicate link groups failures and leaves each input awaiting a decision. A mistaken decision can be reopened with a reason. Generic pass-rate totals exclude imported explorations and replays. Their completion webhooks carry `property_report` and `review_evidence` flags. Authenticated readers can inspect approved synthetic examples. Use a trusted instance and keep real user data out of reports and audit text.

Disabling uploads preserves history. Admins preview affected reports and replays before withdrawal and record a reason. TTGO preserves the remaining occurrences, marks a finding withdrawn when no input remains and reapplies withdrawals during in-app restore. Older backups and copies in CI must be handled separately. To run the isolated browser tests use `TTGO_PROPERTY_AUTHORING=true TTGO_PROPERTY_REPORTS=true npm run test:e2e -- test_cases/property` from `frontend/` against a disposable backend with both flags enabled.

**E2E result reporting (dogfooding)**

The Playwright e2e suite can push its own results into a running TTGO instance as
a test run. It is opt-in: set `TTGO_REPORT_TOKEN` (a **write**-scoped API token from
**Settings → API Tokens**) and the reporter auto-provisions a `Playwright E2E` folder,
category, and one test case per Playwright test, then records each run with per-test
pass/fail, duration, and failure details: the error message, the stack, the failure
screenshot, and the test's captured stdout and stderr as the result's log (stderr lines
marked, the last 200,000 characters kept), which the AI failure analysis reads. With the
token unset, the suite behaves exactly as before.

```bash
cd frontend
TTGO_REPORT_TOKEN=<write-token> npx playwright test
```

| Variable | Default | Description |
|---|---|---|
| `TTGO_REPORT_TOKEN` | — | Write-scoped API token. **Unset = reporter disabled.** |
| `TTGO_REPORT_URL` | `http://localhost:8080` | TTGO API base URL to push results to |
| `TTGO_REPORT_FOLDER` | `Playwright E2E` | Folder that holds the auto-provisioned test cases |
| `TTGO_REPORT_CATEGORY` | `Playwright E2E` | Category attached to each run |
| `TTGO_REPORT_RUN_NAME` | `Playwright E2E` | Run-name prefix (a timestamp is appended) |
| `TTGO_REPORT_ENV` | `e2e` | `environment` label stored on each result |

Reporting failures are logged and never fail the test run.

## Configuration

The backend is configured via environment variables (or a `.env` file in the `backend/` directory):

| Variable | Default | Description |
|---|---|---|
| `DB_PATH` | `tracker.db` | Path to the SQLite database file |
| `ADMIN_EMAIL` | — | Optional. Email for a seeded admin account. Leave blank to create the admin in the browser on first run (the "Create admin account" screen) |
| `ADMIN_PASSWORD` | — | Optional. Password for the seeded admin account (see `ADMIN_EMAIL`) |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed CORS origin |
| `LISTEN_ADDR` | `:8080` | Address the server listens on |
| `TTGO_PROPERTY_REPORTS` | `false` | Accept property evidence and allow signed-in finding reviews. |
| `TTGO_PROPERTY_AUTHORING` | `false` | Set to `true` to create, edit and restore property definitions. |
| `TTGO_ENCRYPTION_KEY` | — | Optional. At-rest encryption key for stored secrets (LLM/integration API keys). Auto-generated and persisted beside the database if unset; set a 32-byte value (hex, base64, or a 32-char string) to manage it yourself |

### Password recovery

Any administrator can reset another user's password from **Settings → Users → Reset Password**, and every signed-in user can change their own in **Settings → Account**.

If nobody who could do that can sign in — typically a sole-admin instance — use the break-glass command on the server host. The server binary doubles as the recovery tool: it opens the database directly (honouring `DB_PATH` and `.env` exactly like the server), so no login is required; shell access to the host is the authorization.

```bash
# Docker
docker compose exec backend ./ttgo reset-password admin@example.com
```

```bash
# Bare metal — from the server's working directory, or with DB_PATH set
./server reset-password admin@example.com
```

It prints a generated temporary password, re-enables the account if it was deactivated, and signs out all of the account's existing sessions. The server can keep running — the new password works immediately. Sign in with it, then change it in **Settings → Account**.

<a id="deployment-docker"></a>

## Deployment (Docker)

Copy the example env file and fill in your values. The example file lives at the repo root.

```bash
cp .env.example .env
```

Build and start:

```bash
docker compose up -d --build
```

The app will be available on port `80`. The backend API is proxied under `/api/` and WebSocket under `/ws`.

**Redeploy after updates:**

```bash
git pull
docker compose up -d --build
```

## Performance

Measured with the load-test suite in [`perf/`](perf/README.md) (k6 against a single
instance — one Go binary, one SQLite file — on an M1 Pro laptop, load generator on
the same machine, so the numbers are conservative):

- **Result ingestion:** one instance sustains **~500 results/s**; up to **~55
  concurrent CI pipelines** report simultaneously before add-result p95 exceeds
  500 ms. Overload degrades gracefully — latency rises, errors stay near zero
  (first 5xx at ~135 concurrent pipelines), recovery is immediate.
- **Dashboards stay fast while CI reports:** read latencies are statistically
  unchanged under a sustained 250 results/s ingest load (SQLite WAL concurrent
  reads, verified empirically).
- **Large datasets:** full-text search and run-detail pages stay flat up to
  **1M results** (search ≤16 ms p95); the runs list serves a page in ~61 ms p95
  at that scale.
- **Live updates:** **1,000 concurrent WebSocket clients** receive result events
  with ~26 ms p95 broadcast lag.
- A regression gate (`make -C perf gate`) guards these numbers against future
  changes. Methodology, caveats, and reproduction: [`perf/README.md`](perf/README.md).

## API

Full REST API documentation is available at `/swagger/` when the server is running.

Quick example — trigger a test run from CI:

```bash
# Create a run
curl -X POST http://localhost:8080/api/runs \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"suite_id": "YOUR_SUITE_ID", "name": "CI Run #42"}'

# Update a result
curl -X PUT http://localhost:8080/api/runs/{run_id}/results/{test_id} \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"status": "passed"}'
```

## License & Usage

TTGO is source-available under the [**PolyForm Shield License 1.0.0**](https://polyformproject.org/licenses/shield/1.0.0) — see [LICENSE](LICENSE). For almost everyone, that means one thing: **it's free** — no per-seat bills, no time limits, no catch.

✅ **Free to use for:**
- Running it internally — your team, your company, your infrastructure
- Personal projects, side projects, and evaluation
- Embedding it inside your own product, as long as that product doesn't compete with TTGO

**The only catch** — the few things PolyForm Shield doesn't allow:
- Re-offering TTGO itself as a hosted service (SaaS)
- White-labeling or reselling it as a standalone product
- Using it to build a competing test-management tool

In plain terms: build on it, run it, ship your product on it — just don't repackage TTGO into a competitor. The full legal terms are in [LICENSE](LICENSE); the bullets above are a summary for convenience only.
