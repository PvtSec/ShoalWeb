// lib/profile.js — turns a matched field into the exact answer to put in it.
//
// This is where a field's *meaning* meets the profile: phone splits into dial code and
// national number depending on what the form offers, education fields read the right row,
// work-eligibility answers are computed against the country the question actually names,
// and EEO answers carry synonyms so "Male" can find "Man" without ever being able to find
// "Female".
//
// Shared via globalThis.JA.
(function () {
  "use strict";
  const JA = (globalThis.JA = globalThis.JA || {});
  const U = JA.Util;

  // ---- resume selection ---------------------------------------------------

  const STOP = new Set([
    "a", "an", "the", "and", "or", "at", "in", "on", "for", "to", "of", "with",
    "role", "job", "position", "team", "apply", "application", "hiring", "we", "are",
    "is", "you", "your", "our", "remote", "full", "part", "time", "hybrid", "onsite",
  ]);
  function keywords(s) {
    return U.tokens(s).filter((t) => t.length > 1 && !STOP.has(t));
  }

  function selectResume(profile, jobTitle) {
    const resumes = (profile && profile.resumes) || [];
    if (!resumes.length) return null;
    const jt = new Set(keywords(jobTitle));
    let best = null, bestScore = 0;
    for (const r of resumes) {
      let score = 0;
      for (const t of keywords(r.roleTag)) if (jt.has(t)) score++;
      if (score > bestScore) { bestScore = score; best = r; }
    }
    if (best) return { resume: best, reason: `matches ${bestScore} keyword${bestScore === 1 ? "" : "s"} in the job title` };
    const def = resumes.find((r) => r.isDefault);
    if (def) return { resume: def, reason: "your default resume" };
    return { resume: resumes[0], reason: "your only resume" };
  }

  // ---- phone --------------------------------------------------------------

  const phoneOf = (p) => (p && p.phone) || {};
  function phoneNational(p) { return (phoneOf(p).number || "").trim(); }
  function phoneDialCode(p) { return (phoneOf(p).countryCode || "").trim(); }
  function phoneCountry(p) { return (phoneOf(p).country || "").trim(); }
  function phoneE164(p) {
    const n = phoneNational(p).replace(/[^\d]/g, "");
    if (!n) return "";
    const cc = phoneDialCode(p).replace(/[^\d]/g, "");
    return cc ? "+" + cc + n : n;
  }
  function phoneCombined(p) {
    const n = phoneNational(p);
    if (!n) return "";
    const cc = phoneDialCode(p);
    return cc ? cc + " " + n : n;
  }

  // ---- EEO synonyms -------------------------------------------------------

  // Alternative wordings a form might use for the same answer. Deliberately narrow: a
  // synonym that could also describe a DIFFERENT option would reintroduce cross-fill.
  const SYNONYMS = {
    gender: {
      "male": ["man"],
      "female": ["woman"],
      "non binary": ["nonbinary", "non binary genderqueer", "genderqueer"],
    },
    veteranStatus: {
      "i am not a veteran": ["not a protected veteran", "i am not a protected veteran", "no i am not a veteran"],
      "i am a veteran": ["i identify as one or more of the classifications of a protected veteran", "protected veteran"],
    },
    disability: {
      "no i do not have a disability": ["no i do not have a disability and have not had one in the past", "no disability"],
      "yes i have a disability": ["yes i have a disability or have had one in the past"],
    },
  };
  function synonymsFor(fieldId, value) {
    const bucket = SYNONYMS[fieldId];
    if (!bucket) return [];
    return bucket[U.norm(value)] || [];
  }

  const DECLINE_RE = /decline|prefer not|do not wish|don t wish|not disclose|rather not/i;

  // ---- field -> value -----------------------------------------------------

  const EDU_KEY = {
    institution: "institution",
    degree: "degree",
    fieldOfStudy: "fieldOfStudy",
    educationStartYear: "startYear",
    educationEndYear: "endYear",
    gpa: "gpa",
  };

  const SIMPLE = {
    firstName: (p) => p.firstName,
    lastName: (p) => p.lastName,
    fullName: (p) => [p.firstName, p.lastName].filter(Boolean).join(" ") || p.fullName,
    preferredName: (p) => p.preferredName || p.firstName,
    pronouns: (p) => p.pronouns,
    email: (p) => p.email,
    confirmEmail: (p) => p.email,
    location: (p) => p.location,
    country: (p) => p.country,
    address: (p) => p.address,
    state: (p) => p.state,
    postalCode: (p) => p.postalCode,
    linkedIn: (p) => p.linkedIn,
    github: (p) => p.github,
    website: (p) => p.website,
    coverLetter: (p) => p.coverLetter,
    referralSource: (p) => p.referralSource,
    referralName: (p) => p.referralName,
    currentTitle: (p) => p.currentTitle,
    currentCompany: (p) => p.currentCompany,
    yearsOfExperience: (p) => p.yearsOfExperience,
    noticePeriod: (p) => p.noticePeriod,
    earliestStartDate: (p) => p.earliestStartDate,
    currentSalary: (p) => (p.currentSalary && p.currentSalary.value) || "",
    expectedSalary: (p) => (p.expectedSalary && p.expectedSalary.value) || "",
    currency: (p) => (p.expectedSalary && p.expectedSalary.currency) || (p.currentSalary && p.currentSalary.currency) || "",
    gender: (p) => p.gender,
    ethnicity: (p) => p.ethnicity,
    veteranStatus: (p) => p.veteranStatus,
    disability: (p) => p.disability,
  };

  // Yes/no fields answered straight from a stored yes/no preference.
  const BOOLEANS = {
    previouslyWorked: "previouslyWorked",
    previouslyInterviewed: "previouslyInterviewed",
    referral: "referral",
    willingToRelocate: "willingToRelocate",
    over18: "over18",
    willingBackgroundCheck: "willingBackgroundCheck",
    hispanicLatino: "hispanicLatino",
  };

  // Resolve the answer for one proposal.
  //   ctx = { hasCountryCodeUnit, jobTitle }
  // Returns { ok, kind, value, intent, synonyms, note, assumed } — ok:false means the
  // profile has nothing to say and the row is shown greyed out rather than filled.
  function resolve(profile, proposal, ctx) {
    const id = proposal.field.id;
    const c = ctx || {};

    if (id === "resume" || id === "coverLetterFile") {
      const pick = id === "resume" ? c.resumeChoice : null;
      if (id === "resume") {
        if (!pick || !pick.resume) return { ok: false, kind: "file", value: "", note: "no resume saved in your profile" };
        return { ok: true, kind: "file", value: pick.resume.fileName, note: pick.reason, resume: pick.resume };
      }
      return { ok: false, kind: "file", value: "", note: "cover-letter files are not auto-attached" };
    }

    if (id === "phone") {
      let v;
      let note;
      if (proposal.info.phoneE164) {
        v = phoneE164(profile);
        note = "full international number — the phone widget derives the country itself";
      } else if (c.hasCountryCodeUnit) {
        v = phoneNational(profile);
        note = "national number; the country code goes in its own field";
      } else {
        v = phoneCombined(profile);
        note = "dial code + number, since the form has one phone field";
      }
      return v ? { ok: true, kind: "text", value: v, note }
               : { ok: false, kind: "text", value: "", note: "no phone number in your profile" };
    }

    if (id === "phoneCountryCode") {
      const code = phoneDialCode(profile);
      const country = phoneCountry(profile);
      if (!code && !country) return { ok: false, kind: "choice", value: "", note: "no phone country in your profile" };
      return {
        ok: true, kind: "choice", value: country || code,
        queries: [country, code, code.replace(/^\+/, "")].filter(Boolean),
        synonyms: [code, country].filter(Boolean),
        note: `${country || ""} ${code || ""}`.trim(),
      };
    }

    if (id === "authorizedToWork" || id === "requireSponsorship") {
      const kind = id === "authorizedToWork" ? "authorized" : "sponsorship";
      const question = proposal.info.label + " " + (proposal.info.context || "");
      const r = JA.Answers.resolveWorkEligibility(kind, question, profile);
      if (!r) return { ok: false, kind: "boolean", value: "", note: "not set in your profile" };
      return { ok: true, kind: "boolean", value: r.answer, note: r.reason, assumed: r.assumed };
    }

    if (BOOLEANS[id]) {
      const v = U.norm(profile[BOOLEANS[id]] || "");
      if (v !== "yes" && v !== "no") return { ok: false, kind: "boolean", value: "", note: "not set in your profile" };
      return { ok: true, kind: "boolean", value: v, note: "your saved answer" };
    }

    if (EDU_KEY[id]) {
      const rows = (profile && profile.education) || [];
      const row = rows[proposal.rowIndex || 0];
      const v = row ? row[EDU_KEY[id]] : "";
      if (!v) return { ok: false, kind: "choice", value: "", note: `no education entry #${(proposal.rowIndex || 0) + 1}` };
      return { ok: true, kind: proposal.field.accepts.includes("choice") ? "choice" : "text", value: String(v), note: `education entry #${(proposal.rowIndex || 0) + 1}` };
    }

    const fn = SIMPLE[id];
    const raw = fn ? fn(profile) : "";
    const value = raw == null ? "" : String(raw).trim();
    if (!value) return { ok: false, kind: "text", value: "", note: "not set in your profile" };

    const isChoice = proposal.field.answerType === "choice" ||
      (proposal.field.accepts.includes("choice") && !proposal.field.accepts.includes("text"));
    return {
      ok: true,
      kind: proposal.field.answerType === "longtext" ? "longtext" : (isChoice ? "choice" : "text"),
      value,
      intent: DECLINE_RE.test(value) ? "decline" : null,
      synonyms: synonymsFor(id, value),
      note: "from your profile",
    };
  }

  // Does the profile have anything at all for this field? Used to grey out rows.
  function hasValue(profile, proposal, ctx) {
    const r = resolve(profile, proposal, ctx);
    return !!(r && r.ok);
  }

  // ---- taught answers (answerBook) ----------------------------------------
  // A question the profile can't answer on its own is rescued by a rule the user taught once
  // ("how did you hear about us -> Company website"). This matters in TWO cases the harness
  // surfaced: (1) a field the matcher left fully unmatched, and (2) a field the matcher
  // PROPOSED to a schema field that has no profile value (e.g. "How did you hear?" proposed
  // as referralSource). Centralizing it here means content.js and any test harness share one
  // implementation instead of drifting.
  function taughtAnswer(info, text) {
    const v = String(text == null ? "" : text).trim();
    if (!v) return null;
    const canChoose = info.caps && info.caps.includes("choice");
    const n = U.norm(v);
    if (canChoose && (n === "yes" || n === "no"))
      return { ok: true, kind: "boolean", value: n, note: "your saved answer" };
    return { ok: true, kind: canChoose ? "choice" : "text", value: v, note: "your saved answer" };
  }

  // Resolve a detected field against the user's answerBook. Returns a taught answer or null.
  function fromAnswerBook(info, answerBook) {
    if (!info || !Array.isArray(answerBook) || !answerBook.length) return null;
    const question = info.label || info.context;
    if (!question) return null;
    const rule = JA.Answers.matchAnswerBook(question, answerBook);
    if (!rule) return null;
    return taughtAnswer(info, rule.answer);
  }

  JA.Profile = {
    selectResume, resolve, hasValue, synonymsFor, fromAnswerBook,
    phoneNational, phoneDialCode, phoneCountry, phoneE164, phoneCombined, keywords,
  };
})();
