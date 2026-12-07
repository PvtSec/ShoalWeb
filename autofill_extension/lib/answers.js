// lib/answers.js — semantics of an *answer*: turning "no" into the right option of
// whatever option set this particular form happens to offer, and refusing to guess when
// the option set is ambiguous.
//
// Three rules give this module its reliability:
//
//   1. Options are CLASSIFIED, not string-matched. "I do not wish to answer" is a decline,
//      not a no; "No, I need to work remotely." is a no; "I am not a protected veteran" is
//      a no. Classification runs decline → negative → affirmative, because every decline
//      phrasing also contains a negation.
//   2. All text comparison is WORD-BOUNDARY based. Substring matching is how autofillers
//      put Gender=Male into "Female" and Ethnicity=Asian into "Caucasian" — both are true
//      under `.includes()`.
//   3. A pick needs a clear winner. If two options match the wanted answer equally well,
//      nothing is filled and the question is handed back to the user. Leaving one field
//      for a human beats silently answering it wrong.
//
// Shared via globalThis.JA.
(function () {
  "use strict";
  const JA = (globalThis.JA = globalThis.JA || {});
  const U = JA.Util;

  // ---- option classification ---------------------------------------------

  // Order matters: every decline phrasing ("I do not wish to answer", "I prefer not to
  // say") also matches a negation pattern, so decline is tested first.
  const DECLINE = [
    /\bdecline\b/, /\bprefer not\b/, /\brather not\b/, /\bchoose not\b/, /\bopt out\b/,
    /\bdo not wish\b/, /\bdon t wish\b/, /\bdo not want to (?:answer|disclose|say)\b/,
    /\bdon t want to (?:answer|disclose|say)\b/, /\bnot disclose\b/, /\bnot to say\b/,
    /\bno answer\b/, /\bnot specified\b/, /\bwish not\b/, /\bself identify\b(?=.*\bdecline\b)/,
  ];
  const NEGATIVE = [
    /^no\b/, /^n$/, /^nope\b/, /^false$/, /^0$/, /^none$/, /^never$/,
    /\bi am not\b/, /\bi m not\b/, /\bi do not\b/, /\bi don t\b/, /\bi have not\b/,
    /\bi haven t\b/, /\bi will not\b/, /\bi won t\b/, /\bi did not\b/, /\bi cannot\b/,
    /\bi can t\b/, /\bnot a\b/, /\bnot authorized\b/, /\bnot require\b/, /\bno i\b/,
  ];
  const AFFIRMATIVE = [
    /^yes\b/, /^y$/, /^yep\b/, /^yeah\b/, /^true$/, /^1$/, /^affirmative\b/,
    /\byes i\b/, /\bi am\b/, /\bi do\b/, /\bi have\b/, /\bi will\b/, /\bi did\b/,
    /\bi require\b/, /\bi need\b/, /\bi identify\b/, /\bi consider\b/, /\bi confirm\b/,
    /\bi agree\b/, /\bi acknowledge\b/,
  ];

  // -> "yes" | "no" | "decline" | "other"
  function classifyOption(text) {
    const t = U.norm(text);
    if (!t) return "other";
    for (const re of DECLINE) if (re.test(t)) return "decline";
    for (const re of NEGATIVE) if (re.test(t)) return "no";
    for (const re of AFFIRMATIVE) if (re.test(t)) return "yes";
    return "other";
  }

  const EXACT_YES = new Set(["yes", "y", "true", "1", "yes i am", "yes i do", "yes i have"]);
  const EXACT_NO = new Set(["no", "n", "false", "0", "no i am not", "no i do not"]);

  function isPlaceholderOption(o) {
    const t = U.norm(o.text);
    if (!t) return true;
    if (o.placeholder) return true;
    return /^(select|choose|please select|please choose|pick one|none|--+|select an option|select one|select\.\.\.)$/.test(t);
  }

  // ---- boolean answers ----------------------------------------------------

  // want: "yes" | "no". Returns { ok, option, reason } — ok:false means "ask the user".
  function pickBoolean(options, want) {
    const opts = options.filter((o) => !isPlaceholderOption(o));
    if (!opts.length) return { ok: false, reason: "no options available" };
    const tagged = opts.map((o) => ({ o, cls: classifyOption(o.text) }));
    const hits = tagged.filter((t) => t.cls === want).map((t) => t.o);

    if (hits.length === 1) return { ok: true, option: hits[0], reason: `“${hits[0].text}”` };
    if (hits.length === 0) {
      const seen = tagged.map((t) => t.cls);
      return { ok: false, reason: `no “${want}” option (form offers: ${opts.slice(0, 4).map((o) => o.text).join(" / ")})`, classes: seen };
    }
    // Several options mean the same thing — take the plain one ("Yes") over a qualified
    // one ("Yes, with restrictions"); if none is plain, this is a real choice the user
    // has to make.
    const exact = want === "yes" ? EXACT_YES : EXACT_NO;
    const plain = hits.filter((o) => exact.has(U.norm(o.text)));
    if (plain.length === 1) return { ok: true, option: plain[0], reason: `“${plain[0].text}”` };
    return {
      ok: false,
      reason: `“${want}” is ambiguous here — ${hits.length} options mean ${want}: ${hits.map((o) => o.text).join(" / ")}`,
      candidates: hits,
    };
  }

  // ---- free choice answers -----------------------------------------------

  const MIN_CHOICE_SCORE = 0.55;
  const CHOICE_MARGIN = 0.12;

  function scoreOption(optionText, desired, synonyms) {
    const o = U.norm(optionText);
    const d = U.norm(desired);
    if (!o || !d) return 0;
    if (o === d) return 1;
    let best = 0;
    const targets = [d].concat(synonyms || []).map(U.norm).filter(Boolean);
    for (const t of targets) {
      if (o === t) { best = Math.max(best, 0.98); continue; }
      // Whole-word containment either way, scaled by how much of the longer string the
      // shorter one accounts for. "Asian" vs "South Asian (…)" scores well but not 1.0.
      if (U.hasAllWords(o, t)) {
        best = Math.max(best, 0.7 + 0.25 * (U.tokens(t).length / Math.max(1, U.tokens(o).length)));
      } else if (U.hasAllWords(t, o)) {
        best = Math.max(best, 0.65 + 0.25 * (U.tokens(o).length / Math.max(1, U.tokens(t).length)));
      }
      best = Math.max(best, 0.7 * U.tokenF1(o, t));
    }
    return Math.min(best, 0.99);
  }

  // desired: the profile's answer text. intent: "decline" short-circuits to a decline
  // option whatever its wording. Returns { ok, option, score, reason, candidates }.
  function pickChoice(options, desired, opts) {
    const o = opts || {};
    const pool = options.filter((x) => !isPlaceholderOption(x));
    if (!pool.length) return { ok: false, reason: "no options available" };

    const wantsDecline = o.intent === "decline" ||
      DECLINE.some((re) => re.test(U.norm(desired)));
    if (wantsDecline) {
      const dec = pool.filter((x) => classifyOption(x.text) === "decline");
      if (dec.length) return { ok: true, option: dec[0], score: 1, reason: `“${dec[0].text}”` };
      if (o.intent === "decline") return { ok: false, reason: "no decline-to-answer option on this form" };
    }

    const scored = pool
      .map((x) => ({ option: x, score: scoreOption(x.text, desired, o.synonyms) }))
      .sort((a, b) => b.score - a.score);

    const top = scored[0];
    const second = scored[1];
    if (!top || top.score < MIN_CHOICE_SCORE) {
      return { ok: false, reason: `no option matches “${desired}”`, candidates: pool };
    }
    if (second && top.score - second.score < CHOICE_MARGIN) {
      return {
        ok: false,
        reason: `“${desired}” matches ${top.option.text} and ${second.option.text} equally`,
        candidates: scored.filter((s) => top.score - s.score < CHOICE_MARGIN).map((s) => s.option),
      };
    }
    return { ok: true, option: top.option, score: top.score, reason: `“${top.option.text}”` };
  }

  // ---- numeric range answers ---------------------------------------------

  // Forms often turn a number into buckets: "0-2 years", "3-5", "5+", "More than 10",
  // "Less than 1". Given the candidate's number, find the single bucket containing it.
  function parseRange(text) {
    const t = U.norm(text);
    const nums = (t.match(/\d+(?:\.\d+)?/g) || []).map(Number);
    if (!nums.length) return null;
    if (/\bless than\b|\bunder\b|\bfewer than\b|\bbelow\b/.test(t)) return { lo: -Infinity, hi: nums[0] - 0.0001 };
    if (/\bmore than\b|\bover\b|\babove\b|\bat least\b|\bgreater\b|\+\s*$|\d\s*\+/.test(t) && nums.length === 1) {
      return { lo: /\bat least\b/.test(t) ? nums[0] : nums[0] + 0.0001, hi: Infinity };
    }
    if (nums.length >= 2) return { lo: Math.min(nums[0], nums[1]), hi: Math.max(nums[0], nums[1]) };
    return { lo: nums[0], hi: nums[0] };
  }

  function pickNumericRange(options, value) {
    const n = parseFloat(String(value).replace(/[^\d.]/g, ""));
    if (!isFinite(n)) return { ok: false, reason: `“${value}” is not a number` };
    const pool = options.filter((o) => !isPlaceholderOption(o));
    const hits = [];
    for (const o of pool) {
      const r = parseRange(o.text);
      if (r && n >= r.lo && n <= r.hi) hits.push(o);
    }
    if (hits.length === 1) return { ok: true, option: hits[0], reason: `${n} falls in “${hits[0].text}”` };
    if (hits.length > 1) return { ok: false, reason: `${n} fits ${hits.length} of the ranges offered`, candidates: hits };
    return { ok: false, reason: `no range on this form contains ${n}` };
  }

  // ---- countries ----------------------------------------------------------

  // Canonical key -> alias phrases (post-normalization). Two-letter aliases are only
  // included where they are unambiguous in a form-label context; "us" is handled with an
  // extra guard below because "work with us" / "about us" are far more common than USA.
  const COUNTRIES = {
    us: ["united states of america", "united states", "usa", "u s a", "u s", "america"],
    uk: ["united kingdom", "great britain", "britain", "uk", "u k", "england", "scotland", "wales"],
    ca: ["canada"], mx: ["mexico"], br: ["brazil"], ar: ["argentina"], cl: ["chile"], co: ["colombia"],
    in: ["india"], pk: ["pakistan"], bd: ["bangladesh"], lk: ["sri lanka"],
    de: ["germany", "deutschland"], fr: ["france"], nl: ["netherlands", "holland"],
    ie: ["republic of ireland", "ireland"], es: ["spain"], it: ["italy"], pt: ["portugal"],
    pl: ["poland"], se: ["sweden"], dk: ["denmark"], fi: ["finland"], no: ["norway"],
    ch: ["switzerland"], at: ["austria"], be: ["belgium"], cz: ["czech republic", "czechia"],
    ro: ["romania"], gr: ["greece"], hu: ["hungary"], sk: ["slovakia"], si: ["slovenia"],
    hr: ["croatia"], bg: ["bulgaria"], lt: ["lithuania"], lv: ["latvia"], ee: ["estonia"],
    lu: ["luxembourg"], mt: ["malta"], cy: ["cyprus"],
    au: ["australia"], nz: ["new zealand"], sg: ["singapore"], jp: ["japan"],
    kr: ["south korea", "republic of korea", "korea"], cn: ["mainland china", "china"],
    hk: ["hong kong"], tw: ["taiwan"], ph: ["philippines"], id: ["indonesia"],
    my: ["malaysia"], th: ["thailand"], vn: ["vietnam"],
    ae: ["united arab emirates", "uae", "dubai", "abu dhabi"], sa: ["saudi arabia"],
    qa: ["qatar"], il: ["israel"], tr: ["turkey", "turkiye"], eg: ["egypt"],
    za: ["south africa"], ng: ["nigeria"], ke: ["kenya"],
    eu: ["european union", "european economic area", "schengen area", "schengen", "eea", "eu", "europe"],
  };

  const EU_MEMBERS = new Set([
    "de", "fr", "nl", "ie", "es", "it", "pt", "pl", "se", "dk", "fi", "at", "be", "cz",
    "ro", "gr", "hu", "sk", "si", "hr", "bg", "lt", "lv", "ee", "lu", "mt", "cy",
  ]);

  const COUNTRY_LABEL = {};
  for (const [key, aliases] of Object.entries(COUNTRIES)) COUNTRY_LABEL[key] = aliases[0];

  // "us" only counts as the USA when it reads as a place ("in the US", "in US"), never as
  // the pronoun ("work with us", "join us", "for us").
  function usMentioned(n) {
    if (/\bunited states\b|\busa\b|\bu s a\b|\bamerica\b/.test(n)) return true;
    if (/\bin (?:the )?us\b|\bthe us\b(?! for)|\bus based\b|\bus citizen\b|\bus work\b/.test(n)) return true;
    return false;
  }

  // Canonical country keys named in a piece of text, longest alias first so "united
  // states" wins over a bare "states" and "northern ireland" does not become Ireland.
  function countriesIn(text) {
    const n = U.norm(text);
    if (!n) return [];
    const found = new Set();
    for (const [key, aliases] of Object.entries(COUNTRIES)) {
      for (const alias of aliases) {
        if (key === "us" && alias.length <= 3) continue; // handled by usMentioned()
        if (alias === "ireland" && /\bnorthern ireland\b/.test(n)) continue;
        if (U.hasWord(n, alias)) { found.add(key); break; }
      }
    }
    if (usMentioned(n)) found.add("us");
    return Array.from(found);
  }

  // Is the candidate authorized in `country`, given their authorized-region list?
  function authorizedIn(country, authorizedKeys) {
    const set = new Set(authorizedKeys || []);
    if (set.has(country)) return true;
    if (set.has("eu") && EU_MEMBERS.has(country)) return true;
    if (country === "eu") {
      for (const k of set) if (EU_MEMBERS.has(k)) return true;
    }
    return false;
  }

  // Work-eligibility answer for a question, country-aware.
  //   kind: "authorized" | "sponsorship"
  // Returns { answer:"yes"|"no", reason, assumed:bool } or null when the profile has
  // nothing to say. `assumed` means the question named no country and we fell back to the
  // profile default — the panel surfaces that so the user can eyeball it.
  function resolveWorkEligibility(kind, questionText, profile) {
    const authorized = (profile && profile.authorizedCountries) || [];
    const countries = countriesIn(questionText);
    if (countries.length && authorized.length) {
      const ok = countries.some((c) => authorizedIn(c, authorized));
      const names = countries.map((c) => COUNTRY_LABEL[c] || c).join(" / ");
      if (kind === "authorized") {
        return {
          answer: ok ? "yes" : "no",
          reason: ok ? `${names} is in your work-authorized list` : `${names} is not in your work-authorized list`,
          assumed: false,
        };
      }
      return {
        answer: ok ? "no" : "yes",
        reason: ok ? `authorized in ${names}, so no sponsorship needed` : `not authorized in ${names}, so sponsorship needed`,
        assumed: false,
      };
    }
    const fallback = kind === "authorized" ? profile && profile.authorizedToWork : profile && profile.requireSponsorship;
    if (!fallback) return null;
    return {
      answer: U.norm(fallback) === "yes" ? "yes" : "no",
      reason: countries.length ? "no work-authorized regions configured — using your default" : "question names no country — using your default",
      assumed: true,
    };
  }

  // ---- user-taught answer book -------------------------------------------

  // Rules the user wrote themselves, so they are exact by construction. First match wins;
  // more specific (longer) patterns are tried first.
  function matchAnswerBook(questionText, rules) {
    if (!Array.isArray(rules) || !rules.length) return null;
    const n = U.norm(questionText);
    if (!n) return null;
    const ordered = rules.slice().sort((a, b) => (b.pattern || "").length - (a.pattern || "").length);
    for (const rule of ordered) {
      if (!rule || !rule.pattern || rule.answer == null || rule.answer === "") continue;
      const mode = rule.match || "contains";
      let hit = false;
      if (mode === "exact") hit = n === U.norm(rule.pattern);
      else if (mode === "regex") {
        try { hit = new RegExp(rule.pattern, "i").test(questionText); } catch (_) { hit = false; }
      } else hit = U.hasAllWords(n, rule.pattern);
      if (hit) return rule;
    }
    return null;
  }

  JA.Answers = {
    classifyOption, isPlaceholderOption, pickBoolean, pickChoice, scoreOption,
    parseRange, pickNumericRange,
    countriesIn, authorizedIn, resolveWorkEligibility, matchAnswerBook,
    COUNTRIES, COUNTRY_LABEL, EU_MEMBERS,
  };
})();
