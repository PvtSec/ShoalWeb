// lib/storage.js — single-profile storage in chrome.storage.local.
//
// One profile (your details are the same everywhere) covering the question types seen
// across ATS platforms, plus:
//
//   authorizedCountries — the regions you may legally work in. Work-eligibility questions
//     name a country ("authorized to work in the United States?"), and answering those
//     from a single global yes/no is the most damaging mistake an autofiller can make.
//     lib/answers.js resolves each question against this list instead.
//   answerBook — question→answer rules you teach it once. This is what makes an unseen
//     ATS reliable: anything the matcher will not guess at can be answered by a rule you
//     wrote, and it applies everywhere from then on.
//
// Resume file bytes live separately as base64 under `resumeBytes:<id>` (unlimitedStorage
// removes the quota).
//
// Shared via globalThis.JA.
(function () {
  "use strict";
  const JA = (globalThis.JA = globalThis.JA || {});

  const KEY = "profile";

  const resumeKey = (id) => "resumeBytes:" + id;
  function genId(prefix) {
    return (prefix || "r") + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  }

  const get = (key) => new Promise((res) => chrome.storage.local.get(key, res));
  const set = (obj) => new Promise((res) => chrome.storage.local.set(obj, res));
  const remove = (keys) => new Promise((res) => chrome.storage.local.remove(keys, res));

  function defaultProfile() {
    return {
      // identity
      firstName: "",
      lastName: "",
      preferredName: "",
      pronouns: "",
      email: "",
      phone: { country: "India", countryCode: "+91", number: "" },
      location: "",
      address: "",
      state: "",
      postalCode: "",
      country: "India",
      linkedIn: "",
      github: "",
      website: "",
      coverLetter: "",

      // work eligibility — countries you can legally work in without sponsorship.
      // Canonical keys from lib/answers.js COUNTRIES (e.g. "in", "eu", "us", "uk").
      authorizedCountries: ["in"],
      // Fallbacks for questions that name no country at all.
      authorizedToWork: "yes",
      requireSponsorship: "no",

      // other yes/no answers
      previouslyWorked: "no",
      previouslyInterviewed: "no",
      willingToRelocate: "",
      over18: "yes",
      willingBackgroundCheck: "yes",
      hispanicLatino: "",

      // referral
      referral: "no",
      referralSource: "",
      referralName: "",

      // compensation
      currentSalary: { value: "", currency: "INR" },
      expectedSalary: { value: "", currency: "INR" },

      // education — one entry per row a form asks for, in order
      education: [], // { institution, degree, fieldOfStudy, startYear, endYear, gpa }

      // experience
      currentTitle: "",
      currentCompany: "",
      yearsOfExperience: "",

      // availability
      noticePeriod: "",
      earliestStartDate: "",

      // EEO (voluntary) — default to declining
      gender: "Decline to self identify",
      ethnicity: "Decline to self identify",
      veteranStatus: "Decline to self identify",
      disability: "Decline to self identify",

      // question -> answer rules you teach it
      answerBook: [], // { id, pattern, match: "contains"|"exact"|"regex", answer, note }

      // resumes
      resumes: [], // { id, fileName, roleTag, isDefault, type, size }
    };
  }

  // Merge stored over defaults so profiles saved by an older version keep working and
  // newly-added keys always exist.
  function mergeProfile(stored) {
    const def = defaultProfile();
    if (!stored || typeof stored !== "object") return def;
    const out = Object.assign({}, def, stored);
    out.phone = Object.assign({}, def.phone, stored.phone || {});
    out.currentSalary = Object.assign({}, def.currentSalary, stored.currentSalary || {});
    out.expectedSalary = Object.assign({}, def.expectedSalary, stored.expectedSalary || {});
    // `_comment*` keys exist to document profile.template.json; drop them on import so they
    // are not stored and re-exported.
    for (const k of Object.keys(out)) if (k.charAt(0) === "_") delete out[k];
    if (!Array.isArray(out.education)) out.education = [];
    if (!Array.isArray(out.resumes)) out.resumes = [];
    if (!Array.isArray(out.answerBook)) out.answerBook = [];
    for (const rule of out.answerBook) if (rule && !rule.id) rule.id = genId("a");
    if (!Array.isArray(out.authorizedCountries)) {
      out.authorizedCountries = typeof out.authorizedCountries === "string" && out.authorizedCountries
        ? out.authorizedCountries.split(/[,\s]+/).filter(Boolean)
        : def.authorizedCountries;
    }
    // Older profiles stored phone as a bare string.
    if (typeof stored.phone === "string" && stored.phone) {
      const m = stored.phone.match(/^\s*(\+\d{1,4})?\s*(.*)$/);
      out.phone = { country: def.phone.country, countryCode: (m && m[1]) || def.phone.countryCode, number: (m && m[2]) || "" };
    }
    return out;
  }

  async function getProfile() {
    const r = await get(KEY);
    return mergeProfile(r[KEY]);
  }
  async function saveProfile(p) {
    await set({ [KEY]: p });
  }

  // ---- answer book --------------------------------------------------------

  async function rememberAnswer(pattern, answer, opts) {
    const p = await getProfile();
    if (!Array.isArray(p.answerBook)) p.answerBook = [];
    const norm = (s) => String(s || "").trim();
    const existing = p.answerBook.find((r) => norm(r.pattern) === norm(pattern));
    if (existing) {
      existing.answer = answer;
      if (opts && opts.match) existing.match = opts.match;
    } else {
      p.answerBook.push({
        id: genId("a"),
        pattern: norm(pattern),
        match: (opts && opts.match) || "contains",
        answer,
        note: (opts && opts.note) || "",
      });
    }
    await saveProfile(p);
    return p;
  }

  // ---- resume bytes -------------------------------------------------------

  async function getResumeBytes(id) {
    const r = await get(resumeKey(id));
    return r[resumeKey(id)] || null;
  }
  async function saveResumeBytes(id, data) {
    await set({ [resumeKey(id)]: data });
  }
  async function deleteResumeBytes(id) {
    await remove([resumeKey(id)]);
  }

  function bytesToFile(stored) {
    if (!stored || !stored.dataB64) return null;
    const bin = atob(stored.dataB64);
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return new File([buf], stored.name || "resume.pdf", { type: stored.type || "application/pdf" });
  }

  JA.Storage = {
    genResumeId: () => genId("r"),
    genId,
    defaultProfile,
    mergeProfile,
    getProfile,
    saveProfile,
    rememberAnswer,
    getResumeBytes,
    saveResumeBytes,
    deleteResumeBytes,
    bytesToFile,
  };
})();
