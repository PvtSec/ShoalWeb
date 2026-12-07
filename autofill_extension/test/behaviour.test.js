// Behaviour tests: option semantics, cross-fill safety, country-aware work eligibility,
// specificity vetoes, and an end-to-end fill+verify on native widgets in a synthetic DOM.
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const EXT = path.resolve(__dirname, "..");
const LIBS = [
  "lib/util.js", "lib/labels.js", "lib/schema.js", "lib/answers.js",
  "lib/widgets.js", "lib/matcher.js", "lib/profile.js", "lib/ats.js", "lib/fill.js",
];

function makeWindow(bodyHtml, host) {
  const dom = new JSDOM(`<!doctype html><html><body>${bodyHtml || ""}</body></html>`,
    { url: `https://${host || "jobs.lever.co"}/x`, pretendToBeVisual: true, runScripts: "outside-only" });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 120, height: 24, top: 10, left: 10, right: 130, bottom: 34 });
  w.Element.prototype.getClientRects = () => [{ width: 120, height: 24 }];
  if (!w.CSS) w.CSS = {};
  if (!w.CSS.escape) w.CSS.escape = (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, (c) => "\\" + c);
  for (const lib of LIBS) w.eval(fs.readFileSync(path.join(EXT, lib), "utf-8"));
  return w;
}

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail !== undefined ? "  — " + detail : ""}`); }
}
const opts = (...texts) => texts.map((t, i) => ({ text: t, index: i, value: t }));

const W = makeWindow();
const { Answers: A, Matcher: M, Schema: S, Util: U, Labels: L, Widgets: WD, Fill: FL, Profile: P } = W.JA;

// ---- 1. option classification -------------------------------------------
console.log("\n== option classification ==");
const cls = [
  ["Yes", "yes"], ["No", "no"], ["Y", "yes"], ["N", "no"], ["True", "yes"], ["False", "no"],
  ["Yes, I have a disability", "yes"],
  ["No, I do not have a disability", "no"],
  ["No, I need to work remotely.", "no"],
  ["I am not a protected veteran", "no"],
  ["I am a veteran", "yes"],
  // Every decline phrasing also contains a negation — decline must win.
  ["I don't wish to answer", "decline"],
  ["I do not wish to answer", "decline"],
  ["Decline To Self Identify", "decline"],
  ["I prefer not to disclose", "decline"],
  ["I prefer not to say", "decline"],
  ["I'm already in NYC", "other"],
  ["Male", "other"],
];
for (const [text, want] of cls) {
  const got = A.classifyOption(text);
  check(`"${text}" -> ${want}`, got === want, got);
}

// ---- 2. boolean picking, including refusal -------------------------------
console.log("\n== yes/no picking ==");
{
  let r = A.pickBoolean(opts("Select...", "Yes", "No"), "no");
  check("plain Yes/No picks No", r.ok && r.option.text === "No", r.reason);

  r = A.pickBoolean(opts("Yes", "No, I need to work remotely.", "I'm already in NYC"), "no");
  check("qualified No is still a No", r.ok && /^No, I need/.test(r.option.text), r.reason);

  r = A.pickBoolean(opts("Yes", "I do not wish to answer"), "no");
  check("a decline option is NOT treated as No", !r.ok, r.ok ? r.option.text : r.reason);

  r = A.pickBoolean(opts("Yes, with restrictions", "Yes, without restrictions", "No"), "yes");
  check("two different Yeses are refused, not guessed", !r.ok, r.ok ? r.option.text : r.reason);

  r = A.pickBoolean(opts("Yes", "Yes, I am authorized", "No"), "yes");
  check("plain Yes wins over a qualified Yes", r.ok && r.option.text === "Yes", r.reason);

  r = A.pickBoolean(opts("Agree", "Disagree"), "yes");
  check("no yes/no option at all is refused", !r.ok, r.ok ? r.option.text : r.reason);
}

// ---- 3. cross-fill safety (the old .includes() bugs) ---------------------
console.log("\n== cross-fill safety ==");
{
  let r = A.pickChoice(opts("Female", "Male", "Non-binary", "I prefer not to disclose"), "Male", {});
  check("Gender Male never selects Female", r.ok && r.option.text === "Male", r.ok ? r.option.text : r.reason);

  r = A.pickChoice(opts("White/Caucasian", "African American/Black", "Asian"), "Asian", {});
  check("Ethnicity Asian never selects Caucasian", r.ok && r.option.text === "Asian", r.ok ? r.option.text : r.reason);

  // Lever's real ethnicity list has three "… Asian …" options and no plain "Asian".
  const leverEth = opts(
    "African American/Black", "East Asian (Chinese, Japanese, Korean, Mongolian, Tibetan, Taiwanese, etc.)",
    "Hispanic, Latinx, or Spanish origin", "Middle Eastern or North African",
    "South Asian (Bangladeshi, Bhutanese, Indian, Nepali, Pakistani, Sri Lankan)",
    "Southeast Asian (Burmese, Cambodian, Filipino, Hmong, Indonesia, Laotian, Malaysian)",
    "White/Caucasian", "I prefer not to disclose");
  r = A.pickChoice(leverEth, "Asian", {});
  check("an ambiguous ethnicity list is handed back, not guessed", !r.ok, r.ok ? r.option.text : r.reason);

  r = A.pickChoice(leverEth, "South Asian", {});
  check("a specific ethnicity still resolves", r.ok && /^South Asian/.test(r.option.text), r.ok ? r.option.text : r.reason);

  r = A.pickChoice(leverEth, "Decline to self identify", { intent: "decline" });
  check("decline maps to “I prefer not to disclose”", r.ok && /prefer not/.test(r.option.text), r.ok ? r.option.text : r.reason);

  r = A.pickChoice(opts("Male", "Female"), "Decline to self identify", { intent: "decline" });
  check("decline with no decline option is refused", !r.ok, r.ok ? r.option.text : r.reason);
}

// ---- 4. country-aware work eligibility -----------------------------------
console.log("\n== work eligibility ==");
{
  const inProfile = { authorizedCountries: ["in"], authorizedToWork: "yes", requireSponsorship: "no" };
  const euProfile = { authorizedCountries: ["in", "eu"], authorizedToWork: "yes", requireSponsorship: "no" };

  let r = A.resolveWorkEligibility("authorized", "Are you legally authorized to work in the United States for our Company?", inProfile);
  check("US authorization for an India-only candidate -> no", r.answer === "no" && !r.assumed, `${r.answer} (${r.reason})`);

  r = A.resolveWorkEligibility("sponsorship", "Will you now or in the future require visa sponsorship to work in the United States?", inProfile);
  check("US sponsorship for an India-only candidate -> yes", r.answer === "yes" && !r.assumed, `${r.answer} (${r.reason})`);

  r = A.resolveWorkEligibility("authorized", "Are you authorized to work in India?", inProfile);
  check("India authorization -> yes", r.answer === "yes", `${r.answer} (${r.reason})`);

  r = A.resolveWorkEligibility("authorized", "Are you legally authorized to work in Germany?", euProfile);
  check("EU tick covers Germany", r.answer === "yes", `${r.answer} (${r.reason})`);

  r = A.resolveWorkEligibility("authorized", "Are you legally authorized to work in Germany?", inProfile);
  check("Germany without the EU tick -> no", r.answer === "no", `${r.answer} (${r.reason})`);

  r = A.resolveWorkEligibility("authorized", "Are you legally authorized to work for this employer?", inProfile);
  check("no country named -> profile default, flagged as assumed", r.answer === "yes" && r.assumed === true, `${r.answer} assumed=${r.assumed}`);

  // "us" the pronoun must never be read as the USA.
  check("“work with us” is not the USA", A.countriesIn("Are you able to work with us full time?").length === 0,
    A.countriesIn("Are you able to work with us full time?").join(","));
  check("“in the US” is the USA", A.countriesIn("Are you authorized to work in the US?").includes("us"));
  check("“Northern Ireland” is not Ireland", !A.countriesIn("Do you live in Northern Ireland?").includes("ie"));
}

// ---- 5. numeric ranges ---------------------------------------------------
console.log("\n== numeric range answers ==");
{
  const ranges = opts("Select...", "0-2 years", "3-5 years", "6-10 years", "More than 10 years");
  let r = A.pickNumericRange(ranges, "6");
  check("6 years -> “6-10 years”", r.ok && /6-10/.test(r.option.text), r.ok ? r.option.text : r.reason);
  r = A.pickNumericRange(ranges, "12");
  check("12 years -> “More than 10 years”", r.ok && /More than/.test(r.option.text), r.ok ? r.option.text : r.reason);
  r = A.pickNumericRange(opts("Less than 1", "1-3"), "6");
  check("a number outside every range is refused", !r.ok, r.ok ? r.option.text : r.reason);
}

// ---- 6. specificity: a qualified question is not the generic field -------
console.log("\n== label specificity ==");
{
  function matchOne(html, id) {
    const w = makeWindow(html);
    const units = w.JA.Widgets.discover(w.document, () => false);
    const infos = units.map((u) => w.JA.Matcher.describe(u, w.JA.Ats.GENERIC));
    const plan = w.JA.Matcher.plan(infos, w.JA.Ats.GENERIC);
    const p = plan.proposals.find((x) => x.info.el.id === id);
    return p ? p.field.id : null;
  }
  const q = (label, id) => `<div><label for="${id}">${label}</label><input id="${id}" type="text"></div>`;

  check("“Years of experience” -> yearsOfExperience",
    matchOne(q("Years of experience", "a"), "a") === "yearsOfExperience", matchOne(q("Years of experience", "a"), "a"));
  check("“How many years of experience do you have with Kubernetes?” is NOT yearsOfExperience",
    matchOne(q("How many years of experience do you have with Kubernetes?", "b"), "b") !== "yearsOfExperience",
    matchOne(q("How many years of experience do you have with Kubernetes?", "b"), "b"));
  check("“Earliest start date” -> earliestStartDate (not education start year)",
    matchOne(q("Earliest start date", "esd"), "esd") === "earliestStartDate",
    matchOne(q("Earliest start date", "esd"), "esd"));
  check("“Current company” -> currentCompany",
    matchOne(q("Current company", "c"), "c") === "currentCompany", matchOne(q("Current company", "c"), "c"));
  check("“Current company name” is not full name",
    matchOne(q("Current company name", "d"), "d") !== "fullName", matchOne(q("Current company name", "d"), "d"));
  check("“Emergency contact name” fills nothing",
    matchOne(q("Emergency contact name", "e"), "e") === null, matchOne(q("Emergency contact name", "e"), "e"));
  check("“Confirm email” -> confirmEmail, not email",
    matchOne(q("Confirm email address", "f"), "f") === "confirmEmail", matchOne(q("Confirm email address", "f"), "f"));
  check("“What is the address from which you plan on working?” is not the street address",
    matchOne(q("What is the address from which you plan on working? If you would need to relocate, please say so.", "g"), "g") !== "address",
    matchOne(q("What is the address from which you plan on working? If you would need to relocate, please say so.", "g"), "g"));

  // Two name fields must not both claim fullName.
  const w2 = makeWindow(q("First name", "fn") + q("Last name", "ln"));
  const u2 = w2.JA.Widgets.discover(w2.document, () => false);
  const pl2 = w2.JA.Matcher.plan(u2.map((u) => w2.JA.Matcher.describe(u, w2.JA.Ats.GENERIC)), w2.JA.Ats.GENERIC);
  const ids = pl2.proposals.map((p) => p.field.id).sort();
  check("first/last name resolve separately", ids.join(",") === "firstName,lastName", ids.join(","));
}

// ---- 6b. the extension must not scan its own UI --------------------------
console.log("\n== shadow-DOM self-scan ==");
{
  // The panel and the settings overlay live in shadow roots that the discovery walk
  // pierces on purpose. closest() cannot see past a shadow boundary, so an ancestor test
  // built on it silently lets the extension discover its own controls: the panel's
  // per-row dropdowns become phantom fields, and the settings overlay's "Dial code" box
  // registers as a phone country code — which strips the +91 off the number being filled
  // into the real form.
  const w = makeWindow(`<div><label for="pf">Phone</label><input id="pf" type="tel"></div>`);
  const doc = w.document;
  const host = doc.createElement("div");
  host.id = "ja-autofill-root";
  doc.body.appendChild(host);
  const shadow = host.attachShadow({ mode: "open" });
  const ours = doc.createElement("input");
  ours.type = "text";
  ours.setAttribute("aria-label", "Dial code");
  shadow.appendChild(ours);
  const ourSelect = doc.createElement("select");
  ourSelect.setAttribute("aria-label", "First name");
  shadow.appendChild(ourSelect);

  check("deepQueryAll does reach into shadow roots (so the guard is load-bearing)",
    w.JA.Util.deepQueryAll(doc, "input, select").includes(ours));
  check("isInside sees through a shadow boundary", w.JA.Util.isInside(ours, ["ja-autofill-root"]));
  check("closest() alone does NOT (the original bug)", ours.closest("#ja-autofill-root") === null);
  check("a page field is not mistaken for ours",
    !w.JA.Util.isInside(doc.getElementById("pf"), ["ja-autofill-root"]));

  const isOurs = (el) => w.JA.Util.isInside(el, ["ja-autofill-root", "ja-settings-root"]);
  const units = w.JA.Widgets.discover(doc, isOurs);
  check("discovery excludes the extension's own controls", units.length === 1,
    units.map((u) => u.primary.getAttribute("aria-label") || u.primary.id).join(", "));

  // Without the guard the overlay's "Dial code" box would become a phoneCountryCode unit,
  // and the phone would then be filled with the national number only.
  const infos = w.JA.Widgets.discover(doc, isOurs).map((u) => w.JA.Matcher.describe(u, w.JA.Ats.GENERIC));
  const plan = w.JA.Matcher.plan(infos, w.JA.Ats.GENERIC);
  const phone = plan.proposals.find((p) => p.field.id === "phone");
  const hasCC = plan.proposals.some((p) => p.field.id === "phoneCountryCode");
  const answer = w.JA.Profile.resolve(
    { phone: { country: "India", countryCode: "+91", number: "9876543210" } },
    phone, { hasCountryCodeUnit: hasCC });
  check("phone keeps its dial code when the form has no country-code field",
    answer.value === "+91 9876543210", answer.value);
}

// ---- 6c. a dropdown showing its placeholder is not "already filled" -------
console.log("\n== placeholder vs value ==");
{
  const w = makeWindow(
    `<div><label for="a">County</label>
       <button id="a" aria-haspopup="true"><div class="fab-SelectToggle__placeholder">–Select–</div></button></div>
     <div><label for="b">Country</label>
       <button id="b" aria-haspopup="true"><div class="fab-SelectToggle__value">United States</div></button></div>`);
  const units = w.JA.Widgets.discover(w.document, () => false);
  const byId = (id) => units.find((u) => u.primary.id === id);
  check("an unchosen dropdown reads as empty", w.JA.Widgets.readValue(byId("a")) === "",
    JSON.stringify(w.JA.Widgets.readValue(byId("a"))));
  check("a chosen dropdown reads its value", w.JA.Widgets.readValue(byId("b")) === "United States",
    w.JA.Widgets.readValue(byId("b")));
}

// ---- 6d. anti-bot and framework plumbing is never offered ----------------
console.log("\n== honeypots and plumbing ==");
{
  const w = makeWindow(
    `<div aria-hidden="true"><label for="hp">Please leave this field blank</label>
       <input id="hp" name="nickname_hpcsaf" type="text"></div>
     <textarea name="g-recaptcha-response"></textarea>
     <div><textarea id="q" name="q">x</textarea>
       <textarea aria-hidden="true" readonly tabindex="-1"></textarea></div>
     <div><label for="real">First name</label><input id="real" type="text"></div>`);
  const units = w.JA.Widgets.discover(w.document, () => false);
  const names = units.map((u) => u.primary.getAttribute("name") || u.primary.id);
  check("the honeypot is dropped", !names.includes("nickname_hpcsaf"), names.join(", "));
  check("the reCAPTCHA response is dropped", !names.includes("g-recaptcha-response"), names.join(", "));
  check("the autosize mirror is dropped", units.filter((u) => u.kind === "longtext").length === 1,
    `${units.filter((u) => u.kind === "longtext").length}`);
  check("the real fields survive", names.includes("real") && names.includes("q"), names.join(", "));
}

// ---- 6e. Ashby-style yes/no button pairs ---------------------------------
console.log("\n== button-pair yes/no widgets ==");
{
  const w = makeWindow(
    `<div class="fieldEntry"><label for="q1">Do you have a minimum of 7 years of experience?</label>
       <div><button>Yes</button><button>No</button><input name="q1" tabindex="-1" type="checkbox"></div></div>
     <div><label for="ok">I agree to the terms</label><input id="ok" type="checkbox"></div>
     <form><button type="submit">Submit</button><button>Cancel</button><input name="z" tabindex="-1" type="checkbox"></form>`);
  const units = w.JA.Widgets.discover(w.document, () => false);
  const bg = units.filter((u) => u.kind === "buttongroup");
  check("a Yes/No button pair becomes one option group", bg.length === 1, `${bg.length}`);
  if (bg.length) {
    const opts2 = w.JA.Widgets.listOptionsSync(bg[0]).map((o) => o.text);
    check("its options are the button labels", opts2.join("/") === "Yes/No", opts2.join("/"));
  }
  check("a plain consent checkbox stays a checkbox",
    units.some((u) => u.primary.id === "ok" && u.kind === "checkbox"));
  check("Submit/Cancel buttons are not mistaken for options",
    !units.some((u) => u.kind === "buttongroup" && u.primary.getAttribute("name") === "z"));
}

// ---- 6f. answerBook rescue (the centralized fromAnswerBook) --------------
console.log("\n== answerBook rescue ==");
{
  const ab = [
    { id: "a1", pattern: "how did you hear", match: "contains", answer: "Company website" },
    { id: "a2", pattern: "notice period", match: "contains", answer: "2 weeks" },
  ];
  // A custom select (choice capability) → taught choice answer.
  let t = P.fromAnswerBook({ label: "How did you hear about us?", caps: ["choice"], kind: "select" }, ab);
  check("rescue maps a custom select to its taught option",
    t && t.ok && t.kind === "choice" && t.value === "Company website", JSON.stringify(t));
  // A yes/no phrasing on a choice control collapses to a boolean answer.
  t = P.fromAnswerBook({ label: "Are you willing to relocate?", caps: ["choice"], kind: "radiogroup" },
    [{ id: "x", pattern: "relocate", match: "contains", answer: "yes" }]);
  check("a taught yes becomes a boolean answer", t && t.ok && t.kind === "boolean" && t.value === "yes", JSON.stringify(t));
  // A free-text custom question → taught text answer.
  t = P.fromAnswerBook({ label: "Notice period", caps: ["text"], kind: "text" }, ab);
  check("rescue fills a free-text custom question", t && t.ok && t.kind === "text" && t.value === "2 weeks", JSON.stringify(t));
  // No matching rule → null. The filler must never guess at an unseen question.
  check("no rule → null (never guessed)",
    P.fromAnswerBook({ label: "Favourite programming language?", caps: ["text"], kind: "text" }, ab) === null);
  check("empty answerBook → null",
    P.fromAnswerBook({ label: "Anything", caps: ["text"], kind: "text" }, []) === null);
}

// ---- 7. end-to-end fill + verify on native widgets -----------------------
console.log("\n== fill and verify (native widgets) ==");
(async () => {
  const html = `
    <form>
      <li class="application-question">
        <div class="application-label"><div class="text">Are you authorized to work in the United States?<span class="required">*</span></div></div>
        <div class="application-field">
          <ul>
            <li><label><input type="radio" name="q1" value="Yes"><span>Yes</span></label></li>
            <li><label><input type="radio" name="q1" value="No"><span>No</span></label></li>
          </ul>
        </div>
      </li>
      <li class="application-question">
        <div class="application-label"><div class="text">Will you now or in the future require our company to file a petition or application for employment-based immigration status on your behalf to work in the United States?</div></div>
        <div class="application-field">
          <select name="q2"><option value="">Select...</option><option value="Yes">Yes</option><option value="No">No</option></select>
        </div>
      </li>
      <div><label for="em">Email</label><input id="em" type="email"></div>
      <div><label for="gd">Gender</label>
        <select id="gd"><option value="">Select...</option><option>Female</option><option>Male</option><option>Decline To Self Identify</option></select>
      </div>
    </form>`;
  const w = makeWindow(html);
  const JA = w.JA;
  const profile = Object.assign(JA.Storage ? {} : {}, {
    email: "someone@example.com",
    authorizedCountries: ["in"],
    authorizedToWork: "yes", requireSponsorship: "no",
    gender: "Male",
    phone: {}, education: [], resumes: [], answerBook: [],
  });

  const units = JA.Widgets.discover(w.document, () => false);
  const infos = units.map((u) => JA.Matcher.describe(u, JA.Ats.GENERIC));
  const plan = JA.Matcher.plan(infos, JA.Ats.GENERIC);

  const byField = (id) => plan.proposals.find((p) => p.field.id === id);
  check("radio group -> authorizedToWork", !!byField("authorizedToWork"));
  check("legalese select -> requireSponsorship", !!byField("requireSponsorship"));
  check("email -> email", !!byField("email"));
  check("gender select -> gender", !!byField("gender"));

  for (const [fieldId, expect] of [["authorizedToWork", "No"], ["requireSponsorship", "Yes"],
                                   ["email", "someone@example.com"], ["gender", "Male"]]) {
    const p = byField(fieldId);
    if (!p) { check(`fill ${fieldId}`, false, "no proposal"); continue; }
    const answer = JA.Profile.resolve(profile, p, {});
    const res = await JA.Fill.execute(p, answer, {});
    const shown = JA.Widgets.readValue(p.info.unit);
    check(`fill ${fieldId} -> "${expect}" (verified in the DOM)`,
      res.status === "filled" && shown === expect, `status=${res.status} shown="${shown}" msg=${res.message}`);
  }

  // The US question must resolve to "No" for an India-only candidate, and the sponsorship
  // question to "Yes" — the inverse of what a single global yes/no would have produced.
  const authRadio = Array.from(w.document.querySelectorAll('input[name="q1"]')).find((r) => r.checked);
  check("the US authorization radio is set to No", authRadio && authRadio.value === "No", authRadio ? authRadio.value : "none checked");
  check("the sponsorship select is set to Yes", w.document.querySelector('select[name="q2"]').value === "Yes",
    w.document.querySelector('select[name="q2"]').value);

  // A value the form does not offer must be refused and must leave the DOM untouched.
  const gd = w.document.getElementById("gd");
  gd.value = "";
  const gp = byField("gender");
  const res = await JA.Fill.execute(gp, { ok: true, kind: "choice", value: "Genderfluid", synonyms: [] }, {});
  check("an unofferable answer is refused, DOM untouched", res.status === "needs-you" && gd.value === "",
    `status=${res.status} value="${gd.value}" msg=${res.message}`);

  // A country-less eligibility question falls back to the profile default, and must be
  // flagged so the panel does not pre-tick it.
  const bare = A.resolveWorkEligibility("sponsorship", "Do you require sponsorship?", profile);
  check("country-less sponsorship question is flagged as assumed", bare.assumed === true, JSON.stringify(bare));

  // ---- 7b. numeric answer onto a range <select> (years of experience) -----
  // A numeric profile value ("6") landing on a choice control must route through the range
  // matcher, not be typed into the select. Regression for the numericOnChoice fix in fill.js.
  {
    const w2 = makeWindow(`<div><label for="y">Years of experience</label>
       <select id="y"><option value="">Select...</option><option value="0-2">0-2 years</option>
         <option value="3-5">3-5 years</option><option value="6-8">6-8 years</option>
         <option value="9+">9+ years</option></select></div>`);
    const JA2 = w2.JA;
    const u2 = JA2.Widgets.discover(w2.document, () => false);
    const plan2 = JA2.Matcher.plan(u2.map((u) => JA2.Matcher.describe(u, JA2.Ats.GENERIC)), JA2.Ats.GENERIC);
    const yp = plan2.proposals.find((p) => p.field.id === "yearsOfExperience");
    check("years-of-experience select is matched", !!yp);
    if (yp) {
      const ans = JA2.Profile.resolve({ yearsOfExperience: "6" }, yp, {});
      const res = await JA2.Fill.execute(yp, ans, {});
      const shown = JA2.Widgets.readValue(yp.info.unit);
      check("numeric “6” fills the matching range option (6-8)",
        res.status === "filled" && /6-8/.test(shown), `status=${res.status} shown="${shown}" msg=${res.message}`);
    }
  }

  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
