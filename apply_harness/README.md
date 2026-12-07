# apply_harness — sandboxed apply dry-run

A **dev-only** harness that proves the autofill filler can complete a job application
end-to-end — **without ever contacting a real ATS server.** It loads synthetic ATS
application forms from a local mock, fills them with **dummy data** using the real
`autofill_extension/lib/*` filler (`globalThis.JA`), and intercepts the submit at the
browser network layer so the request is validated by the mock and discarded locally.

> This harness is distinct from `autofill_extension/` (which fills only and never submits).
> The harness *does* submit — but only to an in-process mock on `localhost`. It is never
> shipped to end users and is not loaded by the extension manifest.

## The sandbox guarantee (safe by construction, not by convention)

1. **The block is structural.** A single Playwright route handler
   (`lib/guard.js`) allowlists only `{localhost, 127.0.0.1}`. Every other host is
   `route.abort("blockedbyclient")` **before a socket opens**, and is appended to
   `blocked.log`. A mock form that accidentally references a real CDN or ATS host is
   killed — nothing leaks.
2. **Targets are localhost-only.** Every URL the browser visits is
   `http://localhost/apply/<ats>/<jobid>`. No real ATS hostname appears anywhere in the
   harness.
3. **There is no real server.** The mock lives entirely inside the route handler
   (`mock/router.js` via `route.fulfill`). Requests never leave the Node/Chromium process.
4. **Dummy data only.** `profile/dummy.js` — `Test Candidate`, `test@example.com`,
   `+1 555 555 0100`, a tiny fake resume. No real PII ever enters the harness.
5. **No captcha / anti-bot bypass.** Mock forms set a placeholder token
   (`MOCK_CAPTCHA_OK`); the validator requires a token is present but never contacts a real
   captcha service. (Every real ATS submit is reCAPTCHA-Enterprise / hCaptcha / Arkose
   gated — we mock that gate, we never defeat the real one.)
6. **The shipped extension is untouched.** `autofill_extension/manifest.json` is never
   modified; the harness loads only the `lib/*` scripts into a page as plain scripts.

If you change anything, do not weaken (1) or (2). The host allowlist is the load-bearing
safety property.

## What it does

```
Playwright Chromium ── context.route("**/*", guard)        ← THE BLOCK
  per sampled job:
   ├─ goto http://localhost/apply/<ats>/<jobid>            (mock serves form HTML)
   ├─ inject chrome.storage shim (dummy profile/resume) + autofill_extension/lib/*.js → globalThis.JA
   ├─ JA.widgets.discover → matcher.plan → profile.resolve(dummy) → fill.execute
   ├─ click submit ──► fetch to localhost ──► guard lets it through ──► mock validates → 201/422
   └─ collect {filled|needs-you|failed} per field + submit verdict
report.js → console table + results.json
```

A **201** means every field the mock marked required was filled by the filler (plus resume
attached + captcha token present). A **422** lists the required fields still empty — that
is the actionable signal for improving `autofill_extension/lib/*` ("no matter the fields").

## Run

```bash
cd apply_harness
npm install
npx playwright install chromium      # one-time browser download

node runner.js --ats greenhouse --n 5      # one ATS, 5 forms
node runner.js --n 20                      # variety across ATS
node runner.js --variant adversarial --n 20  # unusual labelings → find filler gaps
node runner.js --ats workable --n 3 --strict # non-zero exit if the mock rejects
node test-guard.js                         # prove the host allowlist blocks real hosts
```

Outputs: a console table, `results.json`, and `blocked.log` (should stay empty of real
hosts — every line is proof the guard caught something).

## Layout

```
apply_harness/
  runner.js            CLI entry (--ats, --n, --variant, --matched, --strict)
  lib/
    guard.js           host-allowlist route handler — THE BLOCK + blocked.log
    loader.js          chrome.storage shim + inject autofill_extension/lib/*.js → globalThis.JA
    fill.js            in-page orchestration: discover→plan→resolve→fill (mirrors content.js)
    jobs.js            read-only sampler over repo/data/jobs.db (matched+open, ATS variety)
    report.js          aggregate per-job outcomes → console + results.json
  profile/
    dummy.js           fake profile (storage.defaultProfile() shape) + tiny fake resume
  mock/
    router.js          fulfill form HTML / presign / submit; 404 unknown localhost
    validate.js        per-ATS payload validators (required fields, resume, captcha token)
    forms/             renderForm({job,variant}) → HTML per ATS (+ generic)
```

## Phase status

- **Phase 1 (this):** harness skeleton + mocks for the 5 documented ATS (greenhouse, lever,
  ashby, workable, smartrecruiters) + generic fallback. Field coverage is validated via
  serialized form data; transport-level fidelity (exact JSON/GraphQL bodies, real S3 presign
  dance) is intentionally simplified — the goal is filler robustness, not a network clone.
- **Phase 2 (later):** adversarial variants feeding back into `lib/*`; `--strict` CI mode;
  higher-fidelity per-ATS submit bodies if useful.
