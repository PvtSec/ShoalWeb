// mock/forms/ashby.js — mock of an Ashby job-application form, for testing the autofill filler.
//
// Ashby's real apply form is a React SPA backed by a GraphQL endpoint (see
// repo/research/ats_schemas/ashby.md), but the realism that exercises the filler is (1) the
// `data-field-path` attribute Ashby puts on each field's wrapping container — the autofill
// adapter's Ashby hint (autofill_extension/lib/ats.js) keys off these paths — plus (2) the
// labels and (3) the required flags. So this mock renders plain HTML controls and stamps the
// correct `data-field-path` values on the field wrappers. No external assets; the only network
// beyond the document itself is the in-form submit fetch wired up by _shared.shell.
//
// `renderForm({ ats, job, variant })` returns a full HTML document string. variant
// "adversarial" twists the system-field labels (the adapter still resolves them by path, so
// this stresses label-agnostic matching) and adds a couple extra custom questions.
"use strict";

const { fld, shell } = require("./_shared");

// Inject data-field-path into the <div class="fld"> wrapper that _shared.fld produces, so the
// Ashby adapter matches system fields by path. _shared.fld emits either '<div class="fld">' or,
// for radio groups, '<div class="fld" data-required>'; the regex preserves any existing wrapper
// attributes. Only the first (outer) wrapper is touched, so this is safe to call per-field.
function withPath(html, path) {
  return html.replace(
    /<div class="fld"([^>]*)>/,
    '<div class="fld"$1 data-field-path="' + path + '">'
  );
}

function renderForm({ ats, job, variant }) {
  const adv = variant === "adversarial";

  // ---- System (identity) fields ----
  // Ashby system-field paths. The adapter's Ashby hint reads data-field-path on the wrapping
  // container; belt-and-suspenders, name mirrors the path too.
  const nameField = withPath(
    fld({
      name: "_systemfield_name",
      label: adv ? "Your full legal name" : "Full name",
      type: "text",
      required: true,
      autocomplete: "name",
      id: "_systemfield_name",
    }),
    "_systemfield_name"
  );
  const emailField = withPath(
    fld({
      name: "_systemfield_email",
      label: adv ? "Best email to reach you" : "Email",
      type: "email",
      required: true,
      autocomplete: "email",
      id: "_systemfield_email",
    }),
    "_systemfield_email"
  );
  const phoneField = withPath(
    fld({
      name: "_systemfield_phone",
      label: adv ? "Mobile number" : "Phone",
      type: "tel",
      autocomplete: "tel",
      id: "_systemfield_phone",
    }),
    "_systemfield_phone"
  );
  const locationField = withPath(
    fld({
      name: "_systemfield_location",
      label: adv ? "Where do you currently reside?" : "Location",
      type: "text",
      autocomplete: "address-level2",
      id: "_systemfield_location",
    }),
    "_systemfield_location"
  );
  const resumeField = withPath(
    fld({
      name: "_systemfield_resume",
      label: "Resume",
      type: "file",
      accept: ".pdf,.doc,.docx,.rtf,.txt",
      required: true,
      id: "_systemfield_resume",
    }),
    "_systemfield_resume"
  );

  // ---- Custom questions ----
  // Ashby custom fields carry a UUID path in production; for the mock we use custom_<n> as both
  // name and data-field-path, wrapped in a matching data-field-path container.
  const employmentType = withPath(
    fld({
      name: "custom_1",
      label: adv ? "Which employment arrangement are you open to?" : "Employment type",
      type: "select",
      required: true,
      id: "custom_1",
      options: [
        { value: "Full-time", label: "Full-time" },
        { value: "Contract", label: "Contract" },
        { value: "Part-time", label: "Part-time" },
      ],
    }),
    "custom_1"
  );
  const relocate = withPath(
    fld({
      name: "custom_2",
      label: adv ? "Open to moving for this role?" : "Willing to relocate?",
      type: "radio",
      required: true,
      id: "custom_2",
      options: [
        { value: "yes", label: "Yes" },
        { value: "no", label: "No" },
      ],
    }),
    "custom_2"
  );
  const additionalInfo = withPath(
    fld({
      name: "custom_3",
      label: "Additional information",
      type: "textarea",
      id: "custom_3",
      placeholder: "Anything else we should know?",
    }),
    "custom_3"
  );

  const customFields = [employmentType, relocate, additionalInfo];

  if (adv) {
    // A couple extra custom questions to stress the matcher on required free-text / URL fields.
    customFields.push(
      withPath(
        fld({
          name: "custom_4",
          label: "Tell us something interesting about yourself",
          type: "textarea",
          required: true,
          id: "custom_4",
        }),
        "custom_4"
      ),
      withPath(
        fld({
          name: "custom_5",
          label: "Link to your favorite project",
          type: "url",
          required: true,
          id: "custom_5",
        }),
        "custom_5"
      )
    );
  }

  // ---- EEO / demographic survey (voluntary — NOT data-required) ----
  // Ashby ships these in a separate surveyForms[] array on the posting; modelled as one
  // optional select carrying "Decline to self identify", exactly like the real EEO list.
  const genderSurvey = withPath(
    fld({
      name: "_systemfield_eeoc_gender",
      label: "Gender (voluntary)",
      type: "select",
      id: "_systemfield_eeoc_gender",
      options: [
        { value: "male", label: "Male" },
        { value: "female", label: "Female" },
        { value: "nonbinary", label: "Non-binary" },
        { value: "decline_to_self_identify", label: "Decline to self identify" },
      ],
    }),
    "_systemfield_eeoc_gender"
  );

  const fields = [nameField, emailField, phoneField, locationField, resumeField]
    .concat(customFields)
    .concat([genderSurvey]);

  const bodyHtml = fields.join("\n");
  return shell({ ats, job, bodyHtml });
}

module.exports = { renderForm };
