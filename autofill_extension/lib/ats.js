// lib/ats.js — host detection (mirrors repo/engine/ats_registry.py ATS_HOST_PATTERNS, same
// first-match-wins order) plus the few pieces of per-ATS knowledge that generic reasoning
// cannot derive.
//
// Adapters are deliberately THIN. Everything an adapter used to do by pattern-matching
// labels now happens generically in lib/matcher.js, so an adapter only supplies structural
// facts that are invisible from the page text — chiefly ATS field names that encode a
// field's identity (`urls[LinkedIn]`, `_systemfield_email`, `question_1234`).
//
// An adapter hint is authoritative: it scores above every other kind of evidence and
// suppresses all other fields for that control. Hints are therefore exact-match only —
// never a substring guess.
//
// Shared via globalThis.JA.
(function () {
  "use strict";
  const JA = (globalThis.JA = globalThis.JA || {});

  const HOST_PATTERNS = [
    // Greenhouse ships regional board subdomains (job-boards.eu.greenhouse.io); allow an
    // optional region segment.
    ["greenhouse", /(?:^|\.)(?:boards|job-boards)(?:\.[a-z]{2,})?\.greenhouse\.io$/],
    ["lever", /(?:^|\.)jobs\.lever\.co$/],
    ["ashby", /(?:^|\.)?(?:jobs|app)\.ashbyhq\.com$/],
    ["workable", /(?:^|\.)apply\.workable\.com$/],
    ["smartrecruiters", /(?:^|\.)?(?:careers|jobs)\.smartrecruiters\.com$/],
    ["personio", /\.jobs\.personio\.com$/],
    ["rippling", /(?:^|\.)ats\.rippling\.com$/],
    ["teamtailor", /\.careers\.teamtailor\.com$/],
    ["breezyhr", /\.breezy\.hr$/],
    ["onlyfy", /\.onlyfy\.jobs$/],
    ["mailto", /\.(?:mailto|mail-to)\.jobs$/],
    ["workday", /\.myworkdayjobs\.com$/],
    ["bamboohr", /(?:^|\.)bamboohr\.com$/],
    ["careerspage", /(?:^|\.)careers-page\.com$/],
    ["recruitee", /(?:^|\.)(?:recruitee|careers\.recruitee)\.com$/],
    ["comeet", /(?:^|\.)comeet\.(com|co)$/],
    ["jobvite", /(?:^|\.)jobvite\.com$/],
    ["jazzhr", /(?:^|\.)(?:resumator|jazz)\.(com|co)$/],
    ["pinpoint", /(?:^|\.)pinpointhq\.com$/],
    ["trinethire", /(?:^|\.)trinethire\.com$/],
    ["keka", /\.keka\.com$/],
    ["applytojob", /(?:^|\.)applytojob\.com$/],
    ["cats", /(?:^|\.)catsone\.com$/],
    ["hireology", /(?:^|\.)hireology\.com$/],
    ["niceboard", /(?:^|\.)niceboard\.(com|co)$/],
    ["freshteam", /(?:^|\.)freshteam\.com$/],
    ["attrax", /\.jobs$/],
  ];

  function detect(host) {
    const h = (host || "").toLowerCase();
    for (const [id, re] of HOST_PATTERNS) if (re.test(h)) return id;
    return null;
  }

  // ---- generic adapter ----------------------------------------------------

  const GENERIC = {
    id: "generic",
    jobTitle(doc) {
      const og = doc.querySelector('meta[property="og:title"]');
      if (og && og.content) return og.content;
      const h1 = doc.querySelector("h1");
      if (h1 && h1.textContent.trim()) return h1.textContent.trim();
      return doc.title || "";
    },
    // A file input that plausibly takes a resume: unrestricted, or accepting document
    // types. Avoids proposing the resume into an avatar/portfolio image uploader.
    resumeInput(doc) {
      const inputs = Array.from(doc.querySelectorAll('input[type="file"]'));
      const looksLikeResume = (i) => {
        const a = (i.accept || "").toLowerCase();
        if (/image|video|audio/.test(a)) return false;
        if (!a || a === "*" || a === "*/*") return true;
        return /pdf|\.doc|\.docx|\.rtf|\.txt|msword|officedocument/.test(a);
      };
      return inputs.find(looksLikeResume) || null;
    },
    hint() { return null; },
  };

  // Build an adapter whose hint() is a table of exact name/id matches.
  function withNameMap(base, map, extra) {
    return Object.assign({}, GENERIC, base, extra || {}, {
      hint(el) {
        const keys = [el.getAttribute("name") || "", el.id || ""];
        for (const k of keys) {
          if (!k) continue;
          if (map[k]) return map[k];
          const lower = k.toLowerCase();
          if (map[lower]) return map[lower];
        }
        return (extra && extra.extraHint) ? extra.extraHint(el) : null;
      },
    });
  }

  const ADAPTERS = {
    // Lever renders plain HTML controls with structured names. `urls[…]` is the only part
    // a generic name-token reader cannot decode.
    lever: withNameMap({ id: "lever" }, {
      "name": "fullName",
      "email": "email",
      "phone": "phone",
      "location": "location",
      "org": "currentCompany",
      "resume": "resume",
      "comments": "coverLetter",
      "urls[LinkedIn]": "linkedIn",
      "urls[GitHub]": "github",
      "urls[Portfolio]": "website",
      "urls[Other]": "website",
      "urls[Twitter]": null,
    }, {
      resumeInput(doc) {
        return doc.querySelector('input[type="file"][name="resume"]') || GENERIC.resumeInput(doc);
      },
    }),

    // Greenhouse's core fields have stable ids; education rows are suffixed --0, --1, …
    // Custom questions are `question_<id>` and carry no semantics in the name, so they are
    // matched purely on their visible label — which Greenhouse always provides.
    greenhouse: withNameMap({ id: "greenhouse" }, {
      "first_name": "firstName",
      "last_name": "lastName",
      "preferred_name": "preferredName",
      "email": "email",
      "phone": "phone",
      "resume": "resume",
      "cover_letter": "coverLetterFile",
      "cover_letter_text": "coverLetter",
      "candidate-location": "location",
    }, {
      extraHint(el) {
        const id = el.id || "";
        // Education rows: school--0 / degree--0 / discipline--0 (and --1, --2 …).
        const m = id.match(/^(school|degree|discipline|start_date|end_date)--\d+$/);
        if (!m) return null;
        return { school: "institution", degree: "degree", discipline: "fieldOfStudy",
                 start_date: "educationStartYear", end_date: "educationEndYear" }[m[1]] || null;
      },
    }),

    // Ashby's inputs often carry no id at all — its location autocomplete is a bare
    // <input role=combobox> whose <label for> points at an id that does not exist. The
    // field's real identity is the GraphQL path on the wrapping
    // `div.ashby-application-form-field-entry[data-field-path]`, so look there too.
    ashby: Object.assign({}, GENERIC, {
      id: "ashby",
      hint(el) {
        const entry = el.closest("[data-field-path]");
        const key = [el.getAttribute("name") || "", el.id || "",
                     entry ? entry.getAttribute("data-field-path") : ""].join(" ");
        if (/_systemfield_name\b/.test(key)) return "fullName";
        if (/_systemfield_email\b/.test(key)) return "email";
        if (/_systemfield_phone\b/.test(key)) return "phone";
        if (/_systemfield_location\b/.test(key)) return "location";
        if (/_systemfield_resume\b/.test(key)) return "resume";
        return null;
      },
    }),

    workable: withNameMap({ id: "workable" }, {
      "firstname": "firstName",
      "lastname": "lastName",
      "email": "email",
      "phone": "phone",
      "resume": "resume",
      "cover_letter": "coverLetter",
      "address": "location",
      "linkedin_url": "linkedIn",
      "github_url": "github",
      "portfolio_url": "website",
      "website_url": "website",
    }),

    // SmartRecruiters' public application is an anti-bot-gated SPA whose DOM could not be
    // captured offline (see research/ats_schemas/smartrecruiters.md §2). Its inputs mirror
    // the documented Customer Application API field names.
    smartrecruiters: withNameMap({ id: "smartrecruiters" }, {
      "firstName": "firstName",
      "lastName": "lastName",
      "email": "email",
      "phoneNumber": "phone",
      "location": "location",
      "resume": "resume",
      "messageToHiringManager": "coverLetter",
      "web[linkedIn]": "linkedIn",
      "web[website]": "website",
      "web[github]": "github",
    }),
  };

  // BambooHR's "Fabric" application form. Its address fields are named `<field>.value`,
  // and each native <select> is aria-hidden behind a styled <button> (the button is the
  // control a human uses, and the one lib/widgets.js drives).
  ADAPTERS.bamboohr = withNameMap({ id: "bamboohr" }, {
    "firstName": "firstName",
    "lastName": "lastName",
    "email": "email",
    "phone": "phone",
    "streetAddress.value": "address",
    "city.value": "location",
    "state.value": "state",
    "zip.value": "postalCode",
    "countryId.value": "country",
    "websiteUrl": "website",
    "linkedinUrl": "linkedIn",
    "twitterUrl": null,
  });

  function adapterFor(atsId) {
    return ADAPTERS[atsId] || GENERIC;
  }

  JA.Ats = { detect, HOST_PATTERNS, adapterFor, GENERIC, ADAPTERS };
})();
