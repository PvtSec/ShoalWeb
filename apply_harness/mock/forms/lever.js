// mock/forms/lever.js — Lever job-application mock.
//
// Mocks a Lever apply form so the real autofill filler can be exercised against it.
// LOCALHOST ONLY. Never contacts Lever. Field NAMES mirror the real adapter's hints
// (see autofill_extension/lib/ats.js + repo/research/ats_schemas/lever.md):
//   identity : name / email / phone / location / org / comments
//   resume   : resume (file)
//   links    : urls[LinkedIn] / urls[GitHub] / urls[Portfolio]
//   custom   : cards[<cardId>][fieldN]
//   eeo      : eeo[gender] / eeo[race] / eeo[veteran]   (voluntary → NOT data-required)
//
// A form module exports exactly: renderForm({ ats, job, variant }) -> HTML string.
// Fields are built with _shared.fld() and wrapped in _shared.shell(). That is the contract.
"use strict";

const { fld, shell } = require("./_shared");

function renderForm({ ats, job, variant }) {
  const adv = variant === "adversarial";

  // --- Identity (Lever standard names). ---
  const identity = [
    fld({ name: "name", label: adv ? "Your full legal name" : "Full name", type: "text", required: true, autocomplete: "name", id: "name" }),
    fld({ name: "email", label: adv ? "Best email to reach you" : "Email", type: "email", required: true, autocomplete: "email", id: "email" }),
    fld({ name: "phone", label: adv ? "Mobile number" : "Phone", type: "tel", required: true, autocomplete: "tel", id: "phone" }),
    fld({ name: "location", label: adv ? "Where are you based?" : "Location", type: "text", required: true, autocomplete: "address-level2", id: "location" }),
    fld({ name: "org", label: "Current company", type: "text", autocomplete: "organization", id: "org" }),
    fld({ name: "comments", label: "Cover letter / additional notes", type: "textarea", id: "comments" }),
  ];

  // --- Resume + links (Lever urls[<Label>] convention). ---
  const resumeLinks = [
    fld({ name: "resume", label: "Resume", type: "file", accept: ".pdf,.doc,.docx,.rtf,.txt", required: true, id: "resume" }),
    fld({ name: "urls[LinkedIn]", label: "LinkedIn", type: "url", autocomplete: "url", id: "urls_linkedin" }),
    fld({ name: "urls[GitHub]", label: "GitHub", type: "url", id: "urls_github" }),
    fld({ name: "urls[Portfolio]", label: "Portfolio/Website", type: "url", id: "urls_portfolio" }),
  ];

  // --- Custom "cards" questions (cards[<cardId>][fieldN] convention). ---
  const cards = [
    fld({
      name: "cards[abc123][field0]",
      label: "Years of experience",
      type: "select",
      required: true,
      id: "cards_abc123_field0",
      options: [
        { value: "0-2 years", label: "0-2 years" },
        { value: "3-5 years", label: "3-5 years" },
        { value: "6-8 years", label: "6-8 years" },
        { value: "9+ years", label: "9+ years" },
      ],
    }),
    fld({
      name: "cards[def456][field0]",
      label: "Are you authorized to work in the US?",
      type: "radio",
      required: true,
      id: "cards_def456_field0",
      options: [
        { value: "Yes", label: "Yes" },
        { value: "No", label: "No" },
        { value: "Need sponsorship", label: "I need sponsorship" },
      ],
    }),
    fld({
      name: "cards[ghi789][field0]",
      label: "Why do you want this role?",
      type: "textarea",
      id: "cards_ghi789_field0",
    }),
  ];

  // --- EEO (voluntary, optional → NOT data-required; filler should leave these). ---
  const eeo = [
    fld({
      name: "eeo[gender]",
      label: "Gender",
      type: "select",
      id: "eeo_gender",
      options: [
        { value: "Male", label: "Male" },
        { value: "Female", label: "Female" },
        { value: "Decline to self identify", label: "Decline to self identify" },
      ],
    }),
    fld({
      name: "eeo[race]",
      label: "Race",
      type: "select",
      id: "eeo_race",
      options: [
        { value: "Hispanic or Latino", label: "Hispanic or Latino" },
        { value: "White (Not Hispanic or Latino)", label: "White (Not Hispanic or Latino)" },
        { value: "Black or African American (Not Hispanic or Latino)", label: "Black or African American (Not Hispanic or Latino)" },
        { value: "Asian (Not Hispanic or Latino)", label: "Asian (Not Hispanic or Latino)" },
        { value: "Decline to self identify", label: "Decline to self identify" },
      ],
    }),
    fld({
      name: "eeo[veteran]",
      label: "Veteran status",
      type: "select",
      id: "eeo_veteran",
      options: [
        { value: "I am a veteran", label: "I am a veteran" },
        { value: "I am not a veteran", label: "I am not a veteran" },
        { value: "Decline to self identify", label: "Decline to self identify" },
      ],
    }),
  ];

  let fields = [].concat(identity, resumeLinks, cards);

  if (adv) {
    // Unusual phrasings are applied above; here add extra custom cards to stress the matcher.
    fields.push(
      fld({
        name: "cards[jkl012][field0]",
        label: "Walk us through a project you're especially proud of",
        type: "textarea",
        required: true,
        id: "cards_jkl012_field0",
      }),
      fld({
        name: "cards[mno345][field0]",
        label: "How did you discover this opportunity?",
        type: "select",
        required: true,
        id: "cards_mno345_field0",
        options: [
          { value: "Company website", label: "Company website" },
          { value: "LinkedIn", label: "LinkedIn" },
          { value: "Referral", label: "Referral" },
          { value: "Other", label: "Other" },
        ],
      })
    );
  }

  // EEO always last and always optional.
  fields = fields.concat(eeo);

  const bodyHtml = fields.join("\n");
  return shell({ ats, job, bodyHtml });
}

module.exports = { renderForm };
