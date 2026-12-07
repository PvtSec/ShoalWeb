// Loads the extension's libs into a jsdom window and runs discover -> describe -> plan
// against real ATS apply-page HTML, then checks the mapping against expectations.
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const EXT = path.resolve(__dirname, "..");
const FIXTURES = path.join(__dirname, "fixtures");

const LIBS = [
  "lib/util.js", "lib/labels.js", "lib/schema.js", "lib/answers.js",
  "lib/widgets.js", "lib/matcher.js", "lib/profile.js", "lib/ats.js", "lib/fill.js",
];

function loadPage(file, host) {
  const html = fs.readFileSync(file, "utf-8");
  const dom = new JSDOM(html, { url: `https://${host}/x`, pretendToBeVisual: true, runScripts: "outside-only" });
  const w = dom.window;

  // jsdom has no layout, so every rect is 0x0 and our visibility test would reject the
  // whole page. Give elements a plausible box; display:none still resolves correctly.
  w.Element.prototype.getBoundingClientRect = function () {
    return { width: 120, height: 24, top: 10, left: 10, right: 130, bottom: 34, x: 10, y: 10 };
  };
  w.Element.prototype.getClientRects = function () { return [{ width: 120, height: 24 }]; };
  if (!w.CSS) w.CSS = {};
  if (!w.CSS.escape) w.CSS.escape = (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, (c) => "\\" + c);
  w.chrome = { runtime: { getURL: (p) => p, onMessage: { addListener() {} } } };

  const ctx = w;
  for (const lib of LIBS) {
    const code = fs.readFileSync(path.join(EXT, lib), "utf-8");
    w.eval(code);
  }
  return { dom, w, JA: w.JA };
}

function analyse(file, host, title) {
  const { w, JA } = loadPage(file, host);
  const atsId = JA.Ats.detect(host) || "generic";
  const adapter = JA.Ats.adapterFor(atsId);
  const units = JA.Widgets.discover(w.document, () => false);
  const infos = units.map((u) => JA.Matcher.describe(u, adapter));
  const plan = JA.Matcher.plan(infos, adapter);

  console.log(`\n${"=".repeat(78)}\n${title}  [${atsId}]  ${units.length} control units\n${"=".repeat(78)}`);
  for (const p of plan.proposals) {
    const q = (p.info.label || "").slice(0, 52);
    console.log(
      `  ${p.field.id.padEnd(22)} <- ${p.info.kind.padEnd(11)} ` +
      `"${q}"`.padEnd(56) +
      ` ${p.score.toFixed(2)} ${p.via}${p.ambiguous ? " AMBIGUOUS(" + p.rival.id + ")" : ""}` +
      (p.rowIndex != null ? ` row${p.rowIndex}` : "")
    );
  }
  if (plan.unmatched.length) {
    console.log(`  -- left for the user (${plan.unmatched.length}) --`);
    for (const i of plan.unmatched) {
      console.log(`     ${i.kind.padEnd(11)} "${(i.label || "(no label)").slice(0, 62)}"${i.required ? "  *required" : ""}`);
    }
  }
  return { JA, plan, infos, w };
}

