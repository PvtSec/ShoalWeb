// Mounts the profile editor (lib/settings.js) against a stubbed chrome.storage and checks
// that every profile field is reachable, that edits persist, and that the repeating lists
// (education, saved answers, resumes) add and remove correctly.
//
// The same mount() backs the in-page overlay and the options page, so this covers both.
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const EXT = path.resolve(__dirname, "..");
const LIBS = ["lib/storage.js", "lib/util.js", "lib/answers.js", "lib/settings.js"];

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; console.log(`  FAIL  ${name}${detail !== undefined ? "  — " + detail : ""}`); }
}

function makeWindow() {
  const dom = new JSDOM(`<!doctype html><html><body><div id="root"></div></body></html>`,
    { url: "https://jobs.lever.co/x", pretendToBeVisual: true, runScripts: "outside-only" });
  const w = dom.window;
  w.Element.prototype.getBoundingClientRect = () => ({ width: 120, height: 24, top: 0, left: 0, right: 120, bottom: 24 });
  w.Element.prototype.getClientRects = () => [{ width: 120, height: 24 }];

  // Minimal chrome.storage.local, synchronous under the hood.
  const store = {};
  w.chrome = {
    runtime: { getURL: (p) => p, onMessage: { addListener() {} } },
    storage: {
      local: {
        get(key, cb) {
          const keys = Array.isArray(key) ? key : [key];
          const out = {};
          for (const k of keys) if (k in store) out[k] = JSON.parse(JSON.stringify(store[k]));
          cb(out);
        },
        set(obj, cb) { Object.assign(store, JSON.parse(JSON.stringify(obj))); if (cb) cb(); },
        remove(keys, cb) { for (const k of [].concat(keys)) delete store[k]; if (cb) cb(); },
      },
      onChanged: { addListener() {}, removeListener() {} },
    },
  };
  for (const lib of LIBS) w.eval(fs.readFileSync(path.join(EXT, lib), "utf-8"));
  return { w, store };
}

(async () => {
  const { w, store } = makeWindow();
  const root = w.document.getElementById("root");
  let closed = false;
  const handle = w.JA.Settings.mount(root, { onClose: () => { closed = true; } });
  await new Promise((r) => setTimeout(r, 60)); // storage.get is async-by-callback

  console.log("\n== the editor renders ==");
  const inputs = root.querySelectorAll("input, select, textarea");
  check(`controls rendered (${inputs.length})`, inputs.length > 40, `${inputs.length}`);
  const sections = Array.from(root.querySelectorAll("section h2")).map((h) => h.textContent);
  const expected = ["Personal info", "Address", "Links", "Work eligibility",
    "Standard yes / no answers", "Referral", "Compensation", "Education",
    "Experience & availability", "EEO / demographic (voluntary)", "Saved answers", "Resumes"];
  for (const t of expected) check(`section “${t}”`, sections.includes(t), sections.join(" | "));
  check("close button is wired when a handler is given", !!root.querySelector(".s-close"));

  console.log("\n== every profile field is editable ==");
  const labels = Array.from(root.querySelectorAll(".flabel")).map((l) => l.textContent);
  for (const t of ["First name", "Last name", "Email", "Phone number", "Dial code",
                   "Location (city)", "Street address", "State / province", "Postal code",
                   "LinkedIn URL", "GitHub URL", "Total years of experience", "Notice period",
                   "Gender", "Race / ethnicity", "Veteran status", "Disability",
                   "Current CTC / salary", "Expected CTC / salary"]) {
    check(`field “${t}”`, labels.includes(t), "");
  }

  console.log("\n== edits persist ==");
  const findByLabel = (text) => {
    for (const f of root.querySelectorAll(".f")) {
      const l = f.querySelector(".flabel");
      if (l && l.textContent === text) return f.querySelector("input, select, textarea");
    }
    return null;
  };
  const first = findByLabel("First name");
  first.value = "Ada";
  first.dispatchEvent(new w.Event("change", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 40));
  check("typing a name saves it", store.profile && store.profile.firstName === "Ada",
    store.profile && store.profile.firstName);

  const dial = findByLabel("Dial code");
  dial.value = "+44";
  dial.dispatchEvent(new w.Event("change", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 40));
  check("a nested path (phone.countryCode) saves", store.profile.phone.countryCode === "+44",
    JSON.stringify(store.profile.phone));

  console.log("\n== work-authorized regions ==");
  const ticks = root.querySelectorAll(".countries input[type=checkbox]");
  check(`region tick boxes rendered (${ticks.length})`, ticks.length >= 20, `${ticks.length}`);
  const india = Array.from(root.querySelectorAll(".countries .chk"))
    .find((l) => /India/.test(l.textContent));
  check("India is ticked by default", india && india.querySelector("input").checked);
  const eu = Array.from(root.querySelectorAll(".countries .chk"))
    .find((l) => /European Union/i.test(l.textContent));
  check("European Union is offered", !!eu, "not found");
  if (eu) {
    const cb = eu.querySelector("input");
    cb.checked = true;
    cb.dispatchEvent(new w.Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    check("ticking EU saves it", (store.profile.authorizedCountries || []).includes("eu"),
      JSON.stringify(store.profile.authorizedCountries));
  }

  console.log("\n== repeating lists ==");
  const addBtn = (sectionTitle) => {
    for (const s of root.querySelectorAll("section")) {
      const h = s.querySelector("h2");
      if (h && h.textContent === sectionTitle) return s.querySelector(".sec-head .btn");
    }
    return null;
  };

  addBtn("Education").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 50));
  check("adding an education entry renders its fields",
    root.querySelectorAll(".list.edu li input").length === 6,
    `${root.querySelectorAll(".list.edu li input").length} inputs`);
  const school = root.querySelector(".list.edu li input");
  school.value = "IIT";
  school.dispatchEvent(new w.Event("change", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 40));
  check("education edits persist", store.profile.education[0].institution === "IIT",
    JSON.stringify(store.profile.education[0]));

  addBtn("Saved answers").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 50));
  const rule = root.querySelector(".list.rules li");
  check("adding a saved answer renders pattern + match + answer",
    !!rule && rule.querySelectorAll("input").length === 2 && !!rule.querySelector("select"));
  if (rule) {
    const pat = rule.querySelector("input");
    pat.value = "Are you open to working in-person";
    pat.dispatchEvent(new w.Event("change", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    check("saved-answer edits persist",
      store.profile.answerBook[0].pattern === "Are you open to working in-person",
      JSON.stringify(store.profile.answerBook[0]));
    const remove = rule.querySelector(".btn.danger");
    remove.dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    check("removing a saved answer persists", store.profile.answerBook.length === 0,
      JSON.stringify(store.profile.answerBook));
  }

  console.log("\n== resumes ==");
  check("resume picker is a real file input (no popup to dismiss it)",
    !!root.querySelector(".filebtn input[type=file]"));
  check("empty state explains itself",
    /No resumes yet/.test(root.querySelector(".list.resumes").textContent));

  console.log("\n== teardown ==");
  root.querySelector(".s-close").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
  check("close handler fires", closed);
  handle.destroy();
  check("destroy removes the UI", root.children.length === 0, `${root.children.length} left`);

  console.log(`\n${pass} passed, ${fail} failed\n`);
  process.exit(fail ? 1 : 0);
})();
