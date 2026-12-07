// content.js — the review panel.
//
// Nothing is written to the page until you press Fill, and the panel exists so that what
// gets written is never a surprise: every row shows the form's own question, the exact
// value that will go into it, why the extension believes they match, and a confidence
// badge. Low-confidence and ambiguous rows arrive UNCHECKED, and each row's field mapping
// can be corrected from a dropdown before anything is filled — fixing a mapping here costs
// one click, fixing a wrongly submitted application costs a lot more.
//
// After filling, each row reports what actually happened, verified against the widget:
// filled, needs-you (with the reason, and nothing written), or failed.
//
// This extension never submits. There is no code path that calls form.submit() or clicks a
// submit button.
(function () {
  "use strict";
  if (globalThis.JA_CONTENT_MOUNTED) return;
  globalThis.JA_CONTENT_MOUNTED = true;

  const JA = globalThis.JA;
  const REQUIRED = ["Util", "Labels", "Schema", "Answers", "Widgets", "Matcher", "Profile", "Ats", "Fill", "Storage", "Settings"];
  if (!JA || REQUIRED.some((m) => !JA[m])) {
    console.warn("[job-autofill] not starting — missing module(s):",
      REQUIRED.filter((m) => !JA || !JA[m]).join(", "));
    return;
  }
  const U = JA.Util;
  const W = JA.Widgets;

  const ROOT_ID = "ja-autofill-root";
  const CHIP_ID = "ja-autofill-chip";
  const SETTINGS_ID = "ja-settings-root";

  const atsId = JA.Ats.detect(location.hostname) || "generic";
  const adapter = JA.Ats.adapterFor(atsId);

  // A synthetic field for answers the user taught the extension themselves.
  const TAUGHT = {
    id: "__taught", label: "Your saved answer", group: "taught",
    accepts: ["text", "longtext", "choice"], answerType: "auto",
    autocomplete: [], nameTokens: [], patterns: [], forbid: [], allow: [], strict: "low",
  };

  let state = {
    profile: null,
    resumeChoice: null,
    rows: [],        // { proposal, answer, checked, status, message, skipReason }
    unanswered: [],  // { info } — questions we will not guess at
    infos: [],
    hidden: false,
    filling: false,
  };

  // Decisions the user has made about a row, kept across re-scans. An ATS that renders its
  // form in stages (or re-renders on every keystroke) rebuilds the DOM underneath us, so
  // row objects are disposable — these are not.
  const memory = new Map(); // rowKey -> { checked, fieldId, status, message }

  function rowKey(info) {
    return [info.kind, info.el.getAttribute("name") || "", info.el.id || "", info.label].join("|");
  }

  function remember(row) {
    memory.set(rowKey(row.proposal.info), {
      checked: row.checked,
      fieldId: row.proposal.via === "you" ? row.proposal.field.id : null,
      status: row.status,
      message: row.message,
    });
  }

  // Is this control part of OUR interface rather than the page's form? The test must cross
  // shadow boundaries (see U.isInside): the panel and the settings overlay both live in
  // shadow roots that the discovery walk pierces, so without this the panel scans itself —
  // its own "change field" dropdowns become phantom fields, and the settings overlay's
  // "Dial code" box registers as a phone country code, silently stripping the +91 off the
  // number being filled into the real form.
  const isOurs = (el) => U.isInside(el, [ROOT_ID, SETTINGS_ID, CHIP_ID]);

  // ---- scan ---------------------------------------------------------------

  function scan() {
    const units = W.discover(document, isOurs);
    const infos = units.map((u) => JA.Matcher.describe(u, adapter));
    const { proposals, unmatched } = JA.Matcher.plan(infos, adapter);

    state.infos = infos;
    state.resumeChoice = JA.Profile.selectResume(state.profile, adapter.jobTitle(document));

    // The resume upload is often an unlabelled file input behind a styled button; propose
    // it explicitly when the matcher did not reach it.
    if (!proposals.some((p) => p.field.id === "resume")) {
      const el = adapter.resumeInput(document);
      const info = el && infos.find((i) => i.el === el);
      if (info && !proposals.some((p) => p.info === info)) {
        proposals.push({
          info, field: JA.Schema.get("resume"), score: 1, via: "ats",
          detail: "the form's resume upload control", confident: true, ambiguous: false,
        });
      }
    }

    const ctx = {
      hasCountryCodeUnit: proposals.some((p) => p.field.id === "phoneCountryCode"),
      resumeChoice: state.resumeChoice,
    };

    state.rows = proposals.map((proposal) => {
      const remembered = memory.get(rowKey(proposal.info));
      // A mapping the user corrected last time wins over whatever the matcher picked now.
      if (remembered && remembered.fieldId && remembered.fieldId !== proposal.field.id) {
        const f = JA.Schema.get(remembered.fieldId);
        if (f) proposal = Object.assign({}, proposal, { field: f, via: "you", confident: true, ambiguous: false, rival: null });
      }
      let answer = JA.Profile.resolve(state.profile, proposal, ctx);
      // A taught answer rescues a field the matcher proposed but the profile cannot answer
      // (e.g. "How did you hear about us?" proposed as referralSource but with no value) —
      // otherwise the answerBook only runs on fully-unmatched fields and these slip through.
      if (!answer.ok) {
        const taught = JA.Profile.fromAnswerBook(proposal.info, (state.profile && state.profile.answerBook) || []);
        if (taught) answer = taught;
      }
      const existing = U.norm(W.readValue(proposal.info.unit));
      const prefilled = !!existing && proposal.field.id !== "resume";
      // An `assumed` answer is one where a work-eligibility question named no country and
      // we fell back to the profile default. That is exactly the answer worth a human
      // glance, so it is proposed but never pre-ticked.
      const auto = !!(answer.ok && proposal.confident && !prefilled && !answer.assumed);
      return {
        proposal, answer, ctx, prefilled,
        checked: remembered && remembered.checked != null ? remembered.checked : auto,
        status: (remembered && remembered.status) || null,
        message: (remembered && remembered.message) || "",
      };
    });

    // Everything else: apply the user's own answer-book rules, and list what is left.
    const rules = (state.profile && state.profile.answerBook) || [];
    state.unanswered = [];
    for (const info of unmatched) {
      if (info.kind === "file") continue; // never auto-attach files we did not identify
      const question = info.label || info.context;
      if (!question) continue;
      const rule = JA.Answers.matchAnswerBook(question, rules);
      if (rule) {
        state.rows.push({
          proposal: { info, field: TAUGHT, score: 1, via: "taught", detail: rule.pattern, confident: true },
          answer: taughtAnswer(info, rule.answer),
          ctx, prefilled: !!U.norm(W.readValue(info.unit)),
          checked: !U.norm(W.readValue(info.unit)),
          status: null, message: "",
        });
        continue;
      }
      if (info.kind === "checkbox") continue; // consent boxes are yours to tick
      state.unanswered.push({ info, draft: "" });
    }
  }

  function taughtAnswer(info, text) {
    const v = String(text == null ? "" : text).trim();
    if (!v) return { ok: false, kind: "text", value: "", note: "your rule has no answer" };
    const canChoose = info.caps.includes("choice");
    const n = U.norm(v);
    if (canChoose && (n === "yes" || n === "no")) return { ok: true, kind: "boolean", value: n, note: "your saved answer" };
    return { ok: true, kind: canChoose ? "choice" : "text", value: v, note: "your saved answer" };
  }

  // ---- panel --------------------------------------------------------------

  function ensureRoot() {
    let host = document.getElementById(ROOT_ID);
    if (host) return host.shadowRoot;
    host = document.createElement("div");
    host.id = ROOT_ID;
    (document.documentElement || document.body).appendChild(host);
    const shadow = host.attachShadow({ mode: "open" });
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = chrome.runtime.getURL("panel.css");
    shadow.appendChild(link);
    return shadow;
  }

  function el(tag, opts, ...kids) {
    const n = document.createElement(tag);
    if (opts) {
      if (opts.cls) n.className = opts.cls;
      if (opts.text != null) n.textContent = opts.text;
      if (opts.title) n.title = opts.title;
      if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) n.setAttribute(k, v);
      if (opts.on) for (const [k, fn] of Object.entries(opts.on)) n.addEventListener(k, fn);
    }
    for (const k of kids) if (k) n.appendChild(k);
    return n;
  }

  function render() {
    const shadow = ensureRoot();
    for (const node of Array.from(shadow.children)) if (node.tagName !== "LINK") node.remove();
    shadow.appendChild(el("div", { cls: "card" }, header(), body()));
  }

  function header() {
    const who = state.profile
      ? [state.profile.firstName, state.profile.lastName].filter(Boolean).join(" ") || "your profile"
      : "no profile";
    return el("div", { cls: "head" },
      el("span", { cls: "title", text: "Autofill" }),
      el("span", { cls: "tag", text: atsId }),
      el("span", { cls: "who", text: who }),
      el("span", { cls: "spacer" }),
      el("button", { cls: "x", text: "×", title: "Hide the panel", on: { click: hidePanel } })
    );
  }

  function body() {
    const p = state.profile;
    if (!p || !(p.firstName || p.lastName || p.email)) {
      return el("div", { cls: "body" },
        el("div", { cls: "empty", text: "Your profile is empty." }),
        el("div", { cls: "hint", text: "Nothing can be autofilled until you fill it in." }),
        el("div", { cls: "actions" },
          el("button", { cls: "btn primary", text: "Set up your profile", on: { click: openSettings } }))
      );
    }
    const wrap = el("div", { cls: "body" });

    const fillable = state.rows.filter((r) => r.answer.ok);
    const missing = state.rows.filter((r) => !r.answer.ok);

    if (!fillable.length && !missing.length && !state.unanswered.length) {
      wrap.appendChild(el("div", { cls: "empty", text: "No form fields found on this page yet." }));
      wrap.appendChild(el("div", { cls: "hint", text: "If the form is still loading, press Re-scan." }));
    }

    if (fillable.length) {
      wrap.appendChild(sectionHead(`Will fill (${fillable.filter((r) => r.checked).length}/${fillable.length})`, () => {
        const anyOff = fillable.some((r) => !r.checked);
        fillable.forEach((r) => { r.checked = anyOff; });
        render();
      }));
      const list = el("div", { cls: "list" });
      for (const row of fillable) list.appendChild(rowView(row));
      wrap.appendChild(list);
    }

    if (state.unanswered.length) {
      wrap.appendChild(sectionHead(`Not answered (${state.unanswered.length})`));
      wrap.appendChild(el("div", { cls: "hint", text: "The extension will not guess at these. Answer one here and it remembers the question for every future application." }));
      const list = el("div", { cls: "list" });
      for (const item of state.unanswered) list.appendChild(teachView(item));
      wrap.appendChild(list);
    }

    if (missing.length) {
      const det = el("details", { cls: "missing" }, el("summary", { text: `Matched, but nothing in your profile (${missing.length})` }));
      const list = el("div", { cls: "list" });
      for (const row of missing) {
        list.appendChild(el("div", { cls: "item dim" },
          el("div", { cls: "item-top" }, el("span", { cls: "fname", text: row.proposal.field.label })),
          el("div", { cls: "q", text: row.proposal.info.label || "(no label)" }),
          el("div", { cls: "note", text: row.answer.note })
        ));
      }
      det.appendChild(list);
      wrap.appendChild(det);
    }

    wrap.appendChild(el("div", { cls: "actions" },
      el("button", { cls: "btn primary", text: "Fill checked", on: { click: doFill } }),
      el("button", { cls: "btn", text: "Re-scan", on: { click: () => { JA.Fill.clearMarks(); memory.clear(); lastSignature = ""; load(); } } }),
      el("button", { cls: "btn", text: "Copy field report", title: "Copy every field's label, type and match to the clipboard", on: { click: copyReport } })
    ));
    wrap.appendChild(el("div", { cls: "actions" },
      el("button", { cls: "btn", text: "Edit profile", title: "Open your profile over this page", on: { click: openSettings } })
    ));
    wrap.appendChild(el("div", { cls: "foot", text: "Reviewed by you · verified after filling · never submits" }));
    return wrap;
  }

  function sectionHead(text, onToggle) {
    const h = el("div", { cls: "sec" }, el("span", { text }));
    if (onToggle) h.appendChild(el("button", { cls: "link", text: "toggle all", on: { click: onToggle } }));
    return h;
  }

  function badge(row) {
    if (row.status === "filled") return el("span", { cls: "badge ok", text: "filled" });
    if (row.status === "needs-you") return el("span", { cls: "badge warn", text: "over to you" });
    if (row.status === "failed") return el("span", { cls: "badge fail", text: "failed" });
    if (row.prefilled) return el("span", { cls: "badge warn", text: "already has a value" });
    if (row.proposal.ambiguous) return el("span", { cls: "badge warn", text: "ambiguous" });
    if (row.answer.assumed) return el("span", { cls: "badge warn", text: "assumed" });
    if (!row.proposal.confident) return el("span", { cls: "badge warn", text: "unsure" });
    return el("span", { cls: "badge ok", text: "confident" });
  }

  function rowView(row) {
    const p = row.proposal;
    const cb = el("input", { attrs: { type: "checkbox" } });
    cb.checked = row.checked;
    cb.addEventListener("change", () => { row.checked = cb.checked; remember(row); });

    const top = el("div", { cls: "item-top" }, cb, el("span", { cls: "fname", text: p.field.label }), badge(row));

    const item = el("div", { cls: "item" + (row.status ? " s-" + row.status : "") }, top);
    item.appendChild(el("div", { cls: "q", text: p.info.label || "(no visible label)", title: p.info.label }));

    const val = el("div", { cls: "v" });
    val.textContent = row.answer.value || "";
    val.title = row.answer.value || "";
    item.appendChild(val);

    const notes = [];
    if (row.answer.note) notes.push(row.answer.note);
    if (p.ambiguous && p.rival) notes.push(`could also be “${p.rival.label}”`);
    if (row.prefilled) notes.push("the form already has a value here");
    if (p.via) notes.push(`matched on ${p.via}`);
    if (notes.length) item.appendChild(el("div", { cls: "note", text: notes.join(" · ") }));
    if (row.message) item.appendChild(el("div", { cls: "msg", text: row.message }));

    // Let the user correct the mapping before anything is written. A confident row gets a
    // quiet "change field" link instead of an always-visible dropdown — with 20+ rows the
    // dropdowns drown out the values you are actually there to check.
    if (p.field !== TAUGHT) {
      if (p.confident && !p.ambiguous) {
        const slot = el("div");
        slot.appendChild(el("button", {
          cls: "link small", text: "change field",
          on: { click: () => { slot.innerHTML = ""; slot.appendChild(remapControl(row)); } },
        }));
        item.appendChild(slot);
      } else {
        item.appendChild(remapControl(row));
      }
    }

    item.addEventListener("mouseenter", () => highlight(p.info.unit, true));
    item.addEventListener("mouseleave", () => highlight(p.info.unit, false));
    return item;
  }

  function remapControl(row) {
    const sel = el("select", { cls: "remap", title: "Change which profile field goes in this box" });
    sel.appendChild(el("option", { text: "— don't fill this —", attrs: { value: "" } }));
    for (const f of JA.Schema.FIELDS) {
      if (!f.accepts.some((a) => row.proposal.info.caps.includes(a))) continue;
      const o = el("option", { text: f.label, attrs: { value: f.id } });
      if (f.id === row.proposal.field.id) o.selected = true;
      sel.appendChild(o);
    }
    sel.addEventListener("change", () => {
      if (!sel.value) {
        row.checked = false;
        row.answer = { ok: false, value: "", note: "you chose to skip this" };
        remember(row);
        render();
        return;
      }
      row.proposal = Object.assign({}, row.proposal, {
        field: JA.Schema.get(sel.value), via: "you", detail: "you chose this mapping", confident: true, ambiguous: false, rival: null,
      });
      row.answer = JA.Profile.resolve(state.profile, row.proposal, row.ctx);
      row.checked = !!row.answer.ok;
      remember(row);
      render();
    });
    return sel;
  }

  function teachView(item) {
    const info = item.info;
    const box = el("div", { cls: "item teach" });
    box.appendChild(el("div", { cls: "q", text: info.label || "(no visible label)", title: info.label }));
    const meta = [info.kind, info.required ? "required" : "optional"].join(" · ");
    box.appendChild(el("div", { cls: "note", text: meta }));

    const rowEl = el("div", { cls: "teach-row" });
    let input;
    if (info.caps.includes("choice") && info.unit.kind !== "combobox" && info.unit.kind !== "listbutton") {
      // Native selects and radio groups expose their options without being opened, so we
      // can offer the form's real answers instead of asking the user to retype one.
      input = el("select", { cls: "teach-in" });
      input.appendChild(el("option", { text: "— choose —", attrs: { value: "" } }));
      for (const o of W.listOptionsSync ? W.listOptionsSync(info.unit) : []) {
        if (JA.Answers.isPlaceholderOption(o)) continue;
        input.appendChild(el("option", { text: o.text, attrs: { value: o.text } }));
      }
    } else {
      input = el("input", { cls: "teach-in", attrs: { type: "text", placeholder: "your answer (yes / no / text)" } });
    }
    rowEl.appendChild(input);
    rowEl.appendChild(el("button", {
      cls: "btn small", text: "Remember", title: "Save this answer and reuse it whenever this question appears",
      on: {
        click: async () => {
          const answer = String(input.value || "").trim();
          if (!answer) return;
          // "contains" requires every word of the captured question to be present, which
          // is as precise as an exact match but survives an ATS re-wording the decoration
          // around it. Editable afterwards in the config window.
          await JA.Storage.rememberAnswer(info.label, answer, { match: "contains" });
          await load();
        },
      },
    }));
    box.appendChild(rowEl);

    box.addEventListener("mouseenter", () => highlight(info.unit, true));
    box.addEventListener("mouseleave", () => highlight(info.unit, false));
    return box;
  }

  function highlight(unit, on) {
    for (const e of unit.els) {
      const target = U.isVisible(e) && e.type !== "file" ? e : (unit.container || e);
      target.classList.toggle("ja-hl", on);
    }
  }

  // ---- fill ---------------------------------------------------------------

  const IDENTITY = new Set(["firstName", "lastName", "fullName", "preferredName", "email", "phone", "phoneCountryCode", "location"]);

  // Uploading the resume first lets Ashby/Lever/Workable parse it and populate the identity
  // fields themselves; whatever they fill, we leave alone rather than overwrite.
  async function waitForAtsParse(rows, timeout) {
    const watch = rows.filter((r) => IDENTITY.has(r.proposal.field.id)).map((r) => r.proposal.info.unit);
    if (!watch.length) { await U.sleep(600); return; }
    const start = Date.now();
    while (Date.now() - start < timeout) {
      if (watch.some((u) => U.norm(W.readValue(u)))) return;
      await U.sleep(150);
    }
  }

  async function doFill() {
    if (!state.profile) return;
    const chosen = state.rows.filter((r) => r.checked && r.answer.ok);
    if (!chosen.length) { flash("Nothing is checked."); return; }
    if (state.filling) return;

    for (const r of chosen) { r.status = null; r.message = ""; }
    state.filling = true;
    flash(`Filling ${chosen.length} field${chosen.length === 1 ? "" : "s"}…`);

    const resumeRow = chosen.find((r) => r.proposal.field.id === "resume");
    const rest = chosen.filter((r) => r !== resumeRow);

    if (resumeRow) {
      const stored = state.resumeChoice && state.resumeChoice.resume
        ? await JA.Storage.getResumeBytes(state.resumeChoice.resume.id) : null;
      const file = JA.Storage.bytesToFile(stored);
      const res = await JA.Fill.execute(resumeRow.proposal, resumeRow.answer, { file });
      resumeRow.status = res.status;
      resumeRow.message = res.message;
      remember(resumeRow);
      if (res.status === "filled") await waitForAtsParse(rest, 3000);
    }

    for (const row of rest) {
      // If the ATS filled an identity field from the parsed resume, keep its value.
      if (IDENTITY.has(row.proposal.field.id) && U.norm(W.readValue(row.proposal.info.unit))) {
        row.status = "needs-you";
        row.message = "the ATS already filled this from your resume — left as is";
        JA.Fill.mark(row.proposal.info.unit, "needs-you");
        remember(row);
        continue;
      }
      const res = await JA.Fill.execute(row.proposal, row.answer, {});
      row.status = res.status;
      row.message = res.message;
      remember(row);
      await U.sleep(40);
    }

    state.filling = false;
    lastSignature = domSignature(); // filling changes the DOM; don't treat that as new work
    render();
    const n = (s) => state.rows.filter((r) => r.status === s).length;
    flash(`${n("filled")} filled · ${n("needs-you") + n("failed")} left for you. Review, then submit it yourself.`);
  }

  function flash(msg) {
    const shadow = ensureRoot();
    const card = shadow.querySelector(".card");
    if (!card) return;
    let bar = shadow.querySelector(".flash");
    if (!bar) { bar = el("div", { cls: "flash" }); card.appendChild(bar); }
    bar.textContent = msg;
    bar.classList.add("show");
    clearTimeout(flash._t);
    flash._t = setTimeout(() => bar.classList.remove("show"), 6000);
  }

  // ---- diagnostics --------------------------------------------------------

  // Everything the matcher saw, so an unhandled form can be diagnosed without guessing.
  function copyReport() {
    const byUnit = new Map(state.rows.map((r) => [r.proposal.info.id, r]));
    const data = state.infos.map((i) => {
      const row = byUnit.get(i.id);
      const out = {
        kind: i.kind,
        label: i.label,
        labelSource: i.labelSource,
        allLabels: i.labels.map((l) => `${l.source}: ${l.text}`),
        context: i.context,
        name: i.el.getAttribute("name") || "",
        id: i.el.id || "",
        autocomplete: i.autocomplete || "",
        required: i.required,
        matched: row ? row.proposal.field.id : null,
        score: row ? Number(row.proposal.score.toFixed(2)) : null,
        via: row ? row.proposal.via : null,
      };
      const opts = i.unit.kind === "select" || i.unit.kind === "radiogroup" || i.unit.kind === "checkgroup";
      if (opts) out.options = (W.listOptionsSync(i.unit) || []).map((o) => o.text);
      return out;
    });
    const text = JSON.stringify({ url: location.href, ats: atsId, fields: data }, null, 2);
    const done = () => flash(`Copied a report on ${data.length} field${data.length === 1 ? "" : "s"}.`);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    } else fallbackCopy(text, done);
  }

  function fallbackCopy(text, done) {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.cssText = "position:fixed;opacity:0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
      done();
    } catch (_) {
      flash("Copy failed — open DevTools and run: copy(JSON.stringify(JA.__report()))");
    }
  }

  // ---- lifecycle ----------------------------------------------------------

  function hidePanel() {
    state.hidden = true;
    const host = document.getElementById(ROOT_ID);
    if (host) host.remove();
    showChip();
  }

  function showChip() {
    if (document.getElementById(CHIP_ID)) return;
    const chip = document.createElement("button");
    chip.id = CHIP_ID;
    chip.textContent = "Autofill";
    chip.title = "Open the autofill panel";
    chip.addEventListener("click", async () => { chip.remove(); state.hidden = false; await load(); });
    (document.documentElement || document.body).appendChild(chip);
  }

  function hasControls() {
    return W.discover(document, isOurs).length > 0;
  }

  // A cheap fingerprint of every control on the page. Comparing this before doing the real
  // work is what makes continuous re-scanning affordable on a form that re-renders as you
  // type.
  function domSignature() {
    let n = 0, h = 0;
    for (const el of U.deepQueryAll(document, W.CONTROL_SELECTOR)) {
      if (isOurs(el)) continue;
      n++;
      const s = (el.getAttribute("name") || "") + "#" + (el.id || "") + ":" + (el.type || el.tagName);
      for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    }
    return n + ":" + h;
  }

  let loading = false;
  let lastSignature = "";
  async function load() {
    if (loading || state.hidden) return;
    loading = true;
    try {
      state.profile = await JA.Storage.getProfile();
      if (!hasControls()) return;
      lastSignature = domSignature();
      const shadow = document.getElementById(ROOT_ID) && ensureRoot();
      const body = shadow && shadow.querySelector(".body");
      const scrollTop = body ? body.scrollTop : 0;
      scan();
      render();
      if (scrollTop) {
        const next = ensureRoot().querySelector(".body");
        if (next) next.scrollTop = scrollTop;
      }
    } finally {
      loading = false;
    }
  }

  // Most ATSs build their form in stages — BambooHR and Workable render it only after the
  // "Apply" step, Ashby and Greenhouse hydrate it after load. The previous version scanned
  // once and then bailed out of the observer as soon as the panel existed, so whatever was
  // on screen at that instant (often just the resume dropzone) was all it ever saw.
  //
  // Now the observer runs for the life of the page and re-scans whenever the set of
  // controls actually changes. User decisions survive via `memory`, and re-scans are
  // suspended while a fill is in progress so nothing moves under it.
  let moTimer = null;
  const mo = new MutationObserver(() => {
    if (state.hidden || state.filling) return;
    clearTimeout(moTimer);
    moTimer = setTimeout(() => {
      if (state.hidden || state.filling || loading) return;
      if (document.getElementById(CHIP_ID)) return;
      if (domSignature() === lastSignature) return; // nothing we care about changed
      load();
    }, 400);
  });
  mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true,
    attributeFilter: ["id", "name", "type", "hidden", "aria-hidden", "disabled", "style", "class"] });

  // ---- settings overlay ---------------------------------------------------

  // The profile editor opens over the page you are applying from rather than in a separate
  // window. Its own shadow root keeps the page's CSS out (and ours in), and because it is
  // not a toolbar popup the OS file picker no longer dismisses it mid-resume-upload.
  let settings = null;

  function openSettings() {
    if (document.getElementById(SETTINGS_ID)) return;
    const host = document.createElement("div");
    host.id = SETTINGS_ID;
    (document.documentElement || document.body).appendChild(host);
    const shadow = host.attachShadow({ mode: "open" });

    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = chrome.runtime.getURL("settings.css");
    shadow.appendChild(link);

    const backdrop = document.createElement("div");
    backdrop.id = "ja-settings-backdrop";
    backdrop.addEventListener("click", closeSettings);
    shadow.appendChild(backdrop);

    const panel = document.createElement("div");
    panel.className = "ja-settings-panel";
    shadow.appendChild(panel);

    settings = JA.Settings.mount(panel, { onClose: closeSettings });
    document.addEventListener("keydown", onEsc, true);
  }

  function onEsc(e) {
    if (e.key === "Escape") { e.stopPropagation(); closeSettings(); }
  }

  function closeSettings() {
    document.removeEventListener("keydown", onEsc, true);
    if (settings) { settings.destroy(); settings = null; }
    const host = document.getElementById(SETTINGS_ID);
    if (host) host.remove();
    load(); // pick up whatever was just edited
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === "PING") { sendResponse({ ok: true }); return; }
    if (msg.type === "PROFILES_CHANGED") load();
    if (msg.type === "OPEN_PANEL") { state.hidden = false; load(); }
    if (msg.type === "OPEN_SETTINGS") {
      // Only the top frame draws the overlay — every frame receives the message.
      if (window.top === window) openSettings();
      sendResponse({ ok: window.top === window });
    }
  });

  JA.__report = () => state.infos.map((i) => ({ kind: i.kind, label: i.label, name: i.el.name, id: i.el.id }));

  load();
})();
