// lib/settings.js — the profile editor, built from a declarative spec so it can be mounted
// anywhere: as an overlay on the page you are applying from (the normal case), or into the
// extension's own options page when the current tab cannot be scripted (chrome:// URLs, the
// Web Store, a blank tab).
//
// Mounting it over the page removes the reason the old separate window existed: a toolbar
// popup closes the moment the OS file picker takes focus, which silently lost resume
// uploads. An in-page overlay has no such problem, and you can see the form you are
// configuring for.
//
// Everything saves as you type. Shared via globalThis.JA.
(function () {
  "use strict";
  const JA = (globalThis.JA = globalThis.JA || {});

  const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SAR", "SGD", "AUD", "CAD", "CHF",
    "JPY", "ZAR", "BRL", "MXN", "PLN", "SEK", "NZD", "HKD", "MYR", "NGN"];

  // Regions offered as work-authorization tick boxes. The full country table lives in
  // lib/answers.js; this is the shortlist worth surfacing.
  const AUTH_REGIONS = ["in", "eu", "uk", "us", "ca", "au", "nz", "sg", "ae", "jp", "kr",
    "za", "br", "ch", "no", "il", "my", "ph", "id", "th", "vn", "hk", "sa", "qa", "tr", "mx"];

  const YESNO = [["", "—"], ["yes", "Yes"], ["no", "No"]];

  const GENDERS = ["Decline to self identify", "Male", "Female", "Non-binary",
    "Prefer to self describe", "Prefer not to say"];
  const ETHNICITIES = ["Decline to self identify", "American Indian or Alaska Native", "Asian",
    "Black or African American", "Hispanic or Latino",
    "Native Hawaiian or Other Pacific Islander", "White", "Two or more races", "Prefer not to say"];
  const VETERAN = ["Decline to self identify", "I am a veteran", "I am not a veteran",
    "I identify as one or more of the classifications of a protected veteran",
    "I am not a protected veteran"];
  const DISABILITY = ["Decline to self identify", "Yes, I have a disability",
    "No, I do not have a disability", "I do not wish to answer"];

  // path: a profile key, or [key, subkey] for the nested phone/salary objects.
  const t = (path, label, opts) => Object.assign({ kind: "text", path, label }, opts || {});
  const yn = (path, label, opts) => Object.assign({ kind: "select", path, label, options: YESNO }, opts || {});
  const sel = (path, label, list, opts) =>
    Object.assign({ kind: "select", path, label, options: list.map((o) => [o, o]) }, opts || {});

  const SPEC = [
    {
      title: "Personal info",
      rows: [
        [t("firstName", "First name"), t("lastName", "Last name")],
        [t("preferredName", "Preferred name", { placeholder: "defaults to your first name" }),
         t("pronouns", "Pronouns", { placeholder: "they/them" })],
        [t("email", "Email", { type: "email" })],
        [t(["phone", "country"], "Phone country", { placeholder: "India" }),
         t(["phone", "countryCode"], "Dial code", { placeholder: "+91" }),
         t(["phone", "number"], "Phone number", { placeholder: "9876543210" })],
      ],
      hint: "A single phone box gets code + number. If the form splits them, each part goes to its own field; if it uses an international phone widget, it gets the full +91… number and derives the country itself.",
    },
    {
      title: "Address",
      rows: [
        [t("location", "Location (city)", { placeholder: "Bengaluru, India" }), t("country", "Country", { placeholder: "India" })],
        [t("address", "Street address"), t("state", "State / province"), t("postalCode", "Postal code")],
      ],
    },
    {
      title: "Links",
      rows: [
        [t("linkedIn", "LinkedIn URL", { type: "url", placeholder: "https://…" }),
         t("github", "GitHub URL", { type: "url", placeholder: "https://…" })],
        [t("website", "Website / portfolio URL", { type: "url", placeholder: "https://…" })],
        [t("coverLetter", "Default cover letter (text)", { kind: "textarea", rows: 3, placeholder: "Optional text for cover-letter boxes" })],
      ],
    },
    {
      title: "Work eligibility",
      hint: "Forms ask this per country — “are you authorized to work in the United States?”. Tick every region where you can work WITHOUT sponsorship, and each question is answered against the country it actually names. Ticking European Union covers every EU member state.",
      countries: true,
      rows: [
        [yn("authorizedToWork", "No country named — authorized to work?"),
         yn("requireSponsorship", "No country named — need sponsorship?")],
      ],
    },
    {
      title: "Standard yes / no answers",
      hint: "Leave any of these blank and the question is handed back to you instead of guessed at.",
      rows: [
        [yn("previouslyWorked", "Worked here before"), yn("previouslyInterviewed", "Interviewed here before"),
         yn("willingToRelocate", "Willing to relocate")],
        [yn("over18", "18 or older"), yn("willingBackgroundCheck", "Consent to background check"),
         yn("hispanicLatino", "Hispanic / Latino")],
      ],
    },
    {
      title: "Referral",
      rows: [
        [yn("referral", "Were you referred?"),
         t("referralSource", "How did you hear about us", { placeholder: "LinkedIn / Job board / …" }),
         t("referralName", "Referrer name")],
      ],
    },
    {
      title: "Compensation",
      hint: "Only the number goes into salary boxes; the currency is matched to a currency dropdown when the form has one.",
      rows: [
        [t(["currentSalary", "value"], "Current CTC / salary", { placeholder: "1200000" }),
         sel(["currentSalary", "currency"], "Currency", CURRENCIES)],
        [t(["expectedSalary", "value"], "Expected CTC / salary", { placeholder: "1800000" }),
         sel(["expectedSalary", "currency"], "Currency", CURRENCIES)],
      ],
    },
    { title: "Education", education: true,
      hint: "Order matters — a form asking for two schools gets entry 1 in the first row and entry 2 in the second." },
    {
      title: "Experience & availability",
      rows: [
        [t("currentTitle", "Current title"), t("currentCompany", "Current company")],
        [t("yearsOfExperience", "Total years of experience", { placeholder: "6" })],
        [t("noticePeriod", "Notice period", { placeholder: "30 days / Immediate" }),
         t("earliestStartDate", "Earliest start date", { placeholder: "2026-09-01 / Immediate" })],
      ],
      hint: "Years of experience is used only for a form's TOTAL years question. “Years of experience with Kubernetes” is a different question and is handed back to you.",
    },
    {
      title: "EEO / demographic (voluntary)",
      hint: "Defaults to “Decline to self identify”. Your answer is matched to the form's own option wording, whole words only — so “Male” can never land in “Female”. If a form's options are genuinely ambiguous, the question comes back to you.",
      rows: [
        [sel("gender", "Gender", GENDERS), sel("ethnicity", "Race / ethnicity", ETHNICITIES)],
        [sel("veteranStatus", "Veteran status", VETERAN), sel("disability", "Disability", DISABILITY)],
      ],
    },
    { title: "Saved answers", answerBook: true,
      hint: "Screening questions vary per company, so the extension refuses to guess at them. Answer one from the panel on a live form (“Remember”) or add it here, and every form that asks it again is filled automatically. This is what makes an ATS it has never seen reliable." },
    { title: "Resumes", resumes: true,
      hint: "Give each one keywords for the roles it fits (e.g. pentest appsec sdet). The best keyword match to the job title is uploaded; otherwise the default." },
  ];

  // ---- mounting -----------------------------------------------------------

  function getPath(obj, path) {
    if (Array.isArray(path)) return (obj[path[0]] && obj[path[0]][path[1]]) || "";
    return obj[path] == null ? "" : obj[path];
  }
  function setPath(obj, path, val) {
    if (Array.isArray(path)) {
      if (!obj[path[0]]) obj[path[0]] = {};
      obj[path[0]][path[1]] = val;
    } else obj[path] = val;
  }

  function h(tag, opts, ...kids) {
    const n = document.createElement(tag);
    if (opts) {
      if (opts.cls) n.className = opts.cls;
      if (opts.text != null) n.textContent = opts.text;
      if (opts.title) n.title = opts.title;
      if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) if (v != null) n.setAttribute(k, v);
      if (opts.on) for (const [k, fn] of Object.entries(opts.on)) n.addEventListener(k, fn);
    }
    for (const k of kids) if (k) n.appendChild(k);
    return n;
  }

  // root: a ShadowRoot or an Element. Returns { destroy() }.
  function mount(root, options) {
    const S = JA.Storage;
    const A = JA.Answers;
    const opts = options || {};
    let profile = null;
    let saving = false;

    const wrap = h("div", { cls: "ja-settings" });
    root.appendChild(wrap);

    async function persist() {
      saving = true;
      try { await S.saveProfile(profile); } finally { setTimeout(() => { saving = false; }, 50); }
    }

    function status(msg) {
      const s = wrap.querySelector(".io-status");
      if (!s) return;
      s.textContent = msg;
      clearTimeout(status._t);
      status._t = setTimeout(() => { s.textContent = ""; }, 3000);
    }

    // ---- field widgets ----
    function field(def) {
      const box = h("div", { cls: "f" });
      box.appendChild(h("label", { cls: "flabel", text: def.label }));
      let input;
      if (def.kind === "textarea") {
        input = h("textarea", { attrs: { rows: def.rows || 3, placeholder: def.placeholder } });
      } else if (def.kind === "select") {
        input = h("select");
        for (const o of def.options) {
          const [value, text] = Array.isArray(o) ? o : [o, o];
          input.appendChild(h("option", { text, attrs: { value } }));
        }
      } else {
        input = h("input", { attrs: { type: def.type || "text", placeholder: def.placeholder } });
      }
      input.value = getPath(profile, def.path);
      input.addEventListener("change", async () => {
        setPath(profile, def.path, input.value);
        await persist();
      });
      box.appendChild(input);
      return box;
    }

    function section(spec) {
      const sec = h("section");
      const head = h("div", { cls: "sec-head" }, h("h2", { text: spec.title }));
      sec.appendChild(head);
      if (spec.hint) sec.appendChild(h("p", { cls: "hint", text: spec.hint }));
      if (spec.countries) sec.appendChild(countryPicker());
      for (const row of spec.rows || []) {
        const g = h("div", { cls: "grid g" + row.length });
        for (const def of row) g.appendChild(field(def));
        sec.appendChild(g);
      }
      if (spec.education) { head.appendChild(addButton("+ Add", addEducation)); sec.appendChild(h("ul", { cls: "list edu" })); }
      if (spec.answerBook) { head.appendChild(addButton("+ Add", addRule)); sec.appendChild(h("ul", { cls: "list rules" })); }
      if (spec.resumes) { head.appendChild(resumeButton()); sec.appendChild(h("ul", { cls: "list resumes" })); }
      return sec;
    }

    function addButton(text, fn) {
      return h("button", { cls: "btn ghost", text, on: { click: fn } });
    }

    // ---- work-authorized regions ----
    function countryPicker() {
      const box = h("div", { cls: "countries" });
      const selected = new Set(profile.authorizedCountries || []);
      for (const key of AUTH_REGIONS) {
        const raw = (A && A.COUNTRY_LABEL && A.COUNTRY_LABEL[key]) || key;
        const label = raw.replace(/\b\w/g, (c) => c.toUpperCase());
        const cb = h("input", { attrs: { type: "checkbox" } });
        cb.checked = selected.has(key);
        cb.addEventListener("change", async () => {
          const set = new Set(profile.authorizedCountries || []);
          if (cb.checked) set.add(key); else set.delete(key);
          profile.authorizedCountries = Array.from(set);
          await persist();
        });
        box.appendChild(h("label", { cls: "chk" }, cb, h("span", { text: " " + label })));
      }
      return box;
    }

    // ---- education ----
    const EDU_FIELDS = [
      ["institution", "Institution / university"], ["degree", "Degree"],
      ["fieldOfStudy", "Field of study / major"], ["gpa", "GPA / grade"],
      ["startYear", "Start year"], ["endYear", "End / graduation year"],
    ];

    async function addEducation() {
      if (!Array.isArray(profile.education)) profile.education = [];
      profile.education.push({ institution: "", degree: "", fieldOfStudy: "", startYear: "", endYear: "", gpa: "" });
      await persist();
      renderEducation();
    }

    function renderEducation() {
      const list = wrap.querySelector(".list.edu");
      if (!list) return;
      list.innerHTML = "";
      const rows = profile.education || [];
      if (!rows.length) { list.appendChild(h("li", { cls: "empty", text: "No education entries. Click “+ Add”." })); return; }
      rows.forEach((edu, i) => {
        const li = h("li");
        li.appendChild(h("div", { cls: "entry-title", text: `Entry ${i + 1}` }));
        for (let k = 0; k < EDU_FIELDS.length; k += 2) {
          const g = h("div", { cls: "grid g2" });
          for (const [key, ph] of EDU_FIELDS.slice(k, k + 2)) {
            const inp = h("input", { attrs: { type: "text", placeholder: ph } });
            inp.value = edu[key] || "";
            inp.addEventListener("change", async () => { edu[key] = inp.value; await persist(); });
            g.appendChild(inp);
          }
          li.appendChild(g);
        }
        li.appendChild(h("div", { cls: "row-end" }, h("button", {
          cls: "btn ghost danger", text: "Remove",
          on: { click: async () => { profile.education.splice(i, 1); await persist(); renderEducation(); } },
        })));
        list.appendChild(li);
      });
    }

    // ---- saved answers ----
    async function addRule() {
      if (!Array.isArray(profile.answerBook)) profile.answerBook = [];
      profile.answerBook.push({ id: S.genId("a"), pattern: "", match: "contains", answer: "" });
      await persist();
      renderRules();
    }

    function renderRules() {
      const list = wrap.querySelector(".list.rules");
      if (!list) return;
      list.innerHTML = "";
      const rules = profile.answerBook || [];
      if (!rules.length) {
        list.appendChild(h("li", { cls: "empty", text: "No saved answers yet — add one here, or press “Remember” on a live form." }));
        return;
      }
      rules.forEach((rule, i) => {
        const li = h("li");
        const q = h("input", { cls: "wide", attrs: { type: "text", placeholder: "question text to look for" } });
        q.value = rule.pattern || "";
        q.addEventListener("change", async () => { rule.pattern = q.value.trim(); await persist(); });
        li.appendChild(q);

        const mode = h("select", { title: "How the question text is matched" });
        for (const m of ["contains", "exact", "regex"]) {
          const o = h("option", { text: m, attrs: { value: m } });
          if ((rule.match || "contains") === m) o.selected = true;
          mode.appendChild(o);
        }
        mode.addEventListener("change", async () => { rule.match = mode.value; await persist(); });

        const ans = h("input", { attrs: { type: "text", placeholder: "answer (yes / no / free text)" } });
        ans.value = rule.answer || "";
        ans.addEventListener("change", async () => { rule.answer = ans.value.trim(); await persist(); });

        li.appendChild(h("div", { cls: "row" }, mode, ans, h("button", {
          cls: "btn ghost danger", text: "Remove",
          on: { click: async () => { profile.answerBook.splice(i, 1); await persist(); renderRules(); } },
        })));
        list.appendChild(li);
      });
    }

    // ---- resumes ----
    function resumeButton() {
      const input = h("input", { attrs: { type: "file", accept: ".pdf,.doc,.docx,.txt,.rtf", hidden: "hidden" } });
      input.addEventListener("change", () => {
        const file = input.files && input.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async () => {
          const dataUrl = String(reader.result || "");
          const comma = dataUrl.indexOf(",");
          const m = dataUrl.match(/^data:(.*?);base64/);
          const dataB64 = comma >= 0 ? dataUrl.slice(comma + 1) : "";
          if (!dataB64) { status("Could not read that file"); input.value = ""; return; }
          const id = S.genResumeId();
          await S.saveResumeBytes(id, { dataB64, name: file.name, type: m ? m[1] : file.type });
          if (!Array.isArray(profile.resumes)) profile.resumes = [];
          profile.resumes.push({ id, fileName: file.name, roleTag: "",
            isDefault: profile.resumes.length === 0, type: m ? m[1] : file.type, size: file.size });
          await persist();
          input.value = "";
          renderResumes();
          status(`Added “${file.name}”`);
        };
        reader.readAsDataURL(file);
      });
      const btn = h("button", { cls: "btn primary", text: "Add resume", on: { click: () => input.click() } });
      return h("span", { cls: "filebtn" }, btn, input);
    }

    function renderResumes() {
      const list = wrap.querySelector(".list.resumes");
      if (!list) return;
      list.innerHTML = "";
      const resumes = profile.resumes || [];
      if (!resumes.length) { list.appendChild(h("li", { cls: "empty", text: "No resumes yet. Click “Add resume”." })); return; }
      for (const r of resumes) {
        const li = h("li");
        li.appendChild(h("div", { cls: "rname", text: r.fileName }));
        const kb = Math.max(1, Math.round((r.size || 0) / 1024));
        li.appendChild(h("div", { cls: "rmeta", text: `${kb} KB · ${r.type || "?"}${r.isDefault ? " · default" : ""}` }));

        const tag = h("input", { attrs: { type: "text", placeholder: "role keywords (pentest sdet appsec …)" } });
        tag.value = r.roleTag || "";
        tag.addEventListener("change", async () => { r.roleTag = tag.value.trim(); await persist(); });

        const def = h("input", { attrs: { type: "checkbox" }, title: "Used when no keyword matches the job title" });
        def.checked = !!r.isDefault;
        def.addEventListener("change", async () => {
          for (const x of profile.resumes) x.isDefault = false;
          r.isDefault = def.checked;
          await persist();
          renderResumes();
        });

        li.appendChild(h("div", { cls: "row" }, tag,
          h("label", { cls: "chk" }, def, h("span", { text: " default" })),
          h("button", {
            cls: "btn ghost danger", text: "Remove",
            on: { click: async () => {
              await S.deleteResumeBytes(r.id);
              profile.resumes = profile.resumes.filter((x) => x.id !== r.id);
              await persist();
              renderResumes();
            } },
          })));
        list.appendChild(li);
      }
    }

    // ---- import / export ----
    async function exportProfile() {
      const out = JSON.parse(JSON.stringify(profile));
      for (const r of out.resumes || []) {
        const b = await S.getResumeBytes(r.id);
        if (b) r.dataB64 = b.dataB64;
      }
      const blob = new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = h("a", { attrs: { href: url, download: "job_autofill_profile.json" } });
      (document.body || document.documentElement).appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      status("Exported");
    }

    function importControl() {
      const input = h("input", { attrs: { type: "file", accept: "application/json,.json", hidden: "hidden" } });
      input.addEventListener("change", async () => {
        const file = input.files && input.files[0];
        if (!file) return;
        try {
          const incoming = S.mergeProfile(JSON.parse(await file.text()));
          for (const r of (incoming.resumes || []).filter((x) => x.dataB64)) {
            const id = r.id || S.genResumeId();
            r.id = id;
            await S.saveResumeBytes(id, { dataB64: r.dataB64, name: r.fileName, type: r.type });
            delete r.dataB64;
          }
          profile = incoming;
          await persist();
          build();
          status("Imported");
        } catch (_) {
          status("That file is not valid JSON");
        }
        input.value = "";
      });
      return h("span", null, h("button", { cls: "btn ghost", text: "Import JSON", on: { click: () => input.click() } }), input);
    }

    // ---- assembly ----
    function build() {
      wrap.innerHTML = "";
      const head = h("div", { cls: "s-head" },
        h("div", null,
          h("h1", { text: "Job Application Autofill" }),
          h("p", { cls: "sub", text: "One profile · many resumes · fills forms, never submits." })),
        h("span", { cls: "spacer" }),
        h("span", { cls: "io-status" }),
        importControl(),
        h("button", { cls: "btn ghost", text: "Export JSON", on: { click: exportProfile } }),
        opts.onClose ? h("button", { cls: "s-close", text: "×", title: "Close (Esc)", on: { click: opts.onClose } }) : null
      );
      wrap.appendChild(head);
      const body = h("div", { cls: "s-body" });
      for (const spec of SPEC) body.appendChild(section(spec));
      body.appendChild(h("footer", { text: "Stays in this browser only (chrome.storage.local). Everything saves as you type." }));
      wrap.appendChild(body);
      renderEducation();
      renderRules();
      renderResumes();
    }

    const onStorage = (changes, area) => {
      if (area === "local" && changes.profile && !saving) load();
    };

    async function load() {
      profile = await S.getProfile();
      build();
    }

    if (chrome.storage && chrome.storage.onChanged) chrome.storage.onChanged.addListener(onStorage);
    load();

    return {
      destroy() {
        if (chrome.storage && chrome.storage.onChanged) chrome.storage.onChanged.removeListener(onStorage);
        wrap.remove();
      },
    };
  }

  JA.Settings = { mount, SPEC, AUTH_REGIONS, CURRENCIES };
})();
