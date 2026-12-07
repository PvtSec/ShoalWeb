// mock/forms/workable.js — Workable mock application form.
//
// Mocks the candidate-facing Workable application form so the real autofill filler can be
// exercised against it. Phase-1 fidelity: field NAMES + LABELS + required flags mirror the
// real Workable form (see research/ats_schemas/workable.md §2 and the workable adapter name
// map in autofill_extension/lib/ats.js). Native HTML controls only; the generic submit handler
// in _shared.js serializes and POSTs.
//
// This is a MOCK. It runs only on localhost and never contacts Workable.
//
// A form module exports exactly: renderForm({ ats, job, variant }) -> HTML string.
// Fields are built with _shared.fld() and wrapped in _shared.shell(). That is the contract.
"use strict";

const { fld, shell } = require("./_shared");

function renderForm({ ats, job, variant }) {
  const adv = variant === "adversarial";

  const fields = [
    // Personal information
    fld({ name: "firstname", label: adv ? "Your given name" : "First name", type: "text", required: true, autocomplete: "given-name", id: "firstname" }),
    fld({ name: "lastname", label: adv ? "Your surname" : "Last name", type: "text", required: true, autocomplete: "family-name", id: "lastname" }),
    fld({ name: "email", label: adv ? "Email address" : "Email", type: "email", required: true, autocomplete: "email", id: "email" }),
    fld({ name: "phone", label: "Phone", type: "tel", autocomplete: "tel", id: "phone" }),
    // "Location" — Workable uses the address field; the adapter maps name `address` -> location.
    fld({ name: "address", label: adv ? "Where are you based?" : "Location", type: "text", autocomplete: "address-level2", id: "address" }),
    // Profile — resume + links (Workable renders these as CA_/named inputs)
    fld({ name: "resume", label: "Resume", type: "file", accept: ".pdf,.doc,.docx,.rtf,.txt", required: true, id: "resume" }),
    fld({ name: "linkedin_url", label: "LinkedIn", type: "url", autocomplete: "url", id: "linkedin_url" }),
    fld({ name: "github_url", label: "GitHub", type: "url", id: "github_url" }),
    fld({ name: "portfolio_url", label: adv ? "Personal site" : "Website", type: "url", id: "portfolio_url" }),
    // Details — cover letter + custom questions (CA_<n>)
    fld({ name: "cover_letter", label: "Cover letter", type: "textarea", id: "cover_letter" }),
    fld({
      name: "CA_1",
      label: "Years of experience",
      type: "select",
      required: true,
      id: "CA_1",
      options: [
        { value: "0-2", label: "0-2 years" },
        { value: "3-5", label: "3-5 years" },
        { value: "6-8", label: "6-8 years" },
        { value: "9+", label: "9+ years" },
      ],
    }),
    fld({
      name: "CA_2",
      label: "Are you authorized to work in the country?",
      type: "radio",
      required: true,
      id: "CA_2",
      options: [
        { value: "yes", label: "Yes" },
        { value: "no", label: "No" },
        { value: "need_sponsorship", label: "I need sponsorship" },
      ],
    }),
    fld({ name: "CA_3", label: "Why do you want this role?", type: "textarea", id: "CA_3" }),
    // GDPR consent — Workable always carries this. Consent/legal checkboxes are intentionally
    // NOT marked data-required: the filler correctly declines to tick them, and leaving them
    // unmarked keeps the verdict about answerable-field coverage rather than consent.
    fld({ name: "gdpr", label: "I consent to the processing of my personal data per the Privacy Policy.", type: "checkbox", id: "gdpr" }),
  ];

  if (adv) {
    // Unusual label phrasings (set above) + a couple extra custom questions to stress matcher.
    fields.push(
      fld({ name: "CA_4", label: "In your own words, what makes you the ideal human for this position?", type: "textarea", required: true, id: "CA_4" }),
      fld({ name: "CA_5", label: "Kindly share your desired compensation expectations.", type: "text", required: true, id: "CA_5" })
    );
  }

  const bodyHtml = fields.join("\n");
  return shell({ ats, job, bodyHtml });
}

module.exports = { renderForm };
