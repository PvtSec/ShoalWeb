// mock/validate.js — decide whether a mocked submission "passes".
//
// The form's submit handler serializes the filled DOM and POSTs:
//   { ats, jobId, fields:{[name]:value}, required:[names], hasResume:bool, captchaToken }
// `required` is gathered by the form from its own [data-required] elements, so the validator
// needs no duplicated per-ATS schema: a submission passes (201) when every required field the
// form declared is non-empty (resume satisfied by an attached file), and a captcha token is
// present. A 422 lists exactly what is missing — the actionable signal for filler work.
//
// Per-ATS hooks can add extra checks; Phase 1 uses the generic path for all ATS.
"use strict";

function isResumeField(name) {
  return name === "resume" || /(^|[_-])(resume|cv)([_-]|$)/i.test(name);
}

// Extra per-ATS sanity (optional). Return [] or a list of missing/invalid tokens.
const ATS_HOOKS = {
  // e.g. greenhouse always sends a fingerprint + recaptcha token in real life; the mock only
  // cares that SOME token is present, which the generic captcha check already enforces.
};

function validate(ats, body) {
  const fields = (body && typeof body.fields === "object" && body.fields) || {};
  const required = Array.isArray(body && body.required) ? body.required : [];
  const hasResume = !!(body && body.hasResume);
  const token = body && body.captchaToken;

  const missing = [];
  for (const name of required) {
    const val = fields[name];
    const filled = val != null && String(val).trim() !== "";
    if (isResumeField(name)) {
      if (!hasResume && !filled) missing.push(name);
    } else if (!filled) {
      missing.push(name);
    }
  }
  if (!token) missing.push("__captcha"); // plumbing check: the form must carry a token

  const hook = ATS_HOOKS[ats];
  if (hook) for (const x of hook(body) || []) missing.push(x);

  const ok = missing.length === 0;
  const filledCount = Object.values(fields).filter((v) => v != null && String(v).trim() !== "").length;

  return {
    status: ok ? 201 : 422,
    body: {
      ok,
      ats,
      missing,
      filledCount,
      applicationId: ok ? "app_" + Math.random().toString(36).slice(2, 10) : null,
    },
  };
}

module.exports = validate;
