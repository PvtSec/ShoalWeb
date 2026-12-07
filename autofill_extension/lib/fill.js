// lib/fill.js — execute one planned fill, then PROVE it happened.
//
// The old version reported success whenever it had typed something. On a react-select that
// is actively misleading: typing "India" into a combobox and never picking an option
// leaves a box that looks filled, submits empty, and fails validation — the user then has
// to find and fix it, which is worse than never touching it.
//
// Here every write is followed by reading the widget's effective value back and comparing
// it to what was intended. Three outcomes, and only the first counts as filled:
//
//   filled    — verified: the widget now shows the intended answer.
//   needs-you — we could not answer it safely (ambiguous options, no matching option, the
//               widget rejected free text). Anything we typed is REVERTED so the field is
//               left exactly as we found it, with the reason shown in the panel.
//   failed    — the write threw or the widget refused every strategy.
//
// Shared via globalThis.JA.
(function () {
  "use strict";
  const JA = (globalThis.JA = globalThis.JA || {});
  const U = JA.Util;
  const W = JA.Widgets;
  const A = JA.Answers;

  const MARK_ATTR = "data-ja-mark";

  function mark(unit, status) {
    for (const el of unit.els) {
      const target = el.type === "file" || !U.isVisible(el)
        ? (unit.container || el)
        : el;
      target.classList.remove("ja-ok", "ja-warn", "ja-fail");
      target.classList.add(status === "filled" ? "ja-ok" : status === "failed" ? "ja-fail" : "ja-warn");
      target.setAttribute(MARK_ATTR, status);
    }
  }

  function clearMarks() {
    for (const el of document.querySelectorAll("[" + MARK_ATTR + "]")) {
      el.classList.remove("ja-ok", "ja-warn", "ja-fail");
      el.removeAttribute(MARK_ATTR);
    }
  }

  // Did the widget end up holding what we meant? Lenient on both sides because a
  // react-select renders "India (+91)" for the option "India", and a masked phone input
  // reformats what it was given.
  function matchesExpected(got, expected) {
    const g = U.norm(got), e = U.norm(expected);
    if (!e) return !g;
    if (!g) return false;
    if (g === e) return true;
    if (g.includes(e) || e.includes(g)) return true;
    // Digit-only comparison rescues reformatted phone numbers ("+91 98765 43210").
    const gd = g.replace(/\D/g, ""), ed = e.replace(/\D/g, "");
    if (ed.length >= 6 && gd === ed) return true;
    return false;
  }

  function verify(unit, expected) {
    return matchesExpected(W.readValue(unit), expected);
  }

  const ok = (unit, message, value) => { mark(unit, "filled"); return { status: "filled", message, value }; };
  const needsYou = (unit, message) => { mark(unit, "needs-you"); return { status: "needs-you", message }; };
  const failed = (unit, message) => { mark(unit, "failed"); return { status: "failed", message }; };

  // ---- choice-shaped answers ---------------------------------------------

  // Gather the options a widget offers. Searchable comboboxes with huge lists (countries,
  // schools) only render a slice until filtered, so type the query and re-read.
  async function gatherOptions(unit, queries) {
    let options = await W.listOptions(unit);
    if (unit.kind !== "combobox") return { options, filtered: false };
    if (options.length && options.length <= 200) return { options, filtered: false };
    for (const q of queries) {
      if (!q) continue;
      const filtered = await W.filterOptions(unit, q);
      if (filtered.length) return { options: filtered, filtered: true, query: q };
    }
    return { options, filtered: false };
  }

  async function commit(unit, option, label) {
    const done = await W.choose(unit, option);
    await U.sleep(90);
    if (done && verify(unit, option.text)) {
      W.closePopup(unit);
      return ok(unit, `${label} → “${option.text}”`, option.text);
    }
    // One retry: some widgets need the popup reopened after a rejected first click.
    W.closePopup(unit);
    await U.sleep(60);
    const again = await W.listOptions(unit);
    const same = again.find((o) => U.norm(o.text) === U.norm(option.text));
    if (same && (await W.choose(unit, same))) {
      await U.sleep(90);
      if (verify(unit, same.text)) {
        W.closePopup(unit);
        return ok(unit, `${label} → “${same.text}”`, same.text);
      }
    }
    W.closePopup(unit);
    return failed(unit, `the “${option.text}” option would not stay selected — set it yourself`);
  }

  async function fillBoolean(unit, answer) {
    const want = U.norm(answer.value) === "yes" ? "yes" : "no";

    // A lone checkbox is a yes/no in disguise: ticking it means yes, leaving it means no.
    if (unit.kind === "checkbox") {
      if (want === "no") return needsYou(unit, "answer is “no” — left unticked, which is what “no” means here");
      const done = await W.choose(unit, { el: unit.primary, text: "checked" });
      return done && unit.primary.checked
        ? ok(unit, "ticked (answer: yes)", "yes")
        : failed(unit, "the checkbox would not tick");
    }

    const { options } = await gatherOptions(unit, [want]);
    if (!options.length) { W.closePopup(unit); return needsYou(unit, "no options could be read from this control"); }

    const pick = A.pickBoolean(options, want);
    if (!pick.ok) { W.closePopup(unit); return needsYou(unit, pick.reason); }
    return commit(unit, pick.option, `answer “${want}”`);
  }

  async function fillChoice(unit, answer, field) {
    const queries = (answer.queries && answer.queries.length ? answer.queries : [answer.value]).filter(Boolean);
    const { options } = await gatherOptions(unit, queries);
    if (!options.length) {
      // Nothing to choose from — if the widget also takes free text, fall back to typing.
      if (unit.capabilities.includes("text")) return fillText(unit, answer);
      W.closePopup(unit);
      return needsYou(unit, "no options could be read from this control");
    }

    // Numeric fields whose options are ranges ("3-5 years") need containment, not text
    // similarity: 6 belongs in "5-10", and matches "5-10" no better than "6-8" textually.
    if (field && field.answerType === "number") {
      const r = A.pickNumericRange(options, answer.value);
      if (r.ok) return commit(unit, r.option, `${answer.value}`);
      const exact = options.find((o) => U.norm(o.text) === U.norm(answer.value));
      if (exact) return commit(unit, exact, `${answer.value}`);
      W.closePopup(unit);
      return needsYou(unit, r.reason);
    }

    // Indexed rather than indexOf(): the query list can contain duplicates (a dial code
    // with and without its "+"), and indexOf would then never reach the last-attempt branch.
    let lastReason = `nothing on this form matches “${answer.value}”`;
    for (let i = 0; i < queries.length; i++) {
      const pick = A.pickChoice(options, queries[i], { intent: answer.intent, synonyms: answer.synonyms });
      if (pick.ok) return commit(unit, pick.option, `“${queries[i]}”`);
      lastReason = pick.reason;
    }
    W.closePopup(unit);
    // A searchable combobox that also takes free text can still be filled by typing.
    if (unit.capabilities.includes("text") && field && !field.accepts.every((a) => a === "choice")) {
      return fillText(unit, answer);
    }
    return needsYou(unit, lastReason);
  }

  // ---- text-shaped answers ------------------------------------------------

  async function fillText(unit, answer) {
    const value = String(answer.value || "");
    if (!value) return needsYou(unit, "nothing to fill");

    // A combobox given free text is really a typeahead: type, then take the option the
    // list narrows to. Committing an option is what makes the value stick.
    if (unit.kind === "combobox" || unit.kind === "listbutton") {
      const options = await W.filterOptions(unit, value);
      if (options.length) {
        const pick = A.pickChoice(options, value, { synonyms: answer.synonyms });
        if (pick.ok) return commit(unit, pick.option, `“${value}”`);
        // Exact typed text with no matching option: many location boxes accept it as-is.
        const first = options.find((o) => U.norm(o.text).startsWith(U.norm(value)));
        if (first) return commit(unit, first, `“${value}”`);
      }
      W.closePopup(unit);
      W.blur(unit);
      await U.sleep(120);
      if (verify(unit, value)) return ok(unit, `typed “${value}”`, value);
      W.clearText(unit); // leave the field exactly as we found it
      return needsYou(unit, `this dropdown offers no entry for “${value}” — pick one yourself`);
    }

    await W.setText(unit, value);
    W.blur(unit);
    await U.sleep(60);
    if (verify(unit, value)) return ok(unit, `“${truncate(value)}”`, value);

    // Retry once: controlled inputs sometimes discard the first programmatic write.
    await W.setText(unit, value);
    W.blur(unit);
    await U.sleep(90);
    if (verify(unit, value)) return ok(unit, `“${truncate(value)}”`, value);
    return failed(unit, "the field rejected the value — enter it yourself");
  }

  function truncate(s) { return s.length > 48 ? s.slice(0, 45) + "…" : s; }

  // ---- files --------------------------------------------------------------

  async function fillFile(unit, file) {
    if (!file) return needsYou(unit, "no resume file stored");
    if (!W.setFile(unit, file)) return failed(unit, "the browser refused to attach the file");
    await U.sleep(200);
    const got = unit.primary.files;
    if (got && got.length && got[0].name === file.name) return ok(unit, `attached ${file.name}`, file.name);
    return failed(unit, "the upload control did not accept the file");
  }

  // ---- entry point --------------------------------------------------------

  // proposal: from JA.Matcher.plan(); answer: from JA.Profile.resolve().
  async function execute(proposal, answer, extras) {
    const unit = proposal.info.unit;
    const field = proposal.field;
    try {
      if (!answer || !answer.ok) return needsYou(unit, (answer && answer.note) || "no value in your profile");
      if (answer.kind === "file") return fillFile(unit, extras && extras.file);
      if (answer.kind === "boolean") {
        if (unit.capabilities.includes("choice") || unit.kind === "checkbox") return fillBoolean(unit, answer);
        return fillText(unit, { ok: true, value: answer.value === "yes" ? "Yes" : "No" });
      }
      // A numeric field (years of experience, salary) is usually a <select> of ranges ("3-5
      // years"). profile.resolve labels such answers kind:"text" because the field also
      // accepts free text, so without this guard fillText would type "6" into a select and
      // fail. When the control actually offers choice, route numeric answers through
      // fillChoice, where pickNumericRange maps the value onto the right range option.
      const numericOnChoice =
        field && field.answerType === "number" && unit.capabilities.includes("choice");
      if ((answer.kind === "choice" || numericOnChoice) && unit.capabilities.includes("choice"))
        return fillChoice(unit, answer, field);
      return fillText(unit, answer);
    } catch (err) {
      try { W.closePopup(unit); } catch (_) {}
      return failed(unit, "unexpected error: " + (err && err.message ? err.message : String(err)));
    }
  }

  JA.Fill = { execute, verify, matchesExpected, mark, clearMarks, MARK_ATTR };
})();
