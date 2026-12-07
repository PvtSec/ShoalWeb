# ShoalWeb

Self-hosted job tracker that continuously pulls **live postings straight from employers' own
career boards** (plus a few public aggregators), filters them to software/tech roles that match
your config, and gives you a dashboard to apply, hide and track.

```
 ┌──────────┐  /api   ┌───────────────────┐        ┌────────────┐
 │ frontend │ ──────► │ backend (FastAPI) │ ─────► │ PostgreSQL │
 │  nginx   │         │  API only         │        │  (volume)  │
 └──────────┘         └───────────────────┘        └─────▲──────┘
      :8080           ┌───────────────────────────┐      │  internal network only
                      │ worker                    │ ─────┘
                      │  board fetching · aggreg. │
                      │  validation · dedup       │
                      └───────────────────────────┘
   shared: ./data/tracker.json (applied / hidden — source of truth)
           ./config/config.yaml (hot-reloaded)
```

Fetching (parsing thousands of boards) runs in the **worker** container so it never slows the
UI. The worker shares its live progress with the API through `data/engine_status.json`; the
Refresh button drops `data/refresh.request`, which the worker picks up within seconds.
Header totals and filter counts are served from a cache refreshed in the background (≤ 1 min old).

## Quick start

```bash
cp .env.example .env            # set POSTGRES_PASSWORD, UID/GID (id -u / id -g)
docker compose up -d --build
open http://127.0.0.1:8080
```

## Where jobs come from

| Kind | Sources | Liveness |
|---|---|---|
| Employer ATS boards (authoritative) | Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee, Personio, Breezy, BambooHR, Teamtailor, Rippling, Pinpoint, JazzHR, Workday | A job missing from its board for N fetches is closed |
| Public aggregators | Remotive, RemoteOK, Arbeitnow, Himalayas | Posting page checked periodically |

**Workday** (used by many large employers) is read through the public JSON API behind each
`<tenant>.<wdN>.myworkdayjobs.com/<site>` career site; a board token is `<tenant>.<wdN>/<site>`.
Its listing has no descriptions, so details are fetched only for tech jobs passing the title
filter (capped per run, then reused from the database). Listings over 6,000 jobs are truncated,
and for those, jobs are not closed for missing from the listing (page checks still apply).

**BambooHR** (`<token>.bamboohr.com/careers`) works like Workday: the listing has no descriptions,
so details are fetched only for tech jobs passing the title filter (capped per run, then reused).
**Teamtailor** (`<token>.teamtailor.com`) is read from the career site's RSS feed, which has full
descriptions; apply links may point at the company's custom careers domain.
**Rippling** (`ats.rippling.com/<slug>`) and **JazzHR** (`<token>.applytojob.com`) work like
BambooHR: titles come from the board listing (Rippling's public API, JazzHR's board page, which has
no JSON feed) and descriptions are fetched per job for tech jobs only. **Pinpoint**
(`<token>.pinpointhq.com`) is read from its `postings.json` feed, which has full descriptions.

**Company registry.** Boards are kept in the `companies` table, seeded from
`config/companies.csv` (baseline), `data/companies.discovered.csv` (discovery output) and the
"pinned" lists in `config.yaml`. New boards are also learned automatically when an aggregator
posting's apply link points at an employer ATS. Polling is adaptive: boards with matches are
polled every `interval_minutes`; boards with only non-tech jobs, or none, back off to hours/days;
failing boards back off exponentially and are retired after repeated 404s.

**Discovery** builds/refreshes the registry from public sources, verifying every board live
against its ATS API and excluding recruiters, staffing agencies, job boards and talent
marketplaces:

```bash
docker compose run --rm --no-deps backend python -m app.discover   # writes data/companies.discovered.csv
```

