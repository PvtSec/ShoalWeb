// mock/forms/greenhouse.js — mock Greenhouse application form (localhost-only, never
// contacts Greenhouse). Mirrors the real Greenhouse application backend's field NAMES,
// LABELS, and custom-question conventions so the real autofill adapter's hints fire and
// the matcher/schema/answers paths get exercised the same way they would on a live board.
//
// Phase-1: native HTML controls only. We deliberately do NOT replicate Greenhouse's
// React/Remix renderer, the S3 presign upload, or the invisible reCAPTCHA Enterprise
// token — the realism that matters here is field names, visible <label for> associations,
// the `question_<id>` custom-question convention, and which fields carry data-required.
"use strict";

const { fld, shell } = require("./_shared");

function renderForm({ ats, job, variant }) {
  const adv = variant === "adversarial";

  // --- Core identity + standard fields (Greenhouse-stable order: first, last, preferred,
  //     email, phone, then location). Names/ids match the adapter contract exactly. ---
  const fields = [
    fld({ name: "first_name", label: adv ? "Your given name" : "First Name", type: "text", required: true, autocomplete: "given-name", id: "first_name" }),
    fld({ name: "last_name", label: adv ? "Your family name" : "Last Name", type: "text", required: true, autocomplete: "family-name", id: "last_name" }),
    fld({ name: "preferred_name", label: adv ? "What should we call you?" : "Preferred First Name", type: "text", id: "preferred_name", autocomplete: "nickname" }),
    fld({ name: "email", label: adv ? "Email address" : "Email", type: "email", required: true, autocomplete: "email", id: "email" }),
    fld({ name: "phone", label: adv ? "Mobile number" : "Phone", type: "tel", required: true, autocomplete: "tel", id: "phone" }),
    fld({ name: "candidate-location", label: adv ? "Where do you live?" : "Location", type: "text", id: "candidate-location", autocomplete: "address-level2" }),

    // --- Resume + cover letter (cover_letter uses the paste-text textarea variant). ---
    fld({ name: "resume", label: "Resume", type: "file", accept: ".pdf,.doc,.docx,.rtf,.txt", required: true, id: "resume" }),
    fld({ name: "cover_letter_text", label: "Cover Letter", type: "textarea", id: "cover_letter_text" }),

    // --- Custom questions: name `question_<id>`, always a visible <label for>. ---
    fld({ name: "question_1001", label: adv ? "Where are you working right now?" : "Current company", type: "text", required: true, id: "question_1001" }),
    fld({
      name: "question_1002",
      label: "How did you hear about us?",
      type: "select",
      required: true,
      id: "question_1002",
      options: [
        { value: "linkedin", label: "LinkedIn" },
        { value: "indeed", label: "Indeed" },
        { value: "company_site", label: "Company website" },
        { value: "referral", label: "Friend or employee referral" },
        { value: "job_board", label: "Job board" },
        { value: "other", label: "Other" },
      ],
    }),
    fld({ name: "question_1003", label: "Why this role?", type: "textarea", id: "question_1003" }),
  ];

  if (adv) {
    // Unusual phrasings are applied above; here add a couple of extra custom questions to
    // stress the matcher with additional answerable required fields.
    fields.push(
      fld({ name: "question_1004", label: "Describe your ideal first 90 days here.", type: "textarea", required: true, id: "question_1004" }),
      fld({ name: "question_1005", label: "Link to your portfolio or best work", type: "url", required: true, id: "question_1005" })
    );
  }

  // --- Voluntary EEO / self-identification. Optional — NOT data-required (the filler
  //     correctly leaves these unset; modelling them optional keeps the verdict about
  //     answerable coverage). Each ends with a "Decline to self identify" option. ---
  fields.push(
    '<h3 class="section">Voluntary self-identification</h3>',
    '<p class="help">These questions are voluntary and will not be used against you in any way. Selecting "Decline to self identify" for any question is perfectly fine.</p>',
    fld({
      name: "gender",
      label: "Gender",
      type: "select",
      id: "gender",
      options: [
        { value: "male", label: "Male" },
        { value: "female", label: "Female" },
        { value: "nonbinary", label: "Non-binary" },
        { value: "decline", label: "Decline to self identify" },
      ],
    }),
    fld({
      name: "race",
      label: "Race / ethnicity",
      type: "select",
      id: "race",
      options: [
        { value: "amer_indian", label: "American Indian or Alaskan Native" },
        { value: "asian", label: "Asian" },
        { value: "black", label: "Black or African American" },
        { value: "hispanic", label: "Hispanic or Latino" },
        { value: "white", label: "White" },
        { value: "pacific", label: "Native Hawaiian or Other Pacific Islander" },
        { value: "two_or_more", label: "Two or More Races" },
        { value: "decline", label: "Decline to self identify" },
      ],
    }),
    fld({
      name: "veteran_status",
      label: "Veteran status",
      type: "select",
      id: "veteran_status",
      options: [
        { value: "not_protected", label: "I am not a protected veteran" },
        { value: "protected", label: "I identify as one or more of the protected veteran classifications" },
        { value: "decline", label: "Decline to self identify" },
      ],
    }),
    fld({
      name: "disability_status",
      label: "Disability status",
      type: "select",
      id: "disability_status",
      options: [
        { value: "yes", label: "Yes, I have a disability" },
        { value: "no", label: "No, I do not have a disability" },
        { value: "decline", label: "Decline to self identify" },
      ],
    })
  );

  const bodyHtml = fields.join("\n");
  return shell({ ats, job, bodyHtml });
}

module.exports = { renderForm };
