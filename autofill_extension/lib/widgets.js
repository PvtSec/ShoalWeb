// lib/widgets.js — one uniform interface over every control an ATS can render.
//
// Discovery groups raw DOM elements into *control units* (a radio group is one unit, not
// five), classifies each unit's widget kind, and exposes read/list-options/select/set-text
// operations that work the same whether the widget is a native <select>, a native radio
// group, a react-select combobox, a Workday button+listbox, an Ashby role=radiogroup, or a
// contenteditable.
//
// Two properties make this reliable rather than hopeful:
//
//   * Popup scoping by DIFF. Modern Greenhouse renders ~10 react-selects on one page with
//     no aria-controls. Rather than grabbing any [role=option] on the page (which is how
//     an autofiller picks an answer from the wrong dropdown), we snapshot the visible
//     popups, open ours, and only accept a listbox that APPEARED as a result.
//   * readValue() is defined for every kind, so a fill can always be verified against what
//     the widget now actually shows — including react-select, where the typed input value
//     is cleared on commit and the answer lives in a `…__single-value` node.
//
// Shared via globalThis.JA.
(function () {
  "use strict";
  const JA = (globalThis.JA = globalThis.JA || {});
  const U = JA.Util;

  const CONTROL_SELECTOR =
    "input, select, textarea, [contenteditable='true'], [contenteditable='']," +
    "[role='combobox'], [role='radiogroup'], [role='listbox'], button[aria-haspopup]";

  const POPUP_SELECTOR =
    "[role='listbox'], [role='menu'], [role='tree'], [role='grid']," +
    "[class*='menu' i], [class*='dropdown' i], [class*='popover' i], [class*='options' i]";

  const OPTION_SELECTOR =
    "[role='option'], [role='menuitem'], [role='menuitemradio'], [role='treeitem'], li, [class*='option' i]";

  const SINGLE_VALUE_SELECTOR =
    "[class*='singleValue' i], [class*='single-value' i], [class*='multiValue' i]," +
    "[class*='multi-value' i], [class*='selectedValue' i], [class*='selected-value' i]";

  // "Nothing chosen yet" text, as rendered by a dropdown that has no value. Compared
  // against normalized text, so "–Select–" and "-- Select --" both reduce to "select".
  const PLACEHOLDER_TEXT =
    /^(select|choose|pick|none|please select|please choose|select an option|select one|pick one|choose one|no file selected|not selected|n a)$/;

  // ---- classification -----------------------------------------------------

  const NON_FILLABLE_INPUT_TYPES = new Set(["hidden", "submit", "button", "image", "reset"]);

  // Controls that exist for the framework, the anti-bot check, or the layout engine — never
  // for the applicant. Filling any of these is at best noise and at worst an instant
  // rejection, so they are dropped before anything else looks at them.
  //
  //   * react-select's invisible `required` proxy (tabindex=-1, no id/name);
  //   * BambooHR's honeypot — an input labelled "Please leave this field blank" inside an
  //     aria-hidden wrapper, whose whole purpose is to catch form-fillers;
  //   * reCAPTCHA's response textarea;
  //   * autosize mirrors (a readonly, aria-hidden clone that measures the real textarea);
  //   * anything inside an aria-hidden subtree, which is the general form of most of these.
  const HONEYPOT_NAME = /honey ?pot|\bhp[-_]|[-_]hp\b|nickname_hp/i;
  const HONEYPOT_LABEL = /leave (?:this|the) field blank|do not fill|ignore this field/i;

  function inAriaHidden(el) {
    for (let n = el; n; n = n.parentElement) {
      if (n.getAttribute && n.getAttribute("aria-hidden") === "true") return true;
    }
    return false;
  }

  function isDecorative(el) {
    if (inAriaHidden(el)) return true;
    if (/requiredInput/i.test(el.className || "")) return true;

    const name = el.getAttribute("name") || "";
    const id = el.id || "";
    if (/^g-recaptcha-response/.test(name) || /^g-recaptcha-response/.test(id)) return true;
    if (/^h-captcha-response/.test(name) || /cf-turnstile-response/.test(name)) return true;

    const tag = el.tagName.toLowerCase();
    if (tag !== "input" && tag !== "textarea") return false;

    if (HONEYPOT_NAME.test(name) || HONEYPOT_NAME.test(id)) return true;
    if (el.id) {
      try {
        const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lab && HONEYPOT_LABEL.test(lab.textContent || "")) return true;
      } catch (_) {}
    }
    if (HONEYPOT_LABEL.test(el.getAttribute("aria-label") || "")) return true;

    // Autosize mirror: readonly, unfocusable and anonymous.
    if (tag === "textarea" && el.readOnly && el.tabIndex === -1 && !name && !id) return true;

    const hasIdentity = id || name || el.getAttribute("aria-label") ||
      el.getAttribute("aria-labelledby") || el.placeholder;
    if (!hasIdentity && el.tabIndex === -1) return true;
    return false;
  }

  function isComboboxInput(el) {
    const role = (el.getAttribute("role") || "").toLowerCase();
    if (role === "combobox") return true;
    const aa = (el.getAttribute("aria-autocomplete") || "").toLowerCase();
    if (aa && aa !== "none") return true;
    const ah = (el.getAttribute("aria-haspopup") || "").toLowerCase();
    if (ah === "listbox" || ah === "menu" || ah === "true") return true;
    if (el.hasAttribute("aria-expanded")) return true;
    if (el.getAttribute("aria-controls") || el.getAttribute("aria-owns")) return true;
    // react-select without ARIA wiring: the input sits inside `…__value-container`.
    if (el.closest("[class*='select__value-container'], [class*='select__control'], .react-select, [class*='ValueContainer' i]")) return true;
    return false;
  }

  function isFillable(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toLowerCase();
    if (tag === "input" && NON_FILLABLE_INPUT_TYPES.has((el.type || "").toLowerCase())) return false;
    if (tag === "button") {
      const ah = (el.getAttribute("aria-haspopup") || "").toLowerCase();
      const role = (el.getAttribute("role") || "").toLowerCase();
      if (!(ah === "listbox" || ah === "menu" || ah === "true" || role === "combobox")) return false;
    }
    if (tag === "option" || tag === "optgroup") return false;
    if (isDecorative(el)) return false;
    if (!U.isVisible(el)) return false;
    if (U.isDisabled(el)) return false;
    return true;
  }

  function kindOf(el) {
    const tag = el.tagName.toLowerCase();
    if (tag === "select") return "select";
    if (tag === "textarea") return "longtext";
    if (el.isContentEditable) return "longtext";
    if (tag === "button") return "listbutton";
    if (tag !== "input") {
      const role = (el.getAttribute("role") || "").toLowerCase();
      if (role === "radiogroup") return "radiogroup";
      if (role === "combobox" || role === "listbox") return "listbutton";
      return "text";
    }
    const t = (el.type || "text").toLowerCase();
    if (t === "file") return "file";
    if (t === "radio") return "radio";
    if (t === "checkbox") return "checkbox";
    if (isComboboxInput(el)) return "combobox";
    if (t === "email" || t === "tel" || t === "url" || t === "number" ||
        t === "date" || t === "month" || t === "week" || t === "time") return t;
    return "text";
  }

  // What the matcher reasons about: how a VALUE gets into this widget.
  //   text     — free text typed in
  //   longtext — multi-line free text
  //   file     — a File object
  //   choice   — one of a fixed set of options the form itself defines
  //   toggle   — a lone checkbox
  // A combobox is both: it may be a strict picker (Yes/No) or a typeahead (location).
  function capabilities(kind) {
    switch (kind) {
      case "select": return ["choice"];
      case "radiogroup": return ["choice"];
      case "checkgroup": return ["choice"];
      case "buttongroup": return ["choice"];
      case "checkbox": return ["toggle"];
      case "combobox": return ["choice", "text"];
      case "listbutton": return ["choice"];
      case "file": return ["file"];
      case "longtext": return ["longtext", "text"];
      default: return ["text"];
    }
  }

  // ---- discovery ----------------------------------------------------------

  function groupKey(el, kind) {
    if (kind === "radio" || kind === "checkbox") {
      const name = el.getAttribute("name");
      const form = el.form;
      const rg = el.closest("[role='radiogroup'],fieldset");
      if (name) return (kind === "radio" ? "r:" : "c:") + (form ? formId(form) : "") + "|" + name;
      if (rg) return (kind === "radio" ? "r:" : "c:") + "node|" + nodeId(rg);
    }
    return null;
  }

  let seq = 0;
  const nodeIds = new WeakMap();
  function nodeId(node) {
    let id = nodeIds.get(node);
    if (!id) { id = "n" + ++seq; nodeIds.set(node, id); }
    return id;
  }
  function formId(form) { return nodeId(form); }

  // Returns control units in document order.
  //   unit = { id, els[], primary, kind, capabilities[], isGroup, container }
  function discover(root, skipFn) {
    const raw = U.deepQueryAll(root || document, CONTROL_SELECTOR);
    const kept = [];
    for (const el of raw) {
      if (skipFn && skipFn(el)) continue;
      if (!isFillable(el)) continue;
      kept.push(el);
    }
    // Drop wrapper elements that contain another kept control (e.g. a div[role=combobox]
    // wrapping the real <input>) — the inner control is the one we can drive.
    const keptSet = new Set(kept);
    const controls = kept.filter((el) => {
      for (const other of keptSet) if (other !== el && el.contains(other)) return false;
      return true;
    });

    const units = [];
    const byGroup = new Map();
    for (const el of controls) {
      const k = kindOf(el);
      const gk = groupKey(el, k);
      if (gk) {
        let u = byGroup.get(gk);
        if (!u) {
          u = { id: "u" + ++seq, els: [], primary: el, kind: k === "radio" ? "radiogroup" : "checkgroup", isGroup: true };
          byGroup.set(gk, u);
          units.push(u);
        }
        u.els.push(el);
        continue;
      }
      units.push({ id: "u" + ++seq, els: [el], primary: el, kind: k, isGroup: false });
    }

    for (const u of units) {
      // A single checkbox that is alone in its group is a toggle, not a choice list.
      if (u.kind === "checkgroup" && u.els.length === 1) { u.kind = "checkbox"; u.isGroup = false; }
      u.primary = u.els[0];
      const btns = buttonOptionsFor(u);
      if (btns) { u.kind = "buttongroup"; u.buttons = btns; }
      u.capabilities = capabilities(u.kind);
      u.container = JA.Labels.fieldContainer(u, (el) => !(skipFn && skipFn(el)) && isFillable(el));
    }
    return units;
  }

  // Ashby renders every yes/no question as two <button>s backing an unfocusable checkbox:
  //   <div><button>Yes</button><button>No</button><input type=checkbox tabindex=-1 name=…></div>
  // Without this the question looks like a bare consent checkbox and is skipped entirely.
  //
  // The gate is deliberately narrow — the backing input must be UNFOCUSABLE (tabindex=-1),
  // which means the buttons are the only way a human could answer it. That keeps real
  // checkboxes, and every Submit/Cancel button on the page, well clear of this path.
  const BUTTON_ACTION = /^(submit|cancel|next|back|previous|prev|save|continue|close|apply|upload|attach|browse|choose file|remove|delete|clear|add|edit|reset|search|ok|done|\+|×|x)$/i;

  function buttonOptionsFor(unit) {
    const el = unit.primary;
    if (unit.isGroup) return null;
    if (el.tagName.toLowerCase() !== "input") return null;
    const t = (el.type || "").toLowerCase();
    if (t !== "checkbox" && t !== "text" && t !== "hidden") return null;
    if (el.tabIndex !== -1) return null;

    const scope = el.parentElement;
    if (!scope) return null;
    const btns = Array.from(scope.querySelectorAll("button")).filter((b) => {
      if (!U.isVisible(b) || U.isDisabled(b)) return false;
      if (b.querySelector("input,select,textarea")) return false;
      const text = U.stripDecor(U.ownText(b, { skipControls: false }));
      return !!text && text.length <= 60 && !BUTTON_ACTION.test(text.trim());
    });
    if (btns.length < 2 || btns.length > 12) return null;
    const texts = btns.map((b) => U.norm(U.ownText(b, { skipControls: false })));
    if (new Set(texts).size !== texts.length) return null; // duplicates: not an option set
    return btns;
  }

  function buttonGroupOptions(unit) {
    return (unit.buttons || []).map((el, i) => ({
      el, index: i, value: el.value || "",
      text: U.stripDecor(U.ownText(el, { skipControls: false })),
    }));
  }

  // Which button is currently chosen? Custom widgets signal it in several ways; if none of
  // them is readable we fall back to what we watched the widget accept, which is only set
  // when an actual DOM state change was observed (see chooseButton).
  const SELECTED_CLASS = /select|active|checked|pressed|current|\bon\b/i;

  function buttonGroupValue(unit) {
    for (const b of unit.buttons || []) {
      const pressed = b.getAttribute("aria-pressed") || b.getAttribute("aria-checked") || b.getAttribute("aria-selected");
      if (pressed === "true") return U.stripDecor(U.ownText(b, { skipControls: false }));
      if (b.getAttribute("data-state") === "on" || b.getAttribute("data-selected") === "true") {
        return U.stripDecor(U.ownText(b, { skipControls: false }));
      }
      if (SELECTED_CLASS.test(b.className || "")) return U.stripDecor(U.ownText(b, { skipControls: false }));
    }
    return unit._committed || "";
  }

  // Click the option, then prove the widget reacted: the button's own styling changed, or
  // the backing input's value/checked state moved. Anything less is not a selection.
  async function chooseButton(unit, opt) {
    const input = unit.primary;
    const before = {
      cls: opt.el.className, aria: opt.el.getAttribute("aria-pressed") || opt.el.getAttribute("aria-checked"),
      checked: input.checked, value: input.value,
    };
    U.realClick(opt.el);
    await U.sleep(140);
    const changed =
      opt.el.className !== before.cls ||
      (opt.el.getAttribute("aria-pressed") || opt.el.getAttribute("aria-checked")) !== before.aria ||
      input.checked !== before.checked ||
      input.value !== before.value;
    if (changed) { unit._committed = opt.text; return true; }
    return false;
  }

  // ---- native option lists ------------------------------------------------

  function optionLabelFor(el) {
    // The visible text of one radio/checkbox option.
    if (el.id) {
      try {
        const lab = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lab) { const t = U.stripDecor(U.ownText(lab)); if (t) return t; }
      } catch (_) {}
    }
    const wrap = el.closest("label");
    if (wrap) { const t = U.stripDecor(U.ownText(wrap)); if (t) return t; }
    const al = el.getAttribute("aria-label");
    if (al) return U.stripDecor(al);
    // A sibling text node/span next to the input (Ashby, Tailwind-style forms).
    const parent = el.parentElement;
    if (parent) { const t = U.stripDecor(U.ownText(parent)); if (t) return t; }
    return U.stripDecor(el.value || "");
  }

  function nativeOptions(unit) {
    if (unit.kind === "buttongroup") return buttonGroupOptions(unit);
    if (unit.kind === "select") {
      return Array.from(unit.primary.options).map((o, i) => ({
        el: o, index: i, text: U.stripDecor(o.textContent), value: o.value,
        placeholder: !o.value && /^(select|choose|please|pick|--|-|)$/i.test(U.norm(o.textContent).split(" ")[0] || ""),
      }));
    }
    if (unit.kind === "radiogroup" || unit.kind === "checkgroup") {
      return unit.els.map((el, i) => ({ el, index: i, text: optionLabelFor(el), value: el.value || "" }));
    }
    return null;
  }

  // ---- popup discovery for comboboxes / list buttons ---------------------

  function visiblePopups() {
    const out = new Set();
    for (const el of U.deepQueryAll(document, POPUP_SELECTOR)) if (U.isVisible(el)) out.add(el);
    return out;
  }

  function reactSelectInstanceId(el) {
    const db = el.getAttribute("aria-describedby") || "";
    const m = db.match(/react-select-(.+?)-(?:placeholder|live-region|a11y|input)/);
    if (m) return m[1];
    if (el.id && /^react-select-/.test(el.id)) return el.id.replace(/^react-select-/, "").replace(/-input$/, "");
    return el.id || null;
  }

  function looksLikePopup(el) {
    if (!el || !U.isVisible(el)) return false;
    return !!el.querySelector(OPTION_SELECTOR) || (el.getAttribute("role") || "") === "listbox";
  }

  function findPopup(unit, before) {
    const el = unit.primary;

    // 1. Explicit ARIA wiring — the only fully unambiguous link.
    for (const attr of ["aria-controls", "aria-owns"]) {
      const id = el.getAttribute(attr);
      if (!id) continue;
      for (const one of id.split(/\s+/)) {
        const node = U.getById(one, el);
        if (looksLikePopup(node)) return node;
      }
    }

    // 2. The active descendant's own listbox.
    const ad = el.getAttribute("aria-activedescendant");
    if (ad) {
      const opt = U.getById(ad, el);
      const lb = opt && opt.closest("[role='listbox'],[role='menu'],[role='tree']");
      if (looksLikePopup(lb)) return lb;
    }

    // 3. react-select's id convention (`react-select-<instanceId>-listbox`). Greenhouse
    //    ships no aria-controls, so without this we would be guessing among ~10 menus.
    const iid = reactSelectInstanceId(el);
    if (iid) {
      const node = U.getById("react-select-" + iid + "-listbox", el);
      if (looksLikePopup(node)) return node;
    }

    // 4. Anything that BECAME visible because we opened this widget. The diff against the
    //    pre-open snapshot is what keeps us out of a neighbouring dropdown.
    const fresh = [];
    for (const p of visiblePopups()) {
      if (before && before.has(p)) continue;
      if (!looksLikePopup(p)) continue;
      // Ignore nested popups — keep the outermost fresh one.
      fresh.push(p);
    }
    const outer = fresh.filter((p) => !fresh.some((q) => q !== p && q.contains(p)));
    if (outer.length === 1) return outer[0];
    if (outer.length > 1) {
      // Prefer one that shares an ancestor with the control, else the nearest on screen.
      const own = outer.find((p) => unit.container && unit.container.contains(p));
      if (own) return own;
      const r = el.getBoundingClientRect();
      let best = null, bestD = Infinity;
      for (const p of outer) {
        const pr = p.getBoundingClientRect();
        const d = Math.abs(pr.left - r.left) + Math.abs(pr.top - r.bottom);
        if (d < bestD) { bestD = d; best = p; }
      }
      return best;
    }
    return null;
  }

  // The clickable surface that opens the widget (react-select's control div, a wrapper
  // button, or the element itself).
  function openerFor(unit) {
    const el = unit.primary;
    if (unit.kind === "listbutton") return el;
    return el.closest("[class*='select__control' i], [class*='-control' i], [role='combobox']") || el;
  }

  async function openPopup(unit) {
    if (unit._popup && U.isVisible(unit._popup)) return unit._popup;
    const el = unit.primary;
    const before = visiblePopups();
    try { el.focus({ preventScroll: true }); } catch (_) {}
    U.realClick(openerFor(unit));
    let popup = await U.waitFor(() => findPopup(unit, before), 700);
    if (!popup) {
      U.pressKey(el, "ArrowDown");
      popup = await U.waitFor(() => findPopup(unit, before), 500);
    }
    if (!popup && openerFor(unit) !== el) {
      U.realClick(el);
      popup = await U.waitFor(() => findPopup(unit, before), 500);
    }
    unit._popup = popup;
    return popup;
  }

  function closePopup(unit) {
    if (!unit._popup) return;
    try { U.pressKey(unit.primary, "Escape"); } catch (_) {}
    unit._popup = null;
  }

  function readPopupOptions(popup) {
    if (!popup) return [];
    const cands = Array.from(popup.querySelectorAll(OPTION_SELECTOR)).filter((o) => {
      if (!U.isVisible(o)) return false;
      if ((o.getAttribute("aria-disabled") || "").toLowerCase() === "true") return false;
      if (o.getAttribute("role") === "group") return false;
      return true;
    });
    // Keep leaves: drop any candidate that contains another candidate (group headers,
    // virtualized row wrappers).
    const leaves = cands.filter((o) => !cands.some((q) => q !== o && o.contains(q)));
    const out = [];
    const seen = new Set();
    leaves.forEach((el, i) => {
      const text = U.stripDecor(U.ownText(el, { skipControls: false }));
      if (!text) return;
      const key = text + "|" + i;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ el, index: i, text, value: el.getAttribute("data-value") || el.getAttribute("value") || "" });
    });
    return out;
  }

  // All options for a unit. For popup widgets this OPENS the widget; call closeIfOpened()
  // when you decide not to pick anything.
  async function listOptions(unit) {
    const native = nativeOptions(unit);
    if (native) return native;
    if (unit.kind === "combobox" || unit.kind === "listbutton") {
      const popup = await openPopup(unit);
      return readPopupOptions(popup);
    }
    return [];
  }

  // Options that can be read WITHOUT opening anything (native select / radio / checkbox
  // groups). Used by the panel, which must not pop dropdowns open just to render a list.
  function listOptionsSync(unit) {
    return nativeOptions(unit) || [];
  }

  // Re-read options after typing a filter query into a searchable combobox.
  async function filterOptions(unit, query) {
    if (unit.kind !== "combobox") return listOptions(unit);
    await openPopup(unit);
    await U.typeInto(unit.primary, query, { perChar: true, delay: 6 });
    await U.sleep(220);
    let popup = unit._popup;
    if (!popup || !U.isVisible(popup)) popup = await U.waitFor(() => findPopup(unit, null), 400);
    unit._popup = popup;
    return readPopupOptions(popup);
  }

  // ---- reading the current value -----------------------------------------

  function readValue(unit) {
    const el = unit.primary;
    switch (unit.kind) {
      case "select": {
        const o = el.selectedOptions && el.selectedOptions[0];
        return o ? U.stripDecor(o.textContent) : "";
      }
      case "radiogroup": {
        const on = unit.els.find((r) => r.checked) ||
          unit.els.find((r) => (r.getAttribute("aria-checked") || "") === "true");
        return on ? optionLabelFor(on) : "";
      }
      case "checkgroup":
        return unit.els.filter((c) => c.checked).map(optionLabelFor).join(", ");
      case "buttongroup":
        return buttonGroupValue(unit);
      case "checkbox":
        return el.checked ? "checked" : "";
      case "file":
        return el.files && el.files.length ? el.files[0].name : "";
      case "longtext":
        return el.isContentEditable ? U.stripDecor(el.textContent) : (el.value || "");
      case "listbutton": {
        // A styled dropdown trigger shows its PLACEHOLDER when nothing is chosen
        // (BambooHR renders "–Select–"). Reading that as a value makes an empty field look
        // already-filled, and the panel then declines to touch it.
        const text = U.stripDecor(U.ownText(el));
        if (!text || PLACEHOLDER_TEXT.test(U.norm(text))) return "";
        const ph = el.querySelector("[class*='placeholder' i]");
        if (ph && U.norm(U.ownText(ph, { skipControls: false })) === U.norm(text)) return "";
        return text;
      }
      case "combobox": {
        const typed = (el.value || "").trim();
        if (typed) return typed;
        // react-select clears the input on commit and shows the answer in a
        // `…__single-value` node inside the control — read that, or the widget's own text.
        const scope = el.closest("[class*='select__control' i], [class*='-control' i], [class*='control' i]") ||
          unit.container;
        if (scope) {
          const sv = scope.querySelector(SINGLE_VALUE_SELECTOR);
          if (sv) { const t = U.stripDecor(U.ownText(sv, { skipControls: false })); if (t) return t; }
          const own = U.stripDecor(U.ownText(scope));
          if (own) return own;
        }
        return "";
      }
      default:
        return el.value || "";
    }
  }

  // ---- writing ------------------------------------------------------------

  function selectNativeOption(unit, opt) {
    const sel = unit.primary;
    U.setNativeValue(sel, opt.el.value);
    if (sel.selectedIndex !== opt.index && opt.el.value === "") sel.selectedIndex = opt.index;
    U.dispatch(sel, "input");
    U.dispatch(sel, "change");
    return true;
  }

  function checkNative(el, on) {
    if (!!el.checked === !!on) return true;
    U.realClick(el);
    if (!!el.checked !== !!on) {
      U.setNativeChecked(el, on);
      U.dispatch(el, "input");
      U.dispatch(el, "change");
    }
    return !!el.checked === !!on;
  }

  async function clickPopupOption(unit, opt) {
    try { opt.el.scrollIntoView({ block: "nearest" }); } catch (_) {}
    U.realClick(opt.el);
    await U.sleep(120);
    if (U.norm(readValue(unit)).length) return true;
    // Keyboard fallback: walk the list with ArrowDown until the active option matches,
    // then commit with Enter. Covers widgets that ignore synthetic mouse events.
    const target = U.norm(opt.text);
    for (let i = 0; i < 60; i++) {
      const ad = unit.primary.getAttribute("aria-activedescendant");
      const cur = ad ? U.getById(ad, unit.primary) : null;
      if (cur && U.norm(U.ownText(cur, { skipControls: false })) === target) {
        U.pressKey(unit.primary, "Enter");
        await U.sleep(120);
        return true;
      }
      U.pressKey(unit.primary, "ArrowDown");
      await U.sleep(20);
    }
    return false;
  }

  // Commit `opt` (an entry returned by listOptions/filterOptions) into the widget.
  async function choose(unit, opt) {
    switch (unit.kind) {
      case "select": return selectNativeOption(unit, opt);
      case "radiogroup": return checkNative(opt.el, true);
      case "checkgroup": return checkNative(opt.el, true);
      case "buttongroup": return chooseButton(unit, opt);
      case "checkbox": return checkNative(unit.primary, true);
      case "combobox":
      case "listbutton": return clickPopupOption(unit, opt);
      default: return false;
    }
  }

  // Free text into a text/longtext/combobox widget. Verified by the caller.
  async function setText(unit, value) {
    const el = unit.primary;
    const v = value == null ? "" : String(value);
    if (el.isContentEditable) {
      try { el.focus({ preventScroll: true }); } catch (_) {}
      el.textContent = v;
      U.dispatch(el, "input");
      U.dispatch(el, "change");
      return true;
    }
    try { el.focus({ preventScroll: true }); } catch (_) {}
    U.setNativeValue(el, v);
    U.dispatch(el, "input");
    U.dispatch(el, "change");
    if ((el.value || "") !== v) {
      // Masked / controlled inputs (phone widgets, date pickers) rebuild the value as you
      // type — replay it character by character.
      await U.typeInto(el, v, { perChar: true, delay: 10 });
      U.dispatch(el, "change");
    }
    return true;
  }

  function blur(unit) {
    const el = unit.primary;
    try {
      U.dispatch(el, "blur");
      el.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
      if (typeof el.blur === "function") el.blur();
    } catch (_) {}
  }

  function setFile(unit, file) {
    if (!file) return false;
    const input = unit.primary;
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
    } catch (_) { return false; }
    U.dispatch(input, "input");
    U.dispatch(input, "change");
    // Some uploaders listen for a drop rather than a change event.
    try {
      const dt2 = new DataTransfer();
      dt2.items.add(file);
      const zone = input.closest("[class*='drop' i], [class*='upload' i]") || input.parentElement;
      if (zone) zone.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt2 }));
    } catch (_) {}
    return true;
  }

  function clearText(unit) {
    const el = unit.primary;
    if (el.isContentEditable) { el.textContent = ""; U.dispatch(el, "input"); return; }
    U.setNativeValue(el, "");
    U.dispatch(el, "input");
    U.dispatch(el, "change");
  }

  JA.Widgets = {
    CONTROL_SELECTOR, OPTION_SELECTOR,
    discover, isFillable, kindOf, capabilities, optionLabelFor, isDecorative,
    listOptions, listOptionsSync, filterOptions, openPopup, closePopup, readPopupOptions,
    readValue, choose, setText, setFile, clearText, blur,
  };
})();
