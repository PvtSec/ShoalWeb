// mock/forms/smartrecruiters.js — SmartRecruiters mock application form.
//
// Mirrors the field NAMES, LABELS, and required flags of SmartRecruiters' public Online Job
// Application (OGA) flow (jobs.smartrecruiters.com/{company}/{id}-{slug}?oga=true), per
// research/ats_schemas/smartrecruiters.md. The real OGA flow is Arkose Labs + Cloudflare
// gated and not drivable with plain HTTP; this mock stubs the captcha via the shared scaffold
// (_shared.CAPTCHA_STUB), so only the field shapes matter here. Sandbox/localhost only — this
// mock never contacts SmartRecruiters.
//
// A form module exports exactly: renderForm({ ats, job, variant }) -> HTML string.
// Field markup is built with _shared.fld() (which sets <label for>, name/autocomplete tokens,
// and data-required) and wrapped in _shared.shell(). That is the whole contract.
"use strict";

const { fld, shell } = require("./_shared");

function renderForm({ ats, job, variant }) {
  const adv = variant === "adversarial";

  const fields = [
    // identity (firstName/lastName/email required on real SR; phone/location optional)
    fld({ name: "firstName", label: adv ? "Your first name" : "First name", type: "text", required: true, autocomplete: "given-name", id: "firstName" }),
    fld({ name: "lastName", label: adv ? "Your last name" : "Last name", type: "text", required: true, autocomplete: "family-name", id: "lastName" }),
    fld({ name: "email", label: adv ? "Email address" : "Email", type: "email", required: true, autocomplete: "email", id: "email" }),
    fld({ name: "phoneNumber", label: adv ? "Mobile / phone number" : "Phone", type: "tel", autocomplete: "tel", id: "phoneNumber" }),
    fld({ name: "location", label: adv ? "Where are you currently located?" : "Location", type: "text", autocomplete: "address-level2", id: "location" }),
    // resume (file) — effectively required on real SR postings
    fld({ name: "resume", label: "Resume", type: "file", accept: ".pdf,.doc,.docx,.rtf,.txt", required: true, id: "resume" }),
    // web / social links (SR encodes these under the `web` object)
    fld({ name: "web[linkedIn]", label: "LinkedIn", type: "url", autocomplete: "url", id: "web_linkedIn" }),
    fld({ name: "web[website]", label: adv ? "Personal site / portfolio" : "Website", type: "url", id: "web_website" }),
    fld({ name: "web[github]", label: "GitHub", type: "url", id: "web_github" }),
    // cover letter (SR: messageToHiringManager)
    fld({ name: "messageToHiringManager", label: "Message to the hiring manager", type: "textarea", id: "messageToHiringManager", placeholder: "Tell us why you'd be a great fit..." }),
    // custom screening questions (SR encodes answers[<id>])
    fld({
      name: "answers[q1]",
      label: "How many years of relevant experience do you have?",
      type: "select",
      required: true,
      id: "answers_q1",
      options: [
        { value: "0-2", label: "0-2 years" },
        { value: "3-5", label: "3-5 years" },
        { value: "6-8", label: "6-8 years" },
        { value: "9+", label: "9+ years" },
      ],
    }),
    fld({
      name: "answers[q2]",
      label: "Are you authorized to work in the country of this role?",
      type: "radio",
      required: true,
      id: "answers_q2",
      options: [
        { value: "yes", label: "Yes" },
        { value: "no", label: "No" },
        { value: "need_sponsorship", label: "I need sponsorship" },
      ],
    }),
    fld({ name: "answers[q3]", label: "Why do you want this role?", type: "textarea", id: "answers_q3" }),
    // GDPR / privacy consent (legal — NOT data-required; the filler correctly declines to tick)
    fld({ name: "consentDecisions[SINGLE]", label: "I have read and agree to the Privacy Policy and Terms of Use.", type: "checkbox", id: "consent" }),
  ];

  if (adv) {
    // Unusual label phrasings are applied above via the `adv` ternaries; here add extra
    // custom screening questions to stress the matcher.
    fields.splice(
      5, // after location, before resume — a screening intro
      0,
      fld({ name: "answers[q0]", label: "Quick intro — who are you in one sentence?", type: "text", required: true, id: "answers_q0" })
    );
    fields.push(
      fld({ name: "answers[q4]", label: "Link to your proudest project or piece of work", type: "url", required: true, id: "answers_q4" }),
      fld({ name: "answers[q5]", label: "What are your salary expectations (in your local currency)?", type: "text", required: true, id: "answers_q5" })
    );
  }

  const bodyHtml = fields.join("\n");
  return shell({ ats, job, bodyHtml });
}

module.exports = { renderForm };