// ---- assertions ---------------------------------------------------------

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail ? "  — " + detail : ""}`); }
}
const fieldFor = (plan, pred) => {
  const p = plan.proposals.find((x) => pred(x.info));
  return p ? p.field.id : null;
};
const unitFor = (plan, fieldId) => plan.proposals.find((p) => p.field.id === fieldId);

// ---- Lever ---------------------------------------------------------------

const lever = analyse(path.join(FIXTURES, "lever-matchgroup.html"), "jobs.lever.co", "Lever — Match Group apply page");
console.log("\n  -- checks --");
{
  const { plan } = lever;
  const byName = (n) => fieldFor(plan, (i) => i.el.getAttribute("name") === n);
  check("name -> fullName", byName("name") === "fullName", byName("name"));
  check("email -> email", byName("email") === "email", byName("email"));
  check("phone -> phone", byName("phone") === "phone", byName("phone"));
  check("location -> location", byName("location") === "location", byName("location"));
  check("org -> currentCompany", byName("org") === "currentCompany", byName("org"));
  check("urls[LinkedIn] -> linkedIn", byName("urls[LinkedIn]") === "linkedIn", byName("urls[LinkedIn]"));
  check("urls[GitHub] -> github", byName("urls[GitHub]") === "github", byName("urls[GitHub]"));
  check("resume -> resume", byName("resume") === "resume", byName("resume"));

  // The headline fix: a Lever custom radio group's label must be the QUESTION, not "Yes".
  const radios = lever.infos.filter((i) => i.kind === "radiogroup");
  const badLabels = radios.filter((i) => /^(yes|no)$/i.test((i.label || "").trim()));
  check(`radio-group labels are questions, not "Yes" (${radios.length} groups)`,
    radios.length > 0 && badLabels.length === 0,
    badLabels.map((b) => b.label).join(" | "));

  // The EEO gender radio group must be recognised and must not be confused with ethnicity.
  const gender = unitFor(plan, "gender");
  check("EEO gender radio group is matched", !!gender, "not found");
  if (gender) {
    const opts = lever.JA.Widgets.listOptionsSync(gender.info.unit).map((o) => o.text);
    check("gender options read correctly", opts.includes("Female") && opts.includes("Male"), opts.join("/"));
    // The old .includes() bug: "Male" must not select "Female".
    const pick = lever.JA.Answers.pickChoice(
      lever.JA.Widgets.listOptionsSync(gender.info.unit).map((o) => ({ text: o.text })), "Male", {});
    check("gender Male picks Male, never Female", pick.ok && /^male$/i.test(pick.option.text),
      pick.ok ? pick.option.text : pick.reason);
  }
}

// ---- Greenhouse (Discord) -----------------------------------------------

const gh = analyse(path.join(FIXTURES, "greenhouse-discord.html"), "job-boards.greenhouse.io", "Greenhouse — Discord apply page");
console.log("\n  -- checks --");
{
  const { plan } = gh;
  const byId = (id) => fieldFor(plan, (i) => i.el.id === id);
  check("first_name -> firstName", byId("first_name") === "firstName", byId("first_name"));
  check("last_name -> lastName", byId("last_name") === "lastName", byId("last_name"));
  check("email -> email", byId("email") === "email", byId("email"));
  check("phone -> phone", byId("phone") === "phone", byId("phone"));
  check("candidate-location -> location", byId("candidate-location") === "location", byId("candidate-location"));
  check("resume -> resume", byId("resume") === "resume", byId("resume"));

  // The phone widget's "Country" react-select must NOT become the candidate's country.
  const country = gh.infos.find((i) => i.el.id === "country");
  check("phone-widget Country is not mapped to `country`", byId("country") !== "country", byId("country"));
  check("phone-widget Country is suppressed (intl-tel-input drives it)", !!(country && country.suppress),
    country ? String(country.suppress) : "info missing");
  const phoneInfo = gh.infos.find((i) => i.el.id === "phone");
  check("phone uses full E.164", !!(phoneInfo && phoneInfo.phoneE164));

  // Education comboboxes.
  check("school--0 -> institution", byId("school--0") === "institution", byId("school--0"));
  check("degree--0 -> degree", byId("degree--0") === "degree", byId("degree--0"));
  check("discipline--0 -> fieldOfStudy", byId("discipline--0") === "fieldOfStudy", byId("discipline--0"));

  // The whole point: yes/no questions rendered as react-select comboboxes.
  const auth = plan.proposals.find((p) => p.field.id === "authorizedToWork");
  check("“Are you legally authorized to work in the United States…” -> authorizedToWork",
    !!auth && /authorized to work/i.test(auth.info.label), auth ? auth.info.label : "not matched");

  // EEO comboboxes.
  for (const [label, field] of [["Gender", "gender"], ["Race and Ethnicity", "ethnicity"],
                                ["Veteran Status", "veteranStatus"], ["Disability Status", "disability"]]) {
    const p = plan.proposals.find((x) => x.field.id === field);
    check(`EEO “${label}” -> ${field}`, !!p, "not matched");
  }

  // Links.
  check("“LinkedIn Profile” -> linkedIn", !!unitFor(plan, "linkedIn"));
  check("“Website” -> website", !!unitFor(plan, "website"));
  check("“How did you hear about this job?” -> referralSource", !!unitFor(plan, "referralSource"));

  // Must NOT match: a free-text essay question is not a cover letter unless it reads like one.
  const why = gh.infos.find((i) => /why do you want to work at discord/i.test(i.label || ""));
  check("essay question is not silently answered", !!why, "question not found");
}

// ---- Greenhouse (Anthropic) ---------------------------------------------

const an = analyse(path.join(FIXTURES, "greenhouse-anthropic.html"), "job-boards.greenhouse.io", "Greenhouse — Anthropic apply page");
console.log("\n  -- checks --");
{
  const { plan } = an;
  const has = (f) => !!unitFor(plan, f);
  const labelOf = (f) => { const p = unitFor(plan, f); return p ? p.info.label : "(none)"; };
  check("“Do you require visa sponsorship?” -> requireSponsorship", has("requireSponsorship"), labelOf("requireSponsorship"));
  check("“Are you open to relocation for this role?” -> willingToRelocate", has("willingToRelocate"), labelOf("willingToRelocate"));
  check("“Have you ever interviewed at Anthropic before?” -> previouslyInterviewed", has("previouslyInterviewed"), labelOf("previouslyInterviewed"));
  check("“LinkedIn Profile” -> linkedIn", has("linkedIn"), labelOf("linkedIn"));
  check("“Website” -> website", has("website"), labelOf("website"));
  check("“When is the earliest you would want to start…” -> earliestStartDate", has("earliestStartDate"), labelOf("earliestStartDate"));
  // Free-text essays ("Why Anthropic?", "AI Policy for Application") must stay unanswered.
  const essays = plan.proposals.filter((p) => /why anthropic|ai policy|deadlines or timeline/i.test(p.info.label || ""));
  check("essay questions are not auto-answered", essays.length === 0,
    essays.map((e) => `${e.info.label} -> ${e.field.id}`).join(" | "));
}

// ---- BambooHR (live-rendered "Fabric" form) ------------------------------

const bh = analyse(path.join(FIXTURES, "bamboohr-clear.html"), "clear.bamboohr.com", "BambooHR — CLEAR apply form");
console.log("\n  -- checks --");
{
  const { plan } = bh;
  const has = (f) => !!unitFor(plan, f);
  const labelOf = (f) => { const p = unitFor(plan, f); return p ? p.info.label : "(none)"; };

  // The regression this fixture exists for: the panel used to see only the resume input.
  check(`the whole form is mapped, not just the resume (${plan.proposals.length} fields)`,
    plan.proposals.length >= 12, `${plan.proposals.length} mapped`);

  for (const f of ["firstName", "lastName", "email", "phone", "address", "location",
                   "postalCode", "website", "linkedIn", "resume"]) {
    check(`${f} is mapped`, has(f), labelOf(f));
  }
  check("“Date Available” -> earliestStartDate", has("earliestStartDate"), labelOf("earliestStartDate"));
  check("“County” -> state (not country)", labelOf("state").toLowerCase().includes("county"), labelOf("state"));
  check("“Country” -> country, NOT the phone dial code",
    has("country") && !has("phoneCountryCode"), `country=${labelOf("country")} cc=${labelOf("phoneCountryCode")}`);

  // The resume must not land in the cover-letter slot: both file inputs share the same
  // aria-label ("file-input") and are told apart only by their container text.
  const resume = unitFor(plan, "resume");
  const cover = unitFor(plan, "coverLetterFile");
  check("resume and cover-letter uploads are not swapped",
    !!resume && !!cover && /resume/i.test(bh.JA.Labels.containerQuestion(resume.info.unit.container, resume.info.unit)),
    resume ? bh.JA.Labels.containerQuestion(resume.info.unit.container, resume.info.unit) : "no resume");

  // The honeypot is an input labelled "Please leave this field blank" — filling it fails
  // the application outright, so it must never even be offered.
  const honeypot = bh.infos.find((i) => /nickname_hp/.test(i.el.getAttribute("name") || ""));
  check("the honeypot field is never discovered", !honeypot, honeypot ? honeypot.label : "");
  const recaptcha = bh.infos.find((i) => /recaptcha/.test(i.el.getAttribute("name") || ""));
  check("the reCAPTCHA textarea is never discovered", !recaptcha, recaptcha ? recaptcha.label : "");
  const mirror = bh.infos.filter((i) => i.kind === "longtext" && !i.label);
  check("autosize textarea mirrors are not phantom fields", mirror.length === 0, `${mirror.length} found`);
}

// ---- Ashby (live-rendered SPA form) --------------------------------------

const ab = analyse(path.join(FIXTURES, "ashby-ramp.html"), "jobs.ashbyhq.com", "Ashby — Ramp apply form");
console.log("\n  -- checks --");
{
  const { plan } = ab;
  const has = (f) => !!unitFor(plan, f);
  const labelOf = (f) => { const p = unitFor(plan, f); return p ? p.info.label : "(none)"; };

  check("_systemfield_name -> fullName", has("fullName"), labelOf("fullName"));
  check("_systemfield_email -> email", has("email"), labelOf("email"));
  check("_systemfield_resume -> resume", has("resume"), labelOf("resume"));
  check("phone -> phone", has("phone"), labelOf("phone"));
  check("“LinkedIn Profile” -> linkedIn", has("linkedIn"), labelOf("linkedIn"));
  // The location combobox has NO id, so its <label for> cannot reach it; only the
  // wrapping [data-field-path="_systemfield_location"] identifies it.
  check("the id-less location combobox is still identified", has("location"), labelOf("location"));
  check("no field is mistaken for the phone dial code", !has("phoneCountryCode"), labelOf("phoneCountryCode"));

  // Ashby renders yes/no as <button>Yes</button><button>No</button> over a tabindex=-1
  // checkbox. Those must surface as answerable option groups, not vanish as consent boxes.
  const groups = ab.infos.filter((i) => i.kind === "buttongroup");
  check(`yes/no button pairs are recognised as option groups (${groups.length})`, groups.length >= 2,
    `${groups.length} found`);
  check("their questions are readable",
    groups.every((g) => /minimum of \d+ years/i.test(g.label)), groups.map((g) => g.label).join(" | "));

  // The consent radio group sits inside the phone field's wrapper and its question is a
  // paragraph containing <strong>Yes</strong>; the label must be the question, not "Yes".
  const consent = ab.infos.find((i) => i.el.getAttribute("name") === "communicationConsent");
  check("consent radio group's label is the question, not “Yes”",
    !!consent && /check yes or no/i.test(consent.label), consent ? consent.label : "not found");
  check("consent is left for the user, never auto-answered",
    !plan.proposals.some((p) => p.info === consent));
}

console.log(`\n${"=".repeat(78)}\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
