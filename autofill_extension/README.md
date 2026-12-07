# Job Application Autofill (browser extension)

A Chrome extension that **fills** job-application forms on ATS pages from a profile stored
locally in your browser, uploads the resume that best matches the role, and — this is the
part that matters — **verifies every field it filled and hands back everything it could not
answer safely**.

> **It only fills — it never submits.** After filling you review the form and click the
> site's own Submit button. No auto-submit, no captcha solving, no network calls. Profile
> and resume data stay in `chrome.storage.local` on this machine.

This is intentionally separate from the `repo/` job-discovery app, which remains read-only
and never auto-applies. See the project root `CLAUDE.md` for that scoping rule.

## The design rule

**Leaving a field for you costs one click. Filling it wrong costs a corrected application.**

Every decision below follows from that. The extension would rather show you a question than
guess at it, and it never reports a field as filled without reading the value back out of
the widget first.

## Install (load unpacked)

1. Open `chrome://extensions`.
2. Toggle **Developer mode** (top-right).
3. **Load unpacked** → select this `autofill_extension/` folder.
4. Click the toolbar icon — the profile editor opens as an **overlay on the page you are
   already on**. (On a page no extension may script — `chrome://`, the Web Store, a blank
   tab — it falls back to its own options tab.)

## Configure

One profile — your details are the same everywhere.

- **Personal info** — first/last/preferred name, pronouns, email, **phone (country + dial
  code + number)**, location, address/state/postal code/country, LinkedIn, GitHub, website,
  default cover letter.
- **Work eligibility** — tick every region you can work in **without sponsorship**. See
  below; this is the single most important setting.
- **Standard yes/no answers** — worked here before, interviewed here before, willing to
  relocate, 18 or older, background-check consent, Hispanic/Latino. Leave any blank and that
  question is handed back to you rather than guessed at.
- **Referral**, **Compensation** (value + currency), **Education** (one entry per row a form
  asks for, in order), **Experience & availability**.
- **EEO / demographic** — defaults to *Decline to self identify*.
- **Saved answers** — question → answer rules you teach it once (see below).
- **Resumes** — as many as you like, each tagged with role **keywords** (e.g.
  `pentest appsec sdet`). The best keyword match to the job title is uploaded; else the default.

Everything auto-saves. **Import/Export JSON** round-trips the whole profile including resume
bytes; edit the included `profile.template.json` and import it to set up in one go.

The editor opens over the page rather than in a separate window, so you can see the form you
are configuring for — and because it is not a toolbar popup, the OS file picker no longer
dismisses it half way through adding a resume. Press **Esc** or click the backdrop to close.

### Work eligibility is answered per country

An ATS asks *"Are you legally authorized to work **in the United States**?"* — and answering
that from a single global yes/no is the most damaging mistake an autofiller can make.

You tick the regions you can work in. Each question is then resolved against the country it
actually names:

| Your regions | Question | Answer |
|---|---|---|
| India | "authorized to work in the United States?" | **No** |
| India | "require visa sponsorship in the United States?" | **Yes** |
| India | "authorized to work in India?" | **Yes** |
| India + EU | "authorized to work in Germany?" | **Yes** (EU covers member states) |

If a question names no country, your default is used and the row is marked **assumed** —
proposed but never pre-ticked, so you always eyeball it. "Work with **us** full time" is
never read as the USA, and "Northern Ireland" is never read as Ireland.

### Saved answers — how an unseen ATS becomes reliable