Sources: SmartRecruiters and Workable public job search (companies with live postings),
SimplifyJobs open listings (including Workday sites), the Y Combinator directory, board URLs seen by
Common Crawl (`--cc-crawls N` recent indexes, every supported ATS), ATS links from Hacker News
"Who is hiring?" threads (`--hn-months N`), and slugs from the Tranco top-domains
list probed across all supported ATSs (paced ~12 req/s per platform). Boards already listed in the
other registry CSVs (`--known`) are not probed again. The backend picks up the
CSV automatically (it is checkpointed while discovery runs). Workable's search API has a daily
quota; re-running discovery on another day adds its employers.

**Importing a company list.** Boards from another tracker's CSV (columns `company_name`,
`ats_type`, `board_token`, `career_page_url`) are verified live with the same checks as discovery
and written to `data/companies.imported.csv`, which the backend loads automatically:

```bash
docker compose run --rm --no-deps -v /path/to/companies.csv:/import.csv:ro -v "$PWD/config":/app/config:ro \
  discovery python -m app.import_companies /import.csv
```

Re-running only probes boards not yet verified (useful when Workable's daily quota ran out).

## Filtering & trust

* **Tech only by default** — every job is categorised (software, data/ML, devops/SRE, security,
  QA, IT, product/design vs healthcare, labs, trades, finance, advisory/legal, sales, ops…).
  Non-tech jobs stay on record as slim rows and can be shown with a toggle.
* **Language** — postings that explicitly require a non-English language ("fluent German",
  "business-level Japanese", "Mandarin required") or are written in another language are hidden
  by default (`match.allowed_languages`). "German is a plus" does not count.
* **Middlemen & profile harvesters** — flagged and hidden by default: recruiters/staffing/job
  boards/talent marketplaces, "on behalf of our client" ads, evergreen talent-pool/general
  applications, apply links to forms/chat apps/harvester sites, and scam signals (fees,
  chat-app interviews, bank/ID details). Each flag explains itself in the job details.
* **Direct apply links only** — aggregator pages often push you into their own account/login
  flow. For every aggregator-only listing a resolver looks for the employer's own ATS board
  (slug candidates from the company name, probed on all supported ATSs, including locating a
  Workday tenant's site; accepted only if the board lists the same role), registers it and fetches it, so the listing switches to the
  employer's posting. Listings still without a direct link are hidden by default (toggle:
  "include listings without direct apply link"). Jobicy was removed as a source for this reason.
* **One listing per role** — the same role found on several boards is collapsed; the copy with
  the best apply link wins (employer ATS > aggregator linking to the ATS > employer site >
  aggregator page). Others are shown under "Also listed on".
* **Matching** — title include/exclude, required/any/preferred skills (weighted 0–100 score),
  locations, remote, seniority, max years of experience, posting age. ~150 skills are detected;
  add your own under `skills_extra`.

## Your data

`data/tracker.json` records applied and hidden jobs (with notes). It is written atomically and is
the source of truth: wiping the database loses nothing. Applied jobs that disappear from every
feed are kept (marked closed). Export: **Export** button → `applied_jobs.csv`.

## Configuration

Everything is in `config/config.yaml` (commented). Its `match` section is tuned to the resume in
`resume/`: SDET, QA automation, security testing and AppSec titles; skills weighted from the
resume (Playwright, pytest, API testing, Burp/ZAP, threat modeling, GitLab CI, OT/ICS); remote or
India locations; at most 7 years required; clearance or US-citizenship postings excluded; remote
postings limited to other countries/regions ("Remote (US)", "QA Engineer - EMEA Remote") skipped
(`skip_region_locked_remote`). Update
it when the resume changes. Changes apply within seconds: stored jobs are
re-scored and hot boards refetched. An invalid file is rejected (the dashboard shows why) and the
previous config stays active.

## Operations

* Status: **Sources** drawer (registry per ATS, aggregator runs, failing boards) or `GET /api/status`.
* API: `/api/jobs`, `/api/jobs/{id}`, `/api/facets`, `/api/stats`, `/api/companies`,
  `POST /api/jobs/{id}/state|verify`, `POST /api/refresh`, `POST /api/validate`.
* The database is on an internal Docker network; only nginx is published (127.0.0.1 by default).
* Schema upgrades are applied automatically (new columns/indexes are added on start).
