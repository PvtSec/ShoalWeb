// lib/schema.js — the field catalogue: what a profile field IS, and what evidence proves
// a given control is that field.
//
// Each entry carries evidence of three independent strengths, so a field can be recognised
// even when one of them is missing:
//
//   autocomplete — the HTML spec's own field identity (`given-name`, `family-name`,
//                  `email`, `tel`). Greenhouse ships these and the old matcher ignored
//                  them entirely. When present this is near-proof.
//   nameTokens   — the ATS's API field name leaking into name/id (`first_name`, `resume`,
//                  `cover_letter`). Strong, and survives forms with no visible labels.
//   patterns     — the visible question text. Weakest but universal.
//
// `strict` controls how much unexplained text a label may contain before the match is
// discounted or vetoed. "Years of experience" is yearsOfExperience; "How many years of
// experience do you have with Kubernetes?" is a custom question that must NOT receive the
// candidate's total years — the leftover token `kubernetes` is what tells them apart.
//
// Shared via globalThis.JA.
(function () {
  "use strict";
  const JA = (globalThis.JA = globalThis.JA || {});

  // Question scaffolding — words that carry no field identity, so they never count as
  // "unexplained" text when judging how specific a label match is.
  const FILLER = new Set((
    "how many much what when where which who why whether do does did done you your yours " +
    "are is was were be been being have has had will would can could should shall may might " +
    "the a an of in on at to for from with within and or if it its this that these those " +
    "there here please kindly enter provide input tell share list give type select choose " +
    "pick specify indicate confirm us we our ours me my mine i s t any all some other " +
    "field info information details detail answer question questions optional required " +
    "candidate applicant application applying apply role position job posting opening " +
    "team company organisation organization employer here below above following please " +
    "note number no yes name names value text box form section part step page also " +
    "currently now future ever before after during about into out over under again " +
    "than then as by but not so such very more most least few last next per each"
  ).split(/\s+/));

  // strictness -> penalty applied per unexplained content token, and the count at which
  // the match is vetoed outright.
  const STRICTNESS = {
    high: { per: 0.28, veto: 2 },
    medium: { per: 0.13, veto: 4 },
    low: { per: 0.035, veto: 12 },
  };

  // Forbid sets reused across the identity fields.
  const NOT_A_PERSON = [
    /\bcompany\b/, /\bemployer\b/, /\bschool\b/, /\buniversity\b/, /\bcollege\b/,
    /\bmanager\b/, /\brecruiter\b/, /\bemergency\b/, /\bparent\b/, /\bguardian\b/,
    /\bspouse\b/, /\breference\b/, /\bcontact person\b/, /\bfile\b/, /\bproduct\b/,
  ];

  function F(id, def) {
    return Object.assign({
      id,
      accepts: ["text"],
      answerType: "text",
      autocomplete: [],
      nameTokens: [],
      patterns: [],
      forbid: [],
      allow: [],
      strict: "medium",
      // Unexplained-token count at which a match is vetoed. Defaults to the `strict`
      // tier's threshold; set per field where one leftover word changes the question.
      vetoAt: null,
      repeatable: false,
      group: "other",
    }, def);
  }

  // p(regex, weight) — weight is how conclusive this phrasing is on its own.
  const p = (re, w) => [re, w == null ? 1 : w];

  const FIELDS = [
    // ---------------- identity ----------------
    F("firstName", {
      label: "First name", group: "identity",
      autocomplete: ["given-name"],
      nameTokens: ["firstname", "fname", "givenname", "forename", "first"],
      patterns: [p(/\bfirst name\b/), p(/\bgiven name\b/), p(/\bforename\b/, 0.95), p(/^first$/, 0.8)],
      forbid: [/\blast\b/, /\bfull\b/, /\bmiddle\b/, /\bpreferred\b/, /\bmaiden\b/, /\bnick\b/, ...NOT_A_PERSON],
    }),
    F("lastName", {
      label: "Last name", group: "identity",
      autocomplete: ["family-name"],
      nameTokens: ["lastname", "lname", "surname", "familyname", "last"],
      patterns: [p(/\blast name\b/), p(/\bsurname\b/), p(/\bfamily name\b/), p(/^last$/, 0.8)],
      forbid: [/\bfirst\b/, /\bfull\b/, /\bmiddle\b/, /\bpreferred\b/, /\bmaiden\b/, ...NOT_A_PERSON],
    }),
    F("fullName", {
      label: "Full name", group: "identity",
      autocomplete: ["name"],
      nameTokens: ["fullname", "candidatename", "applicantname", "name"],
      patterns: [
        p(/\bfull name\b/), p(/\blegal name\b/, 0.95), p(/\byour name\b/, 0.9),
        p(/\bcandidate name\b/, 0.9), p(/\bapplicant name\b/, 0.9), p(/^name$/, 0.85),
      ],
      forbid: [
        /\bfirst\b/, /\blast\b/, /\bmiddle\b/, /\bpreferred\b/, /\buser\b/, /\bmaiden\b/,
        /\bemail\b/, /\bphone\b/, /\baddress\b/, /\btitle\b/, /\bresume\b/, /\bcv\b/,
        /\bdegree\b/, /\breferr/, ...NOT_A_PERSON,
      ],
    }),
    F("preferredName", {
      label: "Preferred name", group: "identity",
      nameTokens: ["preferredname", "preferredfirstname", "nickname", "goesby"],
      patterns: [p(/\bpreferred (?:first )?name\b/), p(/\bnick ?name\b/), p(/\bgoes by\b/, 0.9), p(/\bname you go by\b/, 0.9)],
      forbid: [/\blast\b/, /\bsurname\b/, ...NOT_A_PERSON],
    }),
    F("pronouns", {
      label: "Pronouns", group: "identity",
      accepts: ["text", "choice"], answerType: "choice",
      nameTokens: ["pronouns", "pronoun"],
      patterns: [p(/\bpronouns?\b/)],
      forbid: [/\bgender\b/],
    }),
    F("email", {
      label: "Email", group: "identity",
      autocomplete: ["email"],
      nameTokens: ["email", "emailaddress", "e_mail", "mail"],
      patterns: [p(/\be ?mail\b/)],
      forbid: [/\bconfirm\b/, /\bre ?enter\b/, /\bre ?type\b/, /\bverify\b/, /\bsecondary\b/, /\balternate\b/, ...NOT_A_PERSON],
    }),
    F("confirmEmail", {
      label: "Confirm email", group: "identity",
      nameTokens: ["confirmemail", "emailconfirm", "emailconfirmation", "email2"],
      patterns: [p(/\b(?:confirm|re ?enter|re ?type|verify|repeat) e ?mail\b/), p(/\be ?mail (?:confirmation|again)\b/)],
      forbid: NOT_A_PERSON,
    }),
    F("phone", {
      label: "Phone", group: "identity",
      answerType: "phone",
      autocomplete: ["tel", "tel-national"],
      nameTokens: ["phone", "phonenumber", "mobile", "mobilenumber", "telephone", "contactnumber", "cellphone", "cell"],
      patterns: [
        p(/\bphone(?: number)?\b/), p(/\bmobile(?: number)?\b/), p(/\btelephone\b/),
        p(/\bcell ?phone\b/), p(/\bcontact number\b/), p(/\bwhats ?app\b/, 0.7),
      ],
      forbid: [/\bcountry code\b/, /\bdial/, /\bextension\b/, /\bext\b/, /\bemergency\b/, /\bfax\b/, ...NOT_A_PERSON],
    }),
    F("phoneCountryCode", {
      label: "Phone country code", group: "identity",
      accepts: ["text", "choice"], answerType: "choice",
      autocomplete: ["tel-country-code"],
      nameTokens: ["countrycode", "dialcode", "phonecode", "isdcode"],
      patterns: [
        p(/\bcountry code\b/), p(/\bdial(?:ing)? code\b/), p(/\bphone code\b/),
        p(/\bisd code\b/), p(/\bstd code\b/), p(/\bcalling code\b/),
      ],
      forbid: [/\bpostal\b/, /\bzip\b/, /\bpost code\b/],
    }),
    F("location", {
      label: "Location (city)", group: "identity",
      accepts: ["text", "choice"],
      autocomplete: ["address-level2"],
      nameTokens: ["location", "city", "currentlocation", "candidatelocation", "locality"],
      patterns: [
        p(/\b(?:current |your )?location\b/), p(/\bcity\b/), p(/\blocality\b/),
        p(/\bwhere are you (?:based|located|living)\b/, 0.9), p(/\bcity (?:and|or|,) (?:state|country|province)\b/),
        p(/\bwhere (?:do|will) you\b[a-z ]{0,20}\bwork(?:ing)? from\b/, 0.9),
        p(/\bwhere (?:are|will) you be (?:based|working|located)\b/, 0.9),
        p(/\bcurrent city\b/), p(/\bplace of residence\b/, 0.9),
      ],
      forbid: [
        /\bzip\b/, /\bpostal\b/, /\bstreet\b/, /\baddress line\b/, /\brelocat/,
        /\boffice\b/, /\bwork location\b/, /\bpreferred location\b/, /\bjob location\b/,
        /\bcountry code\b/, /\bbirth\b/, /\bcitizen/,
      ],
    }),
    F("country", {
      label: "Country", group: "identity",
      accepts: ["text", "choice"], answerType: "choice",
      autocomplete: ["country", "country-name"],
      nameTokens: ["country", "countryname", "countryofresidence"],
      patterns: [p(/^country$/), p(/\bcountry of residence\b/), p(/\bresidence country\b/), p(/\bcountry\b/, 0.72)],
      forbid: [/\bcode\b/, /\bcitizen/, /\bnationality\b/, /\bdial/, /\bbirth\b/, /\bwork in\b/, /\bauthoriz/, /\bsponsor/],
    }),
    F("address", {
      label: "Street address", group: "identity",
      autocomplete: ["street-address", "address-line1"],
      nameTokens: ["address", "streetaddress", "addressline1", "address1"],
      patterns: [p(/\bstreet address\b/), p(/\baddress line 1\b/), p(/^address$/), p(/\bmailing address\b/)],
      forbid: [/\be ?mail\b/, /\bip\b/, /\bline 2\b/, /\bweb\b/],
    }),
    F("state", {
      label: "State / province", group: "identity",
      accepts: ["text", "choice"], answerType: "choice",
      autocomplete: ["address-level1"],
      nameTokens: ["state", "province", "region", "stateprovince"],
      patterns: [p(/^state\b/), p(/\bstate ?\/? ?province\b/), p(/\bprovince\b/),
                 p(/\bcounty\b/), p(/^region$/, 0.8)],
      forbid: [/\bcountry\b/, /\bveteran\b/, /\bemployment\b/, /\bmarital\b/, /\bvisa\b/, /\bstatus\b/],
    }),
    F("postalCode", {
      label: "Postal code", group: "identity",
      autocomplete: ["postal-code"],
      nameTokens: ["zip", "zipcode", "postalcode", "pincode", "postcode"],
      patterns: [p(/\bzip(?: code)?\b/), p(/\bpostal code\b/), p(/\bpost ?code\b/), p(/\bpin ?code\b/)],
      forbid: [/\bcountry\b/, /\bdial/],
    }),

    // ---------------- links ----------------
    F("linkedIn", {
      label: "LinkedIn", group: "links",
      nameTokens: ["linkedin", "linkedinurl", "linkedinprofile"],
      patterns: [p(/\blinked ?in\b/)],
      forbid: [/\bgithub\b/, /\btwitter\b/],
    }),
    F("github", {
      label: "GitHub", group: "links",
      nameTokens: ["github", "githuburl", "githubprofile", "gitlab"],
      patterns: [p(/\bgit ?hub\b/), p(/\bgit ?lab\b/, 0.85)],
      forbid: [/\blinked ?in\b/],
    }),
    F("website", {
      label: "Website / portfolio", group: "links",
      nameTokens: ["website", "portfolio", "personalwebsite", "homepage", "url", "blog"],
      patterns: [
        p(/\b(?:personal |your )?web ?site\b/), p(/\bportfolio\b/), p(/\bhome ?page\b/),
        p(/\bpersonal (?:site|page|url)\b/), p(/\bblog\b/, 0.85), p(/\bother web ?site\b/, 0.9),
      ],
      forbid: [
        /\blinked ?in\b/, /\bgit ?hub\b/, /\bgit ?lab\b/, /\btwitter\b/, /\bbehance\b/,
        /\bdribbble\b/, /\bstack ?overflow\b/, /\bmedium\b/, /\bcompany web ?site\b/,
        /\bemployer\b/, /\bjob (?:posting|board)\b/,
      ],
    }),

    // ---------------- documents ----------------
    F("resume", {
      label: "Resume / CV", group: "documents",
      accepts: ["file"], answerType: "file",
      nameTokens: ["resume", "cv", "resumefile", "curriculumvitae"],
      patterns: [p(/\bresum[eé]\b/), p(/\bcv\b/), p(/\bcurriculum vitae\b/), p(/\battach (?:your )?resum/, 0.9)],
      forbid: [/\bcover letter\b/, /\bportfolio\b/, /\btranscript\b/, /\bphoto\b/, /\bcertificate\b/],
      strict: "low",
    }),
    F("coverLetterFile", {
      label: "Cover letter (file)", group: "documents",
      accepts: ["file"], answerType: "file",
      nameTokens: ["coverletter", "coverletterfile"],
      patterns: [p(/\bcover letter\b/), p(/\bmotivation letter\b/)],
      forbid: [/\bresum/, /\bcv\b/],
      strict: "low",
    }),
    F("coverLetter", {
      label: "Cover letter", group: "documents",
      accepts: ["longtext"], answerType: "longtext",
      nameTokens: ["coverletter", "coverletter_text", "messagetohiringmanager", "message", "motivation"],
      // Only genuine cover-letter boxes. "Why do you want to work at X?" is a
      // company-specific essay: pasting a generic letter there is worse than leaving it,
      // so it goes to the answer book instead.
      patterns: [
        p(/\bcover letter\b/), p(/\bmotivation letter\b/), p(/\bmessage to (?:the )?hiring\b/),
      ],
      forbid: [/\bresum/, /\bupload\b/],
      strict: "low",
    }),

    // ---------------- work eligibility (booleans) ----------------
    F("authorizedToWork", {
      label: "Authorized to work", group: "eligibility",
      accepts: ["choice"], answerType: "boolean", strict: "low", multi: true,
      patterns: [
        p(/\b(?:legally )?authoriz(?:ed|ation) to work\b/), p(/\bwork authoriz(?:ation|ed)\b/),
        p(/\beligible to work\b/), p(/\blegal right to work\b/), p(/\bright to work\b/),
        p(/\bpermitted to work\b/), p(/\blegally (?:able|permitted) to work\b/),
        p(/\bwork permit\b/, 0.8),
      ],
      forbid: [/\bsponsor/, /\bvisa (?:type|status|category)\b/, /\bwhich country\b/],
      allow: ["legally", "authorized", "authorization", "work", "eligible", "permit", "right", "country", "employer", "sponsorship", "without", "restriction", "united", "states", "basis"],
    }),
    F("requireSponsorship", {
      label: "Require visa sponsorship", group: "eligibility",
      accepts: ["choice"], answerType: "boolean", strict: "low", multi: true,
      patterns: [
        p(/\brequire\b(?:[a-z ]{0,40})\bsponsorship\b/), p(/\bneed\b(?:[a-z ]{0,40})\bsponsorship\b/),
        p(/\bvisa sponsorship\b/), p(/\bimmigration sponsorship\b/), p(/\bsponsorship\b(?:[a-z ]{0,30})\b(?:now|future)\b/),
        p(/\brequire (?:a )?visa\b/),
        // The standard US legal phrasing never contains the word "sponsorship":
        // "…require our company to file a petition or application for employment-based
        // immigration status on your behalf…" (verified on Lever and Greenhouse boards).
        p(/\bemployment based immigration\b/, 0.95),
        p(/\bimmigration status on your behalf\b/, 0.95),
        p(/\bfile a petition\b/, 0.9),
        p(/\bnonimmigrant status\b/, 0.85),
        p(/\bsponsorship\b/, 0.82),
      ],
      forbid: [/\bauthoriz/, /\bwe (?:do not )?sponsor\b/],
      allow: ["visa", "sponsorship", "sponsor", "employment", "immigration", "status", "work",
              "united", "states", "employer", "h1b", "h 1b", "tn", "opt", "cpt", "green", "card",
              "petition", "file", "behalf", "begin", "continue", "nonimmigrant", "based", "example"],
    }),
    F("previouslyWorked", {
      label: "Previously worked here", group: "eligibility",
      accepts: ["choice"], answerType: "boolean", strict: "low", multi: true,
      patterns: [
        p(/\bpreviously (?:worked|been employed|employed)\b/), p(/\bhave you (?:ever )?worked (?:for|at|with)\b/),
        p(/\bformer(?:ly)? (?:an )?employee\b/), p(/\bcurrent or former employee\b/),
        p(/\bever been employed\b/), p(/\bworked (?:here|at this company)\b/),
      ],
      forbid: [/\binterview/, /\bapplied\b/, /\breferr/],
      allow: ["worked", "employed", "employee", "former", "previously", "company", "ever", "with", "for", "at", "contractor", "intern"],
    }),
    F("previouslyInterviewed", {
      label: "Interviewed here before", group: "eligibility",
      accepts: ["choice"], answerType: "boolean", strict: "low", multi: true,
      patterns: [
        p(/\b(?:ever |previously )?interviewed (?:with|at|for)\b/), p(/\bhave you (?:ever )?interviewed\b/),
        p(/\binterviewed .{0,30}\bbefore\b/), p(/\bpreviously (?:applied|interviewed)\b/),
      ],
      forbid: [/\bworked\b/, /\bemployed\b/],
      allow: ["interviewed", "interview", "before", "previously", "ever", "with", "at", "company", "applied", "role", "position"],
    }),
    F("willingToRelocate", {
      label: "Willing to relocate", group: "eligibility",
      accepts: ["choice"], answerType: "boolean", strict: "low", multi: true,
      patterns: [
        p(/\bwilling to relocate\b/), p(/\bopen to relocat(?:e|ing|ion)\b/),
        p(/\bable to relocate\b/), p(/\bconsider relocating\b/), p(/\brelocat(?:e|ion)\b/, 0.8),
      ],
      forbid: [/\brelocation (?:package|assistance|budget|expenses)\b/, /\bwhere would you relocate\b/],
      allow: ["willing", "open", "able", "relocate", "relocation", "relocating", "consider", "office", "city", "area", "bay", "location", "role", "position", "required"],
    }),
    F("over18", {
      label: "18 or older", group: "eligibility",
      accepts: ["choice"], answerType: "boolean", strict: "low", multi: true,
      patterns: [p(/\b(?:at least |over )?18 years\b/), p(/\bare you (?:at least )?18\b/), p(/\bage of 18\b/), p(/\blegal working age\b/)],
      allow: ["18", "years", "age", "older", "least", "legal", "working", "old"],
    }),
    F("willingBackgroundCheck", {
      label: "Consent to background check", group: "eligibility",
      accepts: ["choice"], answerType: "boolean", strict: "low", multi: true,
      patterns: [p(/\bbackground check\b/), p(/\bbackground screening\b/), p(/\bbackground investigation\b/)],
      allow: ["background", "check", "screening", "investigation", "willing", "consent", "undergo", "subject", "employment", "conditional", "offer"],
    }),

    // ---------------- referral ----------------
    F("referral", {
      label: "Were you referred", group: "referral",
      accepts: ["choice"], answerType: "boolean", strict: "low", multi: true,
      patterns: [
        p(/\b(?:were|are) you referred\b/), p(/\breferred (?:to|by) (?:this|someone|an? )\b/),
        p(/\bdid (?:anyone|someone) refer you\b/), p(/\bemployee referral\b/, 0.85),
      ],
      forbid: [/\bhow did you hear\b/, /\bsource\b/, /\bname\b/],
      allow: ["referred", "referral", "refer", "employee", "someone", "anyone", "current", "company", "role", "position"],
    }),
    F("referralSource", {
      label: "How did you hear about us", group: "referral",
      accepts: ["text", "choice"],
      nameTokens: ["source", "referralsource", "howdidyouhear", "hearaboutus"],
      patterns: [
        p(/\bhow did you (?:hear|find|learn)\b/), p(/\bwhere did you (?:hear|find|see)\b/),
        p(/\breferral source\b/), p(/\bhow did you come across\b/), p(/\bsource\b/, 0.75),
      ],
      forbid: [/\bname\b/, /\bemail\b/],
      strict: "low",
    }),
    F("referralName", {
      label: "Referrer name", group: "referral",
      nameTokens: ["referrername", "referredby", "referrer"],
      patterns: [
        p(/\breferr(?:er|ing) (?:name|employee)\b/), p(/\breferred by\b/), p(/\bname of (?:the )?(?:referrer|employee who referred)\b/),
        p(/\bwho referred you\b/), p(/\breferrer\b/, 0.85),
      ],
      forbid: [/\bhow did you hear\b/, /\bsource\b/],
      strict: "low",
    }),

    // ---------------- compensation ----------------
    F("currentSalary", {
      label: "Current salary", group: "compensation",
      accepts: ["text", "choice"], strict: "high",
      nameTokens: ["currentsalary", "currentctc", "currentcompensation"],
      patterns: [
        p(/\bcurrent (?:salary|ctc|compensation|pay|package)\b/), p(/\bpresent (?:salary|ctc)\b/),
        p(/\bexisting (?:salary|ctc)\b/), p(/\bcurrent annual\b/),
      ],
      forbid: [/\bexpect/, /\bdesired\b/, /\btarget\b/, /\bminimum\b/, /\brange\b/],
      allow: ["current", "salary", "ctc", "compensation", "annual", "gross", "base", "lpa", "inr", "usd", "amount", "package", "pay", "fixed"],
    }),
    F("expectedSalary", {
      label: "Expected salary", group: "compensation",
      accepts: ["text", "choice"], strict: "high",
      nameTokens: ["expectedsalary", "expectedctc", "desiredsalary", "salaryexpectation"],
      patterns: [
        p(/\bexpected (?:salary|ctc|compensation|pay|package)\b/), p(/\bsalary expectations?\b/),
        p(/\bdesired (?:salary|compensation|pay)\b/), p(/\bcompensation expectations?\b/),
        p(/\btarget (?:salary|compensation)\b/), p(/\bsalary requirements?\b/),
      ],
      forbid: [/\bcurrent\b/, /\bpresent\b/],
      allow: ["expected", "expectations", "desired", "target", "salary", "ctc", "compensation", "annual", "gross", "base", "lpa", "inr", "usd", "amount", "package", "pay", "requirement", "requirements", "range"],
    }),
    F("currency", {
      label: "Currency", group: "compensation",
      accepts: ["choice", "text"], answerType: "choice", strict: "high",
      nameTokens: ["currency", "currencycode"],
      patterns: [p(/\bcurrency\b/)],
      allow: ["currency", "code", "salary", "compensation"],
    }),

    // ---------------- experience ----------------
    F("currentTitle", {
      label: "Current job title", group: "experience",
      accepts: ["text", "choice"], strict: "high",
      nameTokens: ["currenttitle", "jobtitle", "title", "currentrole", "designation"],
      patterns: [
        p(/\bcurrent (?:job )?title\b/), p(/\bcurrent (?:role|position|designation)\b/),
        p(/\byour (?:job )?title\b/), p(/^job title$/), p(/^title$/, 0.8), p(/\bmost recent title\b/),
      ],
      forbid: [/\bcompany\b/, /\bemployer\b/, /\bjob (?:posting|id|req)\b/, /\bdesired\b/, /\bapplying\b/],
      allow: ["current", "job", "title", "role", "position", "designation", "recent", "most", "present"],
    }),
    F("currentCompany", {
      label: "Current company", group: "experience",
      accepts: ["text", "choice"], strict: "high",
      nameTokens: ["currentcompany", "company", "employer", "currentemployer", "org", "organization"],
      patterns: [
        p(/\bcurrent (?:company|employer|organi[sz]ation)\b/), p(/\bpresent (?:company|employer)\b/),
        p(/^company$/), p(/^employer$/), p(/\bmost recent (?:company|employer)\b/), p(/\bwhere do you work\b/, 0.9),
      ],
      forbid: [/\btitle\b/, /\brole\b/, /\bsize\b/, /\bwebsite\b/, /\bour company\b/, /\bthis company\b/],
      allow: ["current", "company", "employer", "organization", "organisation", "present", "recent", "most", "work", "name"],
    }),
    F("yearsOfExperience", {
      label: "Years of experience", group: "experience",
      accepts: ["text", "choice"], answerType: "number", strict: "high",
      // A single leftover content word turns this into a different question entirely:
      // "Years of experience" is the candidate's career total, "Years of experience with
      // Kubernetes" is a skills screen. One unexplained token vetoes the match outright.
      vetoAt: 1,
      nameTokens: ["yearsofexperience", "yearsexperience", "totalexperience", "experienceyears", "yoe"],
      patterns: [
        p(/\byears of (?:professional |relevant |total |overall |work )?experience\b/),
        p(/\btotal (?:years of )?experience\b/), p(/\bexperience (?:in years|years)\b/),
        p(/\bhow many years\b/, 0.8),
      ],
      // A technology/domain qualifier makes this a screening question about ONE skill, not
      // the candidate's career total. `strict: high` vetoes those via leftover tokens.
      forbid: [/\bmanagement experience\b/, /\bleadership experience\b/],
      allow: ["years", "experience", "total", "overall", "professional", "relevant", "work", "working", "full", "time", "industry", "career", "many", "number"],
    }),

    // ---------------- education (repeatable rows) ----------------
    F("institution", {
      label: "School / university", group: "education", repeatable: true,
      accepts: ["text", "choice"], strict: "high",
      nameTokens: ["school", "university", "college", "institution", "almamater"],
      patterns: [p(/^school$/), p(/\buniversity\b/), p(/\bcollege\b/), p(/\binstitution\b/), p(/\bschool name\b/), p(/\balma mater\b/)],
      forbid: [/\bdegree\b/, /\bmajor\b/, /\bfield\b/, /\bgpa\b/, /\byear\b/, /\bhigh school\b/],
      allow: ["school", "university", "college", "institution", "name", "attended", "education"],
    }),
    F("degree", {
      label: "Degree", group: "education", repeatable: true,
      accepts: ["text", "choice"], strict: "high",
      nameTokens: ["degree", "qualification", "educationlevel", "highestdegree"],
      patterns: [p(/^degree$/), p(/\bdegree (?:type|level|earned|obtained)\b/), p(/\bhighest (?:degree|qualification|education)\b/), p(/\bqualification\b/), p(/\beducation level\b/)],
      forbid: [/\bschool\b/, /\buniversity\b/, /\bmajor\b/, /\bfield of study\b/, /\bgpa\b/],
      allow: ["degree", "type", "level", "highest", "qualification", "education", "earned", "obtained", "completed"],
    }),
    F("fieldOfStudy", {
      label: "Field of study", group: "education", repeatable: true,
      accepts: ["text", "choice"], strict: "high",
      nameTokens: ["fieldofstudy", "major", "discipline", "specialization", "concentration"],
      patterns: [p(/\bfield of study\b/), p(/^major$/), p(/^discipline$/), p(/\bspeciali[sz]ation\b/), p(/\bconcentration\b/), p(/\bsubject\b/, 0.8)],
      forbid: [/\bdegree\b/, /\bschool\b/, /\buniversity\b/, /\bgpa\b/],
      allow: ["field", "study", "major", "discipline", "specialization", "specialisation", "concentration", "subject", "area"],
    }),
    F("educationStartYear", {
      label: "Education start year", group: "education", repeatable: true,
      accepts: ["text", "choice"], answerType: "number", strict: "high",
      nameTokens: ["startyear", "startdate", "educationstart", "fromyear"],
      patterns: [p(/\bstart (?:year|date)\b/), p(/\bfrom year\b/), p(/\byear started\b/), p(/\battended from\b/)],
      forbid: [/\bend\b/, /\bgraduat/, /\bcompletion\b/, /\bemployment\b/, /\bavailab/, /\bearliest\b/],
      allow: ["start", "year", "date", "from", "attended", "education", "began", "started"],
    }),
    F("educationEndYear", {
      label: "Graduation year", group: "education", repeatable: true,
      accepts: ["text", "choice"], answerType: "number", strict: "high",
      nameTokens: ["endyear", "enddate", "graduationyear", "toyear", "completionyear"],
      patterns: [p(/\b(?:end|graduation|completion) (?:year|date)\b/), p(/\bto year\b/), p(/\byear (?:graduated|completed)\b/), p(/\bexpected graduation\b/)],
      forbid: [/\bstart\b/, /\bfrom\b/, /\bemployment\b/, /\bavailab/],
      allow: ["end", "graduation", "graduated", "completion", "completed", "year", "date", "to", "expected", "education"],
    }),
    F("gpa", {
      label: "GPA / grade", group: "education", repeatable: true,
      strict: "high",
      nameTokens: ["gpa", "grade", "cgpa", "percentage", "marks"],
      patterns: [p(/\bgpa\b/), p(/\bcgpa\b/), p(/\bgrade point\b/), p(/\bpercentage\b/, 0.8)],
      forbid: [/\bdegree\b/, /\bschool\b/],
      allow: ["gpa", "cgpa", "grade", "point", "average", "percentage", "marks", "scale"],
    }),

    // ---------------- availability ----------------
    F("noticePeriod", {
      label: "Notice period", group: "availability",
      accepts: ["text", "choice"], strict: "high",
      nameTokens: ["noticeperiod", "notice"],
      patterns: [p(/\bnotice period\b/), p(/\bnotice\b/, 0.85), p(/\bhow soon can you (?:join|start)\b/, 0.85)],
      forbid: [/\bstart date\b/, /\bearliest\b/, /\bavailable from\b/],
      allow: ["notice", "period", "days", "months", "current", "employer", "serve", "soon", "join", "start"],
    }),
    F("earliestStartDate", {
      label: "Earliest start date", group: "availability",
      accepts: ["text", "choice"], answerType: "date", strict: "high",
      nameTokens: ["startdate", "availablefrom", "earlieststartdate", "availabilitydate"],
      patterns: [
        p(/\bearliest (?:start|available|possible)\b/), p(/\bstart date\b/), p(/\bavailable (?:from|to start)\b/),
        p(/\bwhen (?:can|could|would) you start\b/), p(/\bavailability date\b/), p(/\bdate available\b/),
        p(/\bearliest\b[a-z ]{0,25}\bstart\b/, 0.95),
        p(/\bwhen (?:can|could|would|will|are|is)\b[a-z ]{0,30}\bstart\b/, 0.92),
      ],
      forbid: [/\bnotice\b/, /\bgraduation\b/, /\beducation\b/, /\bemployment history\b/, /\bdid you start\b/],
      allow: ["earliest", "start", "date", "available", "availability", "when", "begin", "join", "working", "us", "possible", "would", "want"],
    }),

    // ---------------- EEO / demographic ----------------
    F("gender", {
      label: "Gender", group: "eeo",
      accepts: ["choice"], answerType: "choice", strict: "low",
      nameTokens: ["gender", "sex", "genderidentity"],
      patterns: [p(/\bgender\b/), p(/^sex$/), p(/\bgender identity\b/)],
      forbid: [/\bpronoun/, /\btransgender\b/],
      allow: ["gender", "identity", "sex", "self", "identify", "describe", "voluntary", "disclosure", "eeo"],
    }),
    F("ethnicity", {
      label: "Race / ethnicity", group: "eeo",
      accepts: ["choice"], answerType: "choice", strict: "low",
      nameTokens: ["race", "ethnicity", "ethnicgroup", "raceethnicity"],
      patterns: [p(/\bethnicit/), p(/\brace\b/), p(/\bracial\b/), p(/\bethnic (?:group|background|origin)\b/)],
      forbid: [/\bhispanic\b(?!.*\brace\b)/],
      allow: ["race", "ethnicity", "ethnic", "racial", "group", "background", "origin", "identity", "self", "identify", "voluntary", "disclosure", "eeo", "categories"],
    }),
    F("hispanicLatino", {
      label: "Hispanic / Latino", group: "eeo",
      accepts: ["choice"], answerType: "boolean", strict: "low", multi: true,
      nameTokens: ["hispanic", "hispaniclatino"],
      patterns: [p(/\bhispanic (?:or|\/) latin/), p(/\bhispanic\b/)],
      allow: ["hispanic", "latino", "latinx", "latina", "origin", "ethnicity", "spanish", "self", "identify"],
    }),
    F("veteranStatus", {
      label: "Veteran status", group: "eeo",
      accepts: ["choice"], answerType: "choice", strict: "low",
      nameTokens: ["veteran", "veteranstatus", "protectedveteran", "militarystatus"],
      patterns: [p(/\bveteran\b/), p(/\bmilitary service\b/), p(/\bprotected veteran\b/)],
      allow: ["veteran", "status", "protected", "military", "service", "self", "identify", "identification", "voluntary", "disclosure"],
    }),
    F("disability", {
      label: "Disability status", group: "eeo",
      accepts: ["choice"], answerType: "choice", strict: "low",
      nameTokens: ["disability", "disabilitystatus"],
      patterns: [p(/\bdisabilit/), p(/\bvoluntary self ?identification of disability\b/)],
      allow: ["disability", "disabilities", "status", "self", "identification", "identify", "voluntary", "form", "cc", "305", "have", "had", "history", "record"],
    }),
  ];

  const BY_ID = {};
  for (const f of FIELDS) BY_ID[f.id] = f;

  JA.Schema = { FIELDS, BY_ID, FILLER, STRICTNESS, get: (id) => BY_ID[id] };
})();
