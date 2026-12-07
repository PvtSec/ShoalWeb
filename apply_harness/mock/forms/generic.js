// mock/forms/generic.js — the default mock application form and the INTERFACE REFERENCE for
// the per-ATS modules. Used directly for any ATS without a dedicated mock (personio, rippling,
// teamtailor, ...) and as the template other forms follow.
//
// A form module exports exactly: renderForm({ ats, job, variant }) -> HTML string.
// It builds field markup with _shared.fld() (which sets <label for>, name/autocomplete tokens,
// and data-required) and wraps it in _shared.shell(). That is the whole contract.
"use strict";

const { esc, fld, shell } = require("./_shared");

function renderForm({ ats, job, variant }) {
  const adv = variant === "adversarial";

  const fields = [
    // identity
    fld({ name: "first_name", label: adv ? "Given name" : "First name", type: "text", required: true, autocomplete: "given-name", id: "first_name" }),
    fld({ name: "last_name", label: adv ? "Surname" : "Last name", type: "text", required: true, autocomplete: "family-name", id: "last_name" }),
    fld({ name: "email", label: adv ? "Email address" : "Email", type: "email", required: true, autocomplete: "email", id: "email" }),
    fld({ name: "phone", label: "Phone", type: "tel", autocomplete: "tel", id: "phone" }),
    fld({ name: "location", label: adv ? "Where are you based?" : "Location", type: "text", autocomplete: "address-level2", id: "location" }),
    // resume + links
    fld({ name: "resume", label: "Resume", type: "file", accept: ".pdf,.doc,.docx,.rtf,.txt", required: true, id: "resume" }),
    fld({ name: "linkedin_url", label: "LinkedIn URL", type: "url", autocomplete: "url", id: "linkedin_url" }),
    fld({ name: "website_url", label: adv ? "Personal site" : "Website", type: "url", id: "website_url" }),
    // custom questions
    fld({
      name: "years_experience",
      label: "How many years of relevant experience do you have?",
      type: "select",
      required: true,
      id: "years_experience",
      options: [
        { value: "0-2", label: "0-2 years" },
        { value: "3-5", label: "3-5 years" },
        { value: "6-8", label: "6-8 years" },
        { value: "9+", label: "9+ years" },
      ],
    }),
    fld({
      name: "work_auth",
      label: "Are you authorized to work in the country of this role?",
      type: "radio",
      required: true,
      id: "work_auth",
      options: [
        { value: "yes", label: "Yes" },
        { value: "no", label: "No" },
        { value: "need_sponsorship", label: "I need sponsorship" },
      ],
    }),
    fld({ name: "why_role", label: "Why are you interested in this role?", type: "textarea", id: "why_role" }),
    // EEO (voluntary, optional → not data-required)
    fld({
      name: "gender",
      label: "Gender (voluntary)",
      type: "select",
      id: "gender",
      options: [
        { value: "male", label: "Male" },
        { value: "female", label: "Female" },
        { value: "nonbinary", label: "Non-binary" },
        { value: "decline", label: "Decline to self identify" },
      ],
    }),
  ];

  if (adv) {
    // Unusual phrasings + extra free-text to stress the matcher.
    fields.splice(
      4,
      0,
      fld({ name: "preferred_name", label: "What should we call you?", type: "text", id: "preferred_name" }),
      fld({ name: "pronouns", label: "Pronouns (optional)", type: "text", id: "pronouns" })
    );
    fields.push(
      fld({ name: "custom_portfolio", label: "Link to your portfolio or best work", type: "url", required: true, id: "custom_portfolio" }),
      fld({ name: "custom_salary", label: "What are your salary expectations?", type: "text", required: true, id: "custom_salary" })
    );
  }

  // Custom-question TYPE variety — exercises date / number / long-form / checkbox inputs
  // beyond the common text+select+radio set, so the harness surfaces which input types the
  // filler handles. The date/number/long-form ones are required and answerable via the dummy
  // answerBook; the lone checkbox is a CONSENT control with no taught rule, so the filler
  // (correctly) leaves it for the user — the one input type it intentionally never touches.
  fields.push(
    fld({ name: "custom_start_date", label: "Earliest start date", type: "date", required: true, id: "custom_start_date" }),
    fld({ name: "custom_python_years", label: "Years of experience with Python", type: "number", required: true, id: "custom_python_years" }),
    fld({ name: "custom_describe", label: "Describe your most relevant experience", type: "textarea", required: true, id: "custom_describe" }),
    fld({ name: "custom_consent", label: "I confirm the information provided is accurate and complete.", type: "checkbox", id: "custom_consent" })
  );

  const bodyHtml = fields.join("\n");
  return shell({ ats, job, bodyHtml });
}

module.exports = { renderForm };