Screening questions are company-specific ("Are you open to working in-person 25% of the
time?", "AI Policy for Application"), so the extension refuses to guess at them. They appear
under **Not answered** in the panel with a box: type the answer, press **Remember**, and
every form that asks it again is filled automatically — on any ATS. Rules are editable in
the profile editor (contains / exact / regex).

This is what makes the long tail reliable: a rule you wrote is correct by construction.

## Use on an apply page

1. Open a job's **Apply** page. A panel appears top-right (in the frame holding the form).
   For an ATS not in the built-in host list, right-click → **Autofill this form**.
   Most ATSs build their form in stages — BambooHR and Workable render it only after you
   press *Apply*, Ashby and Greenhouse hydrate it after load. The panel keeps watching and
   re-scans whenever the set of fields changes, keeping your ticks and any mapping you
   corrected.
2. The panel shows, per field: **the form's own question**, the **exact value** that will go
   in, **why** they were matched, and a confidence badge.
3. **Confident** rows are pre-ticked. **Unsure**, **ambiguous**, **assumed**, and rows where
   the form already has a value arrive **unticked**. Any row's mapping can be corrected from
   a dropdown *before* anything is written.
4. Click **Fill checked**. The resume goes first so Ashby/Lever/Workable can parse it and
   populate identity fields themselves — whatever they fill is left alone.
5. Each row then reports what actually happened. Review the form and submit it yourself.

Filled fields get a green outline, ones left for you an amber dashed outline, failures red.
Hovering a panel row highlights the field it refers to.

### The three outcomes, and why "needs you" matters

| Outcome | Meaning |
|---|---|
| **filled** | Verified — the widget was read back and now shows the intended answer. |
| **over to you** | Nothing was written, and anything typed was **reverted**. The reason is shown. |
| **failed** | The widget refused the value through every strategy. |

Typing "India" into a searchable dropdown without committing an option leaves a box that
*looks* filled, submits empty, and fails validation. That is worse than not touching it, so
it is reverted and reported instead.

## Why it doesn't mix up fields

- **Field containers.** A control's question is read from the largest ancestor that still
  holds exactly one control, so a neighbouring field's label can never leak in. Label sources
  (`aria-labelledby`, `label[for]`, `aria-label`, wrapping label, container text,
  `placeholder`, `name`) are kept as a *ranked list* with individual weights, never
  concatenated into one string.
- **Group context stays separate.** Greenhouse wraps its phone number and its dial-code
  dropdown in one `<fieldset><legend>Phone</legend>`. The legend qualifies but never labels,
  so the dial-code control is not mistaken for a phone-number field.
- **Global assignment.** Every (control, field) pair is scored from independent evidence —
  the HTML `autocomplete` token, the ATS's own field name, and the visible question — and
  then assigned in one pass under "one field per control, one control per field". A field
  goes to its **best-scoring** control, not to whichever the DOM reached first. Yes/no fields
  and education rows are the deliberate exceptions (a form may ask about sponsorship twice).
- **Specificity vetoes.** A label with leftover content words is a more specific question
  than the field it nearly matched. *"Years of experience"* is your career total; *"How many
  years of experience do you have with Kubernetes?"* is a skills screen and is **not** filled.
- **Word-boundary matching everywhere.** Substring matching is how autofillers put
  Gender=Male into *"Female"* and Ethnicity=Asian into *"Caucasian"* — both are true under
  `.includes()`. Every option comparison is whole-word.
- **Ambiguity is refused.** If two options match your answer equally well (a race list with
  *East Asian* / *South Asian* / *Southeast Asian* and no plain *Asian*), nothing is filled
  and the question comes back to you.
- **Conditional questions are never pre-ticked.** *"If you answered no above, are you open to
  relocating?"* depends on an answer we didn't give.
- **The extension never scans itself.** Its panel and settings overlay live in shadow roots
  that the discovery walk deliberately pierces, so membership is tested across shadow
  boundaries — otherwise the overlay's own "Dial code" box registers as a phone country code
  and quietly strips the +91 off the number going into the real form.
- **Anti-bot and framework plumbing is dropped before anything looks at it**: BambooHR's
  honeypot (*"Please leave this field blank"*), reCAPTCHA response fields, react-select's
  invisible `required` proxy, and autosize textarea mirrors.

## Yes/no and dropdowns

No two ATSs render a yes/no question the same way:

| ATS | How a Yes/No question is actually built |
|---|---|
| Greenhouse | a searchable `role=combobox` react-select — *every* dropdown, including EEO |
| Lever | native radios, question text in a sibling `div`, never a `<legend>` |
| Ashby | two `<button>`s over an unfocusable `<input type=checkbox tabindex="-1">` |
| BambooHR | a styled `<button>` beside an `aria-hidden` native `<select>` |
| Workday | `button[aria-haspopup=listbox]` |

All of these are driven through one interface, along with native selects, `role=radiogroup`,
MUI/downshift/headless comboboxes, checkbox groups and contenteditables. A dropdown showing
its own placeholder (*"–Select–"*) reads as empty, not as already answered.

Options are **classified**, not string-matched:

- *"No, I need to work remotely."* → **no**; *"I am not a protected veteran"* → **no**
- *"I do not wish to answer"* → **decline**, never *no* (every decline phrasing contains a
  negation, so decline is tested first)
- *"Yes, with restrictions"* + *"Yes, without restrictions"* → **two different yeses**, so
  the question is handed back rather than answered
- `"3-5 years"` / `"More than 10"` → numeric **ranges**, matched by containment

To find a combobox's menu among the ten others on a Greenhouse page, the extension snapshots
the visible popups, opens the one it wants, and only accepts a listbox that **appeared as a
result** — plus react-select's own `react-select-<id>-listbox` id convention when present.

Consent and legal **checkboxes are never touched** — the extension does not agree to terms on
your behalf.

## Supported ATSs

Host detection mirrors `repo/engine/ats_registry.py` (kept in sync in `lib/ats.js`).
Structural adapters exist for **Greenhouse, Lever, Ashby, Workable, SmartRecruiters and
BambooHR** — these supply only what page text cannot reveal (ATS field names like
`urls[LinkedIn]`, `_systemfield_email`, `school--0`, `streetAddress.value`). Ashby's is the
odd one: several of its inputs have no `id` at all, so their identity is read from the
wrapping `[data-field-path]`. Everything else is generic reasoning, so the other
registry hosts (Personio, Rippling, Teamtailor, BreezyHR, Onlyfy, Workday, BambooHR,
CareersPage, Recruitee, Comeet, Jobvite, JazzHR, Pinpoint, Trinethire, Keka, ApplyToJob,
CATS, Hireology, Niceboard, FreshTeam, `*.jobs`) work the same way.

For any other site: right-click → **Autofill this form**. It injects on that page only, via
`activeTab`, so no broad host permission is requested.

## Layout

```
manifest.json          MV3 manifest; host_permissions + content_scripts
background.js          service worker: opens the overlay, on-demand injection, change relay
content.js             the review panel (shadow-DOM isolated): scan → review → fill → report
content.css            page-level marks only (filled / needs-you / failed outlines)
panel.css              panel styles, loaded inside the panel's shadow root
settings.css           profile-editor styles (overlay + options page)
options.html/.js       fallback mount for pages that cannot be scripted
lib/util.js            text normalization, similarity, React-safe DOM interaction
lib/labels.js          field containers + ranked label extraction  ← anti-cross-fill core
lib/schema.js          the field catalogue: evidence + strictness per profile field
lib/widgets.js         one interface over select/radio/checkbox/combobox/buttongroup/file
lib/answers.js         option semantics: yes/no/decline, ranges, country-aware eligibility
lib/matcher.js         scoring + global assignment
lib/profile.js         field → the exact answer (phone splitting, education rows, EEO)
lib/fill.js            execute, verify, revert, report
lib/ats.js             host detection + thin structural adapters
lib/settings.js        the profile editor, mounted as an overlay or in the options page
lib/storage.js         profile + saved answers + resume bytes in chrome.storage.local
resume_bridge.js       READ-ONLY postMessage bridge for the job_auto dashboard origin
test/                  regression tests against captured ATS form markup
```

## Tests

```bash
cd test && npm install && npm test
```

`test/fixtures/` holds the real form markup of five live application pages, captured
2026-08-08 — Lever, two Greenhouse boards, BambooHR and Ashby. The last two are SPAs whose
forms exist only after the browser builds them, so those were captured from a rendered page,
not a fetch.

- `mapping.test.js` — the full control→field mapping on every fixture.
- `behaviour.test.js` — option semantics, cross-fill safety, country-aware eligibility,
  specificity vetoes, shadow-DOM self-scanning, honeypot rejection, button-pair widgets,
  and an end-to-end fill-and-verify on native widgets.
- `settings.test.js` — the profile editor: every field reachable, edits persist, lists add
  and remove.

195 assertions.

Add a fixture when a form is mis-handled: it is the fastest way to pin a fix, and it stops
the fix regressing later.

## Dashboard resume-builder bridge

A second `content_scripts` entry injects `lib/storage.js` + `resume_bridge.js` on the
job_auto **dashboard** origin (`localhost:8000`, `127.0.0.1:8000`, Vite `:5173`). It is
read-only: the dashboard's *Build Resume* dialog posts `JA_GET_PROFILE`, and the bridge
replies with **only** the fields that dialog reads (name, email, phone, location, LinkedIn,
GitHub, website). Work-eligibility answers, EEO responses, salary and saved answers never
leave the extension. The bridge never writes to the page and does not run on ATS hosts.

## Privacy

No analytics, no remote calls, no third-party scripts — `grep` for `fetch` /
`XMLHttpRequest` / `submit(`, there are none. Profile text and resume bytes live only in
`chrome.storage.local` (`unlimitedStorage` removes the size quota so multiple PDFs fit).

## Limitations

- No toolbar icons (Chrome shows the default puzzle piece).
- Forms inside a **closed** shadow root cannot be reached; open shadow roots are pierced.
- SmartRecruiters' public application sits behind an Arkose/Cloudflare challenge, so its DOM
  could not be captured for `repo/research/ats_schemas/`. Its adapter maps the documented
  Customer Application API field names. If a field doesn't map on a live form, press **Copy
  field report** and share the output.
- The panel's **Copy field report** dumps every control's label candidates, kind, name/id,
  `autocomplete`, required flag, matched field and score. That is what a mis-handled form
  needs to become a fixture.
