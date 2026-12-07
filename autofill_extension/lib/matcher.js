// lib/matcher.js — scoring and GLOBAL assignment of control units to profile fields.
//
// The old matcher walked a fixed priority list and took the first vocabulary entry whose
// regex matched. That is first-match-wins per element, with no notion of how good the
// match was and no notion that two elements might both claim the same field — which is
// exactly how "Current company name" ends up in the full-name box.
//
// Here, every (unit, field) pair gets a score from independent evidence, and then a single
// global pass assigns them under two constraints: one field per unit, and one unit per
// field (except explicitly repeatable education rows). A field is claimed by its
// best-scoring unit, not by whichever unit the DOM happened to reach first.
//
// Anything that stays close to a rival interpretation is marked AMBIGUOUS rather than
// filled: the panel shows it, the user picks. Not filling a field costs one click; filling
// it wrong costs a corrected application.
//
// Shared via globalThis.JA.
(function () {
  "use strict";
  const JA = (globalThis.JA = globalThis.JA || {});
  const U = JA.Util;
  const S = JA.Schema;

  // Score thresholds, in "evidence units" (a perfect label match on a perfect label source
  // is 1.0; autocomplete and ATS name hints can exceed that).
  const MIN_PROPOSE = 0.50;   // below this the unit is simply left alone
  const CONFIDENT = 0.82;     // at/above this a proposal is auto-checked in the panel
  const AMBIGUITY_DELTA = 0.08; // two fields this close = ask the user

  // Name/id tokens too generic to identify a field on their own; they count only when they
  // are the ENTIRE name attribute (`name="name"` on Lever's full-name input).
  const GENERIC_NAME_TOKENS = new Set([
    "name", "title", "value", "type", "id", "code", "url", "text", "first", "last",
    "source", "org", "company", "country", "state", "city", "mail", "cv", "gpa",
    "grade", "degree", "school", "major", "phone", "region", "address", "date", "year",
  ]);

  // Known HTML autocomplete tokens we act on. Anything else is ignored rather than guessed.
  const AUTOCOMPLETE_TOKENS = new Set([
    "given-name", "family-name", "name", "additional-name", "nickname", "email", "tel",
    "tel-national", "tel-country-code", "street-address", "address-line1",
    "address-level1", "address-level2", "postal-code", "country", "country-name",
    "organization", "organization-title", "url", "bday",
  ]);

  // ---- per-unit evidence --------------------------------------------------

  function nameEvidenceSets(el) {
    const raw = [el.getAttribute("name") || "", el.id || ""].filter(Boolean);
    const full = new Set();
    const pairs = new Set();
    const singles = new Set();
    for (const r of raw) {
      const spaced = String(r)
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/[^A-Za-z0-9]+/g, " ")
        .toLowerCase()
        .trim();
      const toks = spaced.split(/\s+/).filter((t) => t && !/^\d+$/.test(t));
      if (!toks.length) continue;
      full.add(toks.join(""));
      for (const t of toks) singles.add(t);
      for (let i = 0; i + 1 < toks.length; i++) pairs.add(toks[i] + toks[i + 1]);
    }
    return { full, pairs, singles };
  }

  function autocompleteToken(el) {
    const ac = (el.getAttribute("autocomplete") || "").toLowerCase().trim();
    if (!ac || ac === "off" || ac === "on") return null;
    const parts = ac.split(/\s+/);
    for (let i = parts.length - 1; i >= 0; i--) if (AUTOCOMPLETE_TOKENS.has(parts[i])) return parts[i];
    return null;
  }

  // Everything the scorer needs about one control unit, computed once.
  function describe(unit, adapter) {
    const el = unit.primary;
    const isForeign = (e) => JA.Widgets.isFillable(e);
    const labels = JA.Labels.labelCandidates(unit, isForeign);
    const info = {
      unit,
      id: unit.id,
      el,
      kind: unit.kind,
      caps: unit.capabilities,
      labels,
      label: labels.length ? labels[0].text : "",
      labelSource: labels.length ? labels[0].source : "",
      context: JA.Labels.groupContext(unit, isForeign),
      required: JA.Labels.isRequired(unit),
      autocomplete: autocompleteToken(el),
      names: nameEvidenceSets(el),
      adapterField: null,
    };
    if (adapter && typeof adapter.hint === "function") {
      try { info.adapterField = adapter.hint(el, unit, info) || null; } catch (_) {}
    }
    return info;
  }

  // ---- scoring ------------------------------------------------------------

  // How much of the label the matched phrase actually explains. A label with leftover
  // content words is a more specific question than the field it nearly matched.
  function specificity(nLabel, matchedText, field, extraAllowed) {
    const st = S.STRICTNESS[field.strict] || S.STRICTNESS.medium;
    const vetoAt = field.vetoAt == null ? st.veto : field.vetoAt;
    const allowed = new Set(S.FILLER);
    for (const t of U.tokens(matchedText)) allowed.add(t);
    for (const t of field.allow) allowed.add(t);
    if (extraAllowed) for (const t of extraAllowed) allowed.add(t);
    let extras = 0;
    for (const t of U.tokens(nLabel)) {
      if (allowed.has(t)) continue;
      if (t.length < 2) continue;
      if (/^\d+$/.test(t)) continue;
      extras++;
    }
    if (extras >= vetoAt) return null;
    return Math.max(0.35, 1 - extras * st.per);
  }

  function nameScore(field, names) {
    if (!field.nameTokens.length) return 0;
    let best = 0;
    for (const tok of field.nameTokens) {
      if (names.full.has(tok)) best = Math.max(best, 1.2);
      else if (GENERIC_NAME_TOKENS.has(tok)) continue; // generic tokens need a full-name match
      else if (names.pairs.has(tok)) best = Math.max(best, 1.08);
      else if (names.singles.has(tok)) best = Math.max(best, 0.85);
    }
    return best;
  }

  // Returns { score, via, detail } or null.
  function score(info, field) {
    // A field can only go into a widget that can hold it.
    if (!field.accepts.some((a) => info.caps.includes(a))) return null;

    // The ATS adapter's structural knowledge outranks everything else.
    if (info.adapterField) return info.adapterField === field.id
      ? { score: 1.5, via: "ats", detail: "ATS field name" }
      : null;

    let best = null;
    const take = (s, via, detail) => {
      if (s > 0 && (!best || s > best.score)) best = { score: s, via, detail };
    };

    // Evidence 1 — the HTML autocomplete token. Spec-defined, so near-proof.
    if (info.autocomplete && field.autocomplete.includes(info.autocomplete)) {
      take(1.3, "autocomplete", `autocomplete="${info.autocomplete}"`);
    }

    // Evidence 2 — the ATS's own field name leaking into name/id.
    const ns = nameScore(field, info.names);
    if (ns) take(ns, "name", info.el.getAttribute("name") || info.el.id);

    // Evidence 3 — the visible question text, scored per label source.
    // Countries named in the question are legitimate content for eligibility questions.
    const extraAllowed = field.answerType === "boolean"
      ? U.tokens(JA.Answers.countriesIn(info.label).map((c) => JA.Answers.COUNTRY_LABEL[c] || c).join(" "))
      : null;

    for (const cand of info.labels) {
      const n = U.norm(cand.text);
      if (!n) continue;
      const vetoed = field.forbid.some((re) => re.test(n));
      if (vetoed) {
        // A disqualifier on a strong label source rules the field out entirely; on a weak
        // one (placeholder, humanized name) it only discards that one candidate.
        if (cand.weight >= 0.85) return null;
        continue;
      }
      for (const [re, w] of field.patterns) {
        const m = re.exec(n);
        if (!m) continue;
        const spec = specificity(n, m[0] || cand.text, field, extraAllowed);
        if (spec == null) continue; // too much unexplained text — this is a custom question
        take(cand.weight * w * spec, "label", cand.text);
      }
    }
    return best;
  }

  // ---- context rules ------------------------------------------------------

  // Deliberately not a bare /\bcode\b/ — that matched an Ashby essay question about
  // decoding a string and turned a textarea into the phone country code.
  const COUNTRYISH = /\bcountry\b|\bdial(?:ing)? code\b|\bcalling code\b|\bphone code\b|\bisd code\b/;

  // A question whose relevance depends on another answer we did not supply.
  const CONDITIONAL = /\bif (?:you |your |yes|no\b|not\b|applicable|so\b|selected|answered|the answer)/;

  // A "Country" dropdown that lives in the same widget as a phone input is a DIAL CODE,
  // not the candidate's country of residence. Greenhouse labels its dial-code react-select
  // exactly "Country", so without this rule the candidate's country lands in the phone
  // widget and the real phone country code is never set.
  function applyPhoneWidgetRule(infos) {
    const phones = infos.filter((i) =>
      i.kind === "tel" || /\bphone\b|\bmobile\b|\btelephone\b/.test(U.norm(i.label)));
    for (const ph of phones) {
      // Walk up rather than using closest(): Greenhouse nests the tel input in
      // `div.phone-input__phone`, which matches a phone-ish selector but holds ONLY the
      // number — the country dropdown lives one level further up in `fieldset.phone-input`.
      //
      // The widget must be TIGHT: exactly the phone control and one country-ish control and
      // nothing else. A loose ancestor walk finds a "Country" field several fields away
      // (BambooHR puts phone and country in the same address block) and hijacks it into the
      // phone's dial code.
      let widget = null;
      let node = ph.el.parentElement;
      for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
        const tag = node.tagName.toLowerCase();
        if (tag === "form" || tag === "body") break;
        const inside = infos.filter((o) => node.contains(o.el));
        if (inside.length > 2) break; // grown past a single phone widget
        if (inside.length === 2 && inside.some((o) => o !== ph && COUNTRYISH.test(U.norm(o.label)))) {
          widget = node;
          break;
        }
      }
      if (!widget) continue;
      for (const other of infos) {
        if (other === ph) continue;
        if (!widget.contains(other.el)) continue;
        if (!COUNTRYISH.test(U.norm(other.label))) continue;
        other.forceField = "phoneCountryCode";
        other.forceReason = "sits inside the phone widget";
      }
      // intl-tel-input derives the country from a +-prefixed number and syncs its own
      // dropdown, so the tel input takes the full international number and the dial-code
      // control is left alone — driving both fights the widget.
      if (ph.el.closest(".iti, [class*='intl-tel' i], fieldset.phone-input")) {
        ph.phoneE164 = true;
        for (const other of infos) {
          if (other.forceField === "phoneCountryCode" && widget.contains(other.el)) {
            other.forceField = null;
            other.suppress = "the phone widget sets this itself from the full number";
          }
        }
      }
    }
  }

  // ---- planning -----------------------------------------------------------

  // infos -> { proposals[], ambiguous[], unmatched[] }
  //   proposal = { info, field, score, via, detail, confident, rowIndex }
  function plan(infos, adapter) {
    applyPhoneWidgetRule(infos);
    if (adapter && typeof adapter.contextRules === "function") {
      try { adapter.contextRules(infos); } catch (_) {}
    }

    const triples = [];
    const runnerUp = new Map(); // info.id -> second-best score, for ambiguity detection

    for (const info of infos) {
      if (info.suppress) continue; // a sibling widget owns this control
      if (info.forceField) {
        const f = S.get(info.forceField);
        if (f && f.accepts.some((a) => info.caps.includes(a))) {
          triples.push({ info, field: f, score: 1.45, via: "context", detail: info.forceReason });
          continue;
        }
      }
      const scored = [];
      for (const field of S.FIELDS) {
        const s = score(info, field);
        if (s && s.score >= MIN_PROPOSE) scored.push({ info, field, ...s });
      }
      scored.sort((a, b) => b.score - a.score);
      if (scored.length > 1) runnerUp.set(info.id, scored[1]);
      for (const t of scored) triples.push(t);
    }

    triples.sort((a, b) => b.score - a.score);

    const proposals = [];
    const ambiguous = [];
    const unitTaken = new Set();
    const fieldCount = new Map();

    for (const t of triples) {
      if (unitTaken.has(t.info.id)) continue;
      const used = fieldCount.get(t.field.id) || 0;
      // One unit per field, except education rows (`repeatable`) and yes/no answers
      // (`multi`) — a form legitimately asks about sponsorship twice, phrased two ways,
      // and each phrasing is resolved on its own.
      if (used > 0 && !t.field.repeatable && !t.field.multi) continue;
      unitTaken.add(t.info.id);
      fieldCount.set(t.field.id, used + 1);

      const rival = runnerUp.get(t.info.id);
      const isAmbiguous = !!(rival && rival.field.id !== t.field.id &&
        t.score - rival.score < AMBIGUITY_DELTA && t.via === "label");

      // "If you answered no to the above question, are you open to relocating?" really is
      // a relocation question, but whether it should be answered at all depends on an
      // answer we did not give. Propose it, never pre-tick it.
      const conditional = CONDITIONAL.test(U.norm(t.info.label));

      const proposal = {
        info: t.info,
        field: t.field,
        score: t.score,
        via: t.via,
        detail: t.detail,
        confident: t.score >= CONFIDENT && !isAmbiguous && !conditional,
        ambiguous: isAmbiguous,
        conditional,
        rival: isAmbiguous ? rival.field : null,
      };
      proposals.push(proposal);
      if (isAmbiguous) ambiguous.push(proposal);
    }

    // Repeatable fields (education rows) map to profile rows by DOCUMENT order, not by
    // score order — "School / Degree / Discipline" row 2 must read profile.education[1].
    const byField = new Map();
    for (const pr of proposals) {
      if (!pr.field.repeatable) continue;
      if (!byField.has(pr.field.id)) byField.set(pr.field.id, []);
      byField.get(pr.field.id).push(pr);
    }
    const order = new Map(infos.map((i, idx) => [i.id, idx]));
    for (const list of byField.values()) {
      list.sort((a, b) => order.get(a.info.id) - order.get(b.info.id));
      list.forEach((pr, i) => { pr.rowIndex = i; });
    }

    const proposed = new Set(proposals.map((p) => p.info.id));
    const unmatched = infos.filter((i) => !proposed.has(i.id) && !i.suppress);

    return { proposals, ambiguous, unmatched };
  }

  JA.Matcher = {
    describe, score, plan, specificity, nameEvidenceSets, autocompleteToken,
    MIN_PROPOSE, CONFIDENT, AMBIGUITY_DELTA,
  };
})();
