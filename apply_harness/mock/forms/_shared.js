// mock/forms/_shared.js — shared scaffold + field builders for mock ATS forms.
//
// Every mock form is a complete, self-contained HTML document (inline <style>/<script>, no
// external assets, so the only network traffic is the document itself + the submit fetch).
// The submit handler is generic: it serializes the filled DOM and POSTs a JSON envelope
// {ats, jobId, fields, required, hasResume, captchaToken}; mock/validate.js does the rest.
//
// `data-required` is the contract: a field carrying it counts toward the verdict. Put it on
// identity / standard / custom fields the filler should answer. Leave legal/consent
// checkboxes UNmarked — the filler correctly declines to tick those, and modelling them as
// optional keeps the verdict about answerable coverage rather than consent.
//
// Field markup uses real <label for> associations (the strongest evidence the filler scores
// on), with name/autocomplete tokens that mirror the real ATS, so the matcher/schema/answers
// paths get exercised just as they would on a live board.
"use strict";

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// One labeled field. opts: {name,label,type,required,value,placeholder,id,autocomplete,accept,options,help}
function fld(o) {
  const id = o.id || "f_" + o.name;
  const req = o.required ? " data-required" : "";
  const reqMark = o.required ? ' <span class="req">*</span>' : "";
  const ac = o.autocomplete ? ' autocomplete="' + esc(o.autocomplete) + '"' : "";
  const ph = o.placeholder ? ' placeholder="' + esc(o.placeholder) + '"' : "";
  const lab = '<label for="' + esc(id) + '">' + esc(o.label) + reqMark + "</label>";
  let control = "";
  switch (o.type) {
    case "textarea":
      control = '<textarea id="' + esc(id) + '" name="' + esc(o.name) + '"' + ac + ph + req + "></textarea>";
      break;
    case "select": {
      const opts = (o.options || [])
        .map((op) => '<option value="' + esc(op.value) + '">' + esc(op.label) + "</option>")
        .join("");
      control =
        '<select id="' + esc(id) + '" name="' + esc(o.name) + '"' + ac + req + ">" +
        '<option value="">Choose…</option>' +
        opts +
        "</select>";
      break;
    }
    case "radio":
    case "radiogroup": {
      const items = (o.options || [])
        .map(
          (op, i) =>
            '<label class="radio"><input type="radio" name="' +
            esc(o.name) +
            '" value="' +
            esc(op.value) +
            '"' +
            req +
            (i === 0 && o.required ? " required" : "") +
            "> " +
            esc(op.label) +
            "</label>"
        )
        .join("");
      control = '<div class="radios" id="' + esc(id) + '">' + items + "</div>";
      return (
        '<div class="fld"' + req + '><span class="legend">' +
        esc(o.label) + reqMark + "</span>" + control + "</div>"
      );
    }
    case "checkbox":
      control =
        '<label class="radio"><input type="checkbox" id="' + esc(id) + '" name="' + esc(o.name) + '"' +
        ac + req + "> " + esc(o.label) + "</label>";
      return '<div class="fld">' + control + "</div>";
    case "file":
      control =
        '<input type="file" id="' + esc(id) + '" name="' + esc(o.name) + '"' +
        (o.accept ? ' accept="' + esc(o.accept) + '"' : "") + req + ">";
      break;
    default:
      control =
        '<input id="' + esc(id) + '" name="' + esc(o.name) + '" type="' +
        esc(o.type || "text") + '"' + ac + ph + ' value="' + esc(o.value || "") + '"' + req + ">";
  }
  const help = o.help ? '<div class="help">' + esc(o.help) + "</div>" : "";
  return '<div class="fld">' + lab + control + help + "</div>";
}

// A reCAPTCHA/hCaptcha STUB. The real ATS gate is mocked: a token is produced on load. We
// never contact a real captcha service.
const CAPTCHA_STUB = "window.__captchaToken='MOCK_CAPTCHA_OK';";

