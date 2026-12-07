// lib/labels.js — the anti-cross-fill core.
//
// The old matcher concatenated every label source it could find (label-for, aria-label,
// wrapping label, fieldset legend, placeholder, and the previous element's text) into ONE
// string and regex-matched that. Two fields sitting next to each other therefore bled into
// each other's labels, and a radio group's "label" came out as the text of its first
// option ("Yes") rather than the question.
//
// This module instead:
//   1. finds the *field container* — the largest ancestor that still holds exactly one
//      control unit, so nothing from a neighbouring field can leak in; and
//   2. returns label candidates as a RANKED LIST, each with its own source weight, so the
//      matcher scores against each source separately and can tell a strong signal
//      (aria-labelledby, label[for], autocomplete) from a weak one (placeholder, name).
//
// Group context (a multi-field fieldset's <legend>, a section heading) is returned
// SEPARATELY from the label and never merged into it — that is what stops Greenhouse's
// <fieldset class="phone-input"><legend>Phone</legend> from making its country dropdown
// look like a phone-number field.
//
// Shared via globalThis.JA.
(function () {
  "use strict";
  const JA = (globalThis.JA = globalThis.JA || {});
  const U = JA.Util;

  // Long enough for the legal boilerplate ATSs wrap around real questions — Lever's
  // sponsorship question ("…file a petition or application for employment-based immigration
  // status on your behalf…") is 311 characters, and dropping it would lose the question
  // entirely. The container is already scoped to one control, so its text cannot run away.
  const MAX_LABEL_LEN = 400;
  const CONTAINER_MAX_DEPTH = 12;

  // Elements whose text is help/error/description chrome, never the question itself.
  const NOISE_SEL =
    "[role=alert],[role=status],[aria-live],.error,.errors,[class*='error'],[class*='Error']," +
    "[class*='help'],[class*='Help'],[class*='hint'],[class*='Hint']," +
    "[class*='description'],[class*='Description'],[class*='sublabel'],[class*='subLabel']," +
    "[class*='tooltip'],[class*='Tooltip'],[class*='placeholder'],[class*='Placeholder']";

  // Elements that typically carry a field's question text.
  const LABELISH_SEL =
    "label,legend,[class*='label'],[class*='Label'],[class*='question'],[class*='Question']," +
    "[class*='title'],[class*='Title'],[class*='prompt'],[class*='Prompt']," +
    "h1,h2,h3,h4,h5,h6,p,span,div,dt,strong,b";

  function humanize(s) {
    return String(s || "")
      // camelCase / PascalCase -> words
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      // strip ATS structural wrappers: urls[LinkedIn] -> urls LinkedIn, question_1234 -> question
      .replace(/[_\-.[\]]+/g, " ")
      .replace(/\b\d{4,}\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function textOf(el) {
    if (!el) return "";
    const t = U.stripDecor(U.ownText(el));
    return t.length > MAX_LABEL_LEN ? t.slice(0, MAX_LABEL_LEN) : t;
  }

  // ---- field container ----------------------------------------------------

  // The largest ancestor of `unit` that contains no OTHER fillable control.
  // Stops at form/body and at any ancestor that would pull in a sibling field.
  function fieldContainer(unit, isForeignControl) {
    let node = unit.els[0];
    // Start from the common ancestor of all the unit's elements (radio/checkbox groups).
    if (unit.els.length > 1) node = commonAncestor(unit.els) || unit.els[0];
    let best = node.parentElement || node;
    let cur = best;
    for (let i = 0; cur && i < CONTAINER_MAX_DEPTH; i++) {
      const tag = cur.tagName ? cur.tagName.toLowerCase() : "";
      if (tag === "form" || tag === "body" || tag === "html" || !cur.parentElement) break;
      if (countForeign(cur, unit, isForeignControl) > 0) break;
      best = cur;
      cur = cur.parentElement;
    }
    return best;
  }

  function commonAncestor(els) {
    let a = els[0];
    for (let i = 1; i < els.length; i++) {
      let b = els[i];
      while (a && !a.contains(b)) a = a.parentElement;
      if (!a) return null;
    }
    return a;
  }

  function countForeign(container, unit, isForeignControl) {
    const own = new Set(unit.els);
    for (const el of container.querySelectorAll("input,select,textarea,[contenteditable='true']")) {
      if (own.has(el)) continue;
      if (isForeignControl && !isForeignControl(el)) continue;
      return 1; // one foreign control is enough to stop the walk
    }
    return 0;
  }

  // ---- label candidates ---------------------------------------------------

  // Returns [{ text, source, weight }] ordered by weight desc. `text` is decoration-stripped.
  function labelCandidates(unit, isForeignControl) {
    const el = unit.els[0];
    const out = [];
    const push = (text, source, weight) => {
      const t = U.stripDecor(text).slice(0, MAX_LABEL_LEN);
      if (!t) return;
      if (out.some((c) => c.source === source && c.text === t)) return;
      out.push({ text: t, source, weight });
    };

    // 1. aria-labelledby — the most explicit association the platform offers.
    const lb = el.getAttribute("aria-labelledby");
    if (lb) {
      const parts = lb.split(/\s+/).map((id) => textOf(U.getById(id, el))).filter(Boolean);
      if (parts.length) push(parts.join(" "), "aria-labelledby", 1.0);
    }

    // 2. <label for="…"> — for a group, the label pointing at the group's first control.
    if (el.id) {
      const root = el.getRootNode ? el.getRootNode() : document;
      const scope = root.querySelectorAll ? root : document;
      let lab = null;
      try { lab = scope.querySelector(`label[for="${CSS.escape(el.id)}"]`); } catch (_) {}
      if (lab) push(textOf(lab), "label-for", 1.0);
    }

    // 3. aria-label.
    const al = el.getAttribute("aria-label");
    if (al) push(al, "aria-label", 0.98);

    // 4. Wrapping <label>. For a single control this is the question. For one option of a
    //    radio/checkbox group it is the OPTION text — never the question — so skip it.
    if (!unit.isGroup) {
      const wrap = el.closest("label");
      if (wrap) push(textOf(wrap), "wrap-label", 0.92);
    }

    // 5. <legend> of a fieldset that holds only this unit.
    const fs = el.closest("fieldset");
    if (fs) {
      const legend = fs.querySelector("legend");
      if (legend && countForeign(fs, unit, isForeignControl) === 0) {
        push(textOf(legend), "legend", 0.9);
      }
    }

    // 6. Question text inside the field container, excluding option labels and help text.
    const container = unit.container || fieldContainer(unit, isForeignControl);
    const q = containerQuestion(container, unit);
    if (q) push(q, "container", 0.88);

    // 7. placeholder — a real signal, but weak (often an example value, not the field name).
    if (el.placeholder) push(el.placeholder, "placeholder", 0.55);

    // 8. Test/automation ids. Workday's whole form is addressable only this way.
    for (const attr of ["data-automation-id", "data-testid", "data-test-id", "data-qa", "data-test"]) {
      const v = el.getAttribute(attr);
      if (v) push(humanize(v), "data-attr", 0.5);
    }

    // 9. name / id, humanized. Last resort — ATS field names are often opaque
    //    (question_15187728004), which simply scores nothing.
    const nm = el.getAttribute("name") || el.id || "";
    if (nm) push(humanize(nm), "name", 0.5);

    out.sort((a, b) => b.weight - a.weight);
    return out;
  }

  // The container's own question text: the label-ish element that precedes the control and
  // contains no control of its own. This is how Lever's
  //   <div class="application-label"><div class="text">Are you authorized…</div></div>
  //   <div class="application-field"><ul><li><label><input type=radio>Yes</label>…
  // resolves to the question rather than to "Yes".
  function containerQuestion(container, unit) {
    if (!container) return "";
    const control = unit.els[0];
    const own = new Set(unit.els);
    const noise = new Set(container.querySelectorAll(NOISE_SEL));
    const described = new Set();
    for (const el of unit.els) {
      const db = el.getAttribute && el.getAttribute("aria-describedby");
      if (db) for (const id of db.split(/\s+/)) { const n = U.getById(id, el); if (n) described.add(n); }
    }

    let best = null;
    for (const cand of container.querySelectorAll(LABELISH_SEL)) {
      if (noise.has(cand) || described.has(cand)) continue;
      if (cand.querySelector("input,select,textarea,[contenteditable='true']")) continue;
      if (own.has(cand)) continue;
      // Must sit before the control (questions precede their inputs in every ATS we see).
      const pos = cand.compareDocumentPosition(control);
      if (!(pos & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const t = U.stripDecor(U.ownText(cand)).slice(0, MAX_LABEL_LEN);
      if (t.length < 2) continue;
      // Candidates arrive in document order, so an ancestor is always seen before its
      // descendants. Narrow into the current best to land on the tightest wrapper of the
      // question text — but only while the child still carries essentially ALL of that
      // text. Without that guard, Ashby's consent question ("Check **Yes** or **No** to
      // indicate your agreement to receive text messages…") narrows into its own <strong>
      // and the group's label becomes the single word "Yes".
      if (!best) { best = { el: cand, text: t }; continue; }
      if (best.el.contains(cand) && t.length >= best.text.length * 0.8) best = { el: cand, text: t };
    }
    if (best) return best.text;

    // Fallback: the container's own text with all control text removed.
    return U.stripDecor(U.ownText(container)).slice(0, MAX_LABEL_LEN);
  }

  // ---- group context (never merged into the label) ------------------------

  // Text that qualifies a field without naming it: a multi-field fieldset's legend, the
  // nearest section heading, and aria-describedby help text. The matcher uses these only
  // as tie-breakers and topic gates.
  function groupContext(unit, isForeignControl) {
    const el = unit.els[0];
    const parts = [];
    const fs = el.closest("fieldset");
    if (fs) {
      const legend = fs.querySelector("legend");
      if (legend && countForeign(fs, unit, isForeignControl) > 0) parts.push(textOf(legend));
    }
    const sec = el.closest("section,[role=group],[role=region],fieldset,[class*='section'],[class*='Section']");
    if (sec) {
      const h = sec.querySelector("h1,h2,h3,h4,h5,h6,legend");
      if (h && !h.contains(el)) parts.push(textOf(h));
    }
    for (const e of unit.els) {
      const db = e.getAttribute && e.getAttribute("aria-describedby");
      if (!db) continue;
      for (const id of db.split(/\s+/)) {
        const n = U.getById(id, e);
        if (n) parts.push(textOf(n));
      }
    }
    return parts.filter(Boolean).join(" · ").slice(0, 400);
  }

  // ---- required detection -------------------------------------------------

  function isRequired(unit) {
    for (const el of unit.els) {
      if (el.required) return true;
      if ((el.getAttribute("aria-required") || "").toLowerCase() === "true") return true;
    }
    // A visible asterisk in the label, or an ATS "required" container class (Lever's
    // `div.application-field required-field`, Workable's `.required`).
    const el = unit.els[0];
    const rawLabels = [];
    if (el.id) {
      try {
        const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lab) rawLabels.push(lab.textContent);
      } catch (_) {}
    }
    const lb = el.getAttribute("aria-labelledby");
    if (lb) for (const id of lb.split(/\s+/)) { const n = U.getById(id, el); if (n) rawLabels.push(n.textContent); }
    if (el.getAttribute("aria-label")) rawLabels.push(el.getAttribute("aria-label"));
    // An ATS "required" marker element in the field's own container (Lever's
    // `div.application-field.required-field`, Workable's `.required`). react-select's
    // hidden `…requiredInput` proxy is excluded — it is a validation shim, not a marker,
    // and counting it would mark every combobox on the page as mandatory.
    if (unit.container) {
      for (const q of unit.container.querySelectorAll(".required,[class*='required' i]")) {
        if (q.tagName === "INPUT") continue;
        const cn = String(q.className || "");
        if (/requiredinput/i.test(cn)) continue;
        if (/not[-_ ]?required/i.test(cn)) continue;
        return true;
      }
    }
    const joined = rawLabels.join(" ");
    if (/[*✱★]/.test(joined)) return true;
    if (/\brequired\b/i.test(joined) && !/\bnot required\b/i.test(joined)) return true;
    return false;
  }

  JA.Labels = {
    fieldContainer, labelCandidates, groupContext, isRequired, containerQuestion,
    humanize, countForeign,
  };
})();