const SUBMIT_SCRIPT = [
  "(function(){",
  "  var form = document.getElementById('apply-form');",
  "  if(!form) return;",
  "  form.addEventListener('submit', function(e){",
  "    e.preventDefault();",
  "    var fields = {}, required = [], hasResume = false;",
  "    Array.prototype.forEach.call(form.querySelectorAll('[name]'), function(el){",
  "      var n = el.getAttribute('name');",
  "      if (el.type === 'file') { if (el.files && el.files[0]) { fields[n] = el.files[0].name; hasResume = true; } else { fields[n] = ''; } }",
  "      else if (el.type === 'radio') { if (el.checked) fields[n] = el.value; }",
  "      else if (el.type === 'checkbox') { if (el.checked) fields[n] = el.checked ? (el.value || 'on') : ''; else if (!(n in fields)) fields[n] = ''; }",
  "      else { fields[n] = el.value; }",
  "      if (el.hasAttribute('data-required') && required.indexOf(n) === -1) required.push(n);",
  "    });",
  "    fetch(form.action, {method:'POST', headers:{'Content-Type':'application/json'},",
  "      body: JSON.stringify({ats: window.__ats, jobId: window.__jobId, fields: fields, required: required, hasResume: hasResume, captchaToken: window.__captchaToken})})",
  "      .then(function(r){ return r.json().then(function(b){ return {status: r.status, body: b}; }); })",
  "      .then(function(res){ window.__submitResult = res; document.body.setAttribute('data-submit-status', (res.body && res.body.ok) ? 'ok':'reject'); })",
  "      .catch(function(err){ window.__submitResult = {status:0, body:{ok:false, error:String(err)}}; });",
  "  });",
  "})();",
].join("\n");

// Assemble the full document. opts: {ats, job, bodyHtml, extraHead, extraScript}
function shell(o) {
  const ats = o.ats;
  const job = o.job || {};
  const action = "/apply/" + encodeURIComponent(ats) + "/" + encodeURIComponent(job.jobId || "0") + "/submit";
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8">',
    "<title>" + esc(job.title || "Role") + " — " + esc(job.company || "Mock Co") + " (" + esc(ats) + " mock)</title>",
    "<style>",
    "body{font:14px/1.4 -apple-system,system-ui,sans-serif;max-width:680px;margin:24px auto;color:#111}",
    "h1{font-size:20px;margin:0 0 4px}",
    ".meta{color:#555;margin-bottom:20px}",
    ".fld{margin-bottom:14px}",
    ".fld label,.legend{display:block;font-weight:600;margin-bottom:4px}",
    ".fld input,.fld select,.fld textarea{width:100%;padding:8px;box-sizing:border-box;font:inherit}",
    ".radios{display:flex;flex-direction:column;gap:6px}",
    ".radio{font-weight:400}",
    ".req{color:#c00}",
    ".help{color:#777;font-size:12px}",
    "button[type=submit]{padding:10px 18px;font:inherit;background:#15c;color:#fff;border:0;border-radius:4px;cursor:pointer}",
    "</style>",
    o.extraHead || "",
    "</head><body>",
    "<h1>" + esc(job.title || "Software Engineer") + "</h1>",
    '<div class="meta">' + esc(job.company || "Mock Co") + " · " + esc(job.location || "Remote") + "</div>",
    '<form id="apply-form" action="' + action + '" method="post" novalidate>',
    o.bodyHtml || "",
    '<button type="submit">Submit application</button>',
    "</form>",
    "<script>",
    "window.__ats=" + JSON.stringify(ats) + ";",
    "window.__jobId=" + JSON.stringify(job.jobId || "0") + ";",
    CAPTCHA_STUB,
    SUBMIT_SCRIPT,
    o.extraScript || "",
    "</script>",
    "</body></html>",
  ].join("\n");
}

module.exports = { esc, fld, shell, CAPTCHA_STUB, SUBMIT_SCRIPT };
