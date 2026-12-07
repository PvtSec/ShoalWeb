// lib/util.js — shared primitives: text normalization, token similarity, visibility,
// shadow-DOM-piercing queries, and React-safe DOM interaction (native value setters,
// realistic mouse/key event sequences).
//
// Everything above this layer is pure logic; this file is the only place that knows how
// to poke a browser into believing a human did it.
//
// Shared via globalThis.JA.
(function () {
  "use strict";
  const JA = (globalThis.JA = globalThis.JA || {});

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // ---- text ---------------------------------------------------------------

  // Lowercase, strip diacritics, collapse everything non-alphanumeric to single spaces.
  function norm(s) {
    if (s == null) return "";
    return String(s)
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9+]+/g, " ")
      .trim()
      .replace(/\s+/g, " ");
  }

  // Same as norm() but keeps "+" only when it leads a digit run (dial codes: "+91").
  function normLoose(s) {
    return norm(s).replace(/\+(?!\d)/g, " ").replace(/\s+/g, " ").trim();
  }

  // Visible-text decorations that are chrome, not part of the question.
  const DECOR = [
    /\(\s*optional\s*\)/gi,
    /\(\s*required\s*\)/gi,
    /\breq(?:uired|d)\s*field\b/gi,
    /\bthis field is required\b/gi,
    /[*✱★†]/g,
  ];
  function stripDecor(s) {
    let t = String(s == null ? "" : s);
    for (const re of DECOR) t = t.replace(re, " ");
    return t.replace(/\s+/g, " ").replace(/\s*[:：]\s*$/, "").trim();
  }

  function tokens(s) {
    const n = norm(s);
    return n ? n.split(" ").filter(Boolean) : [];
  }
  function tokenSet(s) {
    return new Set(tokens(s));
  }

  // Word-boundary containment. This is the fix for the classic autofill cross-fill bug:
  // plain substring tests make "female".includes("male") and "caucasian".includes("asian")
  // true, which silently picks the wrong EEO option.
  function hasWord(haystack, needle) {
    const h = " " + norm(haystack) + " ";
    const n = norm(needle);
    if (!n) return false;
    return h.includes(" " + n + " ");
  }
  // Every token of `needle` appears as a whole word in `haystack`.
  function hasAllWords(haystack, needle) {
    const h = " " + norm(haystack) + " ";
    const ts = tokens(needle);
    if (!ts.length) return false;
    return ts.every((t) => h.includes(" " + t + " "));
  }

  // Symmetric token overlap, 0..1. Used to score option text against a desired answer.
  function tokenF1(a, b) {
    const A = tokenSet(a), B = tokenSet(b);
    if (!A.size || !B.size) return 0;
    let inter = 0;
    for (const t of A) if (B.has(t)) inter++;
    if (!inter) return 0;
    const p = inter / A.size, r = inter / B.size;
    return (2 * p * r) / (p + r);
  }

  // ---- DOM: visibility ----------------------------------------------------

  function isVisible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    // Inputs deliberately hidden behind a styled upload button (Greenhouse's
    // `.visually-hidden` file input, Lever's `.invisible-resume-upload`) are still
    // fillable — treat a zero-size file input as visible if it is not display:none.
    const style = el.ownerDocument.defaultView.getComputedStyle(el);
    if (!style) return false;
    if (style.display === "none" || style.visibility === "hidden") return false;
    if (el.type === "file") return true; // ATSs routinely hide the real file input
    const r = el.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) return true;
    return el.getClientRects().length > 0;
  }

  function isDisabled(el) {
    if (!el) return true;
    if (el.disabled) return true;
    if ((el.getAttribute("aria-disabled") || "").toLowerCase() === "true") return true;
    if (el.readOnly && el.type !== "file") {
      // react-select renders a readonly proxy input on touch devices; a readonly text
      // input that is also a combobox is still drivable through its listbox.
      if (!el.getAttribute("role") && !el.getAttribute("aria-haspopup")) return true;
    }
    return false;
  }

  // ---- DOM: shadow-piercing traversal -------------------------------------

  // Collect matches for `selector` across the document and every OPEN shadow root.
  // Closed roots are unreachable by design; the panel's diagnostic export exists for those.
  function deepQueryAll(root, selector) {
    const out = [];
    const seen = new Set();
    const stack = [root || document];
    while (stack.length) {
      const node = stack.pop();
      if (!node || seen.has(node) || !node.querySelectorAll) continue;
      seen.add(node);
      for (const el of node.querySelectorAll(selector)) out.push(el);
      for (const el of node.querySelectorAll("*")) if (el.shadowRoot) stack.push(el.shadowRoot);
    }
    return out;
  }

  // Does `el` sit inside an element with one of these ids, crossing shadow boundaries?
  //
  // `closest()` stops dead at a shadow root, but deepQueryAll() deliberately walks INTO
  // shadow roots — including the extension's own panel. Without a shadow-aware test the
  // panel scans itself and its own controls become phantom form fields.
  function isInside(el, ids) {
    const want = new Set([].concat(ids));
    for (let n = el; n; ) {
      if (n.nodeType === 1 && n.id && want.has(n.id)) return true;
      if (n.parentElement) { n = n.parentElement; continue; }
      const root = n.getRootNode && n.getRootNode();
      if (root && root !== n && root.host) { n = root.host; continue; }
      return false;
    }
    return false;
  }

  // getElementById that also looks inside the element's own shadow root scope, so
  // aria-controls / aria-labelledby resolve inside web components.
  function getById(id, context) {
    if (!id) return null;
    const rootNode = context && context.getRootNode ? context.getRootNode() : document;
    if (rootNode && rootNode.getElementById) {
      const hit = rootNode.getElementById(id);
      if (hit) return hit;
    }
    return document.getElementById(id);
  }

  // Text content of an element, ignoring anything inside nested form controls and
  // their own labels — this is what keeps a container's question text from absorbing
  // its options ("Yes", "No") or a neighbouring field's value.
  function ownText(el, opts) {
    if (!el) return "";
    const skipControls = !opts || opts.skipControls !== false;
    const parts = [];
    const walk = (node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          const t = child.nodeValue.trim();
          if (t) parts.push(t);
          continue;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        const tag = child.tagName.toLowerCase();
        if (tag === "script" || tag === "style" || tag === "svg") continue;
        if (skipControls && (tag === "input" || tag === "select" || tag === "textarea" || tag === "option")) continue;
        // A <label>/[role=option] that wraps a control is that control's own text.
        if (skipControls && child.querySelector && child.querySelector("input, select, textarea")) {
          if (tag === "label" || child.getAttribute("role") === "option") continue;
        }
        walk(child);
      }
    };
    walk(el);
    return parts.join(" ").replace(/\s+/g, " ").trim();
  }

  // ---- DOM: React-safe interaction ---------------------------------------

  function dispatch(el, type, init) {
    el.dispatchEvent(new Event(type, Object.assign({ bubbles: true, cancelable: true }, init || {})));
  }

  // React (and Vue/Angular) track the value via the prototype descriptor; assigning
  // el.value directly is invisible to them. Go through the native setter, then fire
  // input/change so the framework's onChange runs.
  function setNativeValue(el, value) {
    const proto =
      el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype
      : el.tagName === "SELECT" ? HTMLSelectElement.prototype
      : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, "value");
    if (desc && desc.set) desc.set.call(el, value == null ? "" : String(value));
    else el.value = value == null ? "" : String(value);
  }

  function setNativeChecked(el, checked) {
    const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "checked");
    if (desc && desc.set) desc.set.call(el, !!checked);
    else el.checked = !!checked;
  }

  function mouseInit(el) {
    const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
    const x = r ? r.left + r.width / 2 : 0;
    const y = r ? r.top + r.height / 2 : 0;
    return { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0 };
  }

  // Full pointer+mouse sequence. react-select commits its selection on `mousedown`,
  // headlessui on `click`, MUI on `click` after `pointerdown` — firing the whole
  // sequence is what makes one code path drive all of them.
  function realClick(el) {
    if (!el) return false;
    const init = mouseInit(el);
    try {
      el.dispatchEvent(new PointerEvent("pointerover", init));
      el.dispatchEvent(new PointerEvent("pointerenter", init));
      el.dispatchEvent(new PointerEvent("pointerdown", Object.assign({ pointerId: 1, isPrimary: true }, init)));
    } catch (_) { /* PointerEvent unsupported — mouse events below still work */ }
    el.dispatchEvent(new MouseEvent("mouseover", init));
    el.dispatchEvent(new MouseEvent("mousedown", init));
    try { el.focus({ preventScroll: true }); } catch (_) {}
    try { el.dispatchEvent(new PointerEvent("pointerup", Object.assign({ pointerId: 1, isPrimary: true }, init))); } catch (_) {}
    el.dispatchEvent(new MouseEvent("mouseup", init));
    el.dispatchEvent(new MouseEvent("click", init));
    if (typeof el.click === "function") {
      // Native click too, but only when the synthetic one did not already toggle state
      // (avoids double-toggling checkboxes/radios).
      const tag = el.tagName.toLowerCase();
      const isToggle = tag === "input" && (el.type === "checkbox" || el.type === "radio");
      if (!isToggle) { try { el.click(); } catch (_) {} }
    }
    return true;
  }

  const KEYCODES = { Enter: 13, Escape: 27, ArrowDown: 40, ArrowUp: 38, Tab: 9, Backspace: 8 };
  function pressKey(el, key, type) {
    const code = KEYCODES[key] || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
    const init = { bubbles: true, cancelable: true, composed: true, key, code: key, keyCode: code, which: code };
    for (const t of type ? [type] : ["keydown", "keypress", "keyup"]) {
      if (t === "keypress" && key.length !== 1) continue;
      el.dispatchEvent(new KeyboardEvent(t, init));
    }
  }

  // Type text into an input the way a user does: focus, clear, then per-character
  // input events so incremental-search dropdowns (react-select, downshift, MUI) filter.
  async function typeInto(el, text, opts) {
    const perChar = !opts || opts.perChar !== false;
    const delay = (opts && opts.delay) || 8;
    try { el.focus({ preventScroll: true }); } catch (_) {}
    setNativeValue(el, "");
    dispatch(el, "input");
    if (!perChar) {
      setNativeValue(el, text);
      dispatch(el, "input");
      return;
    }
    for (const ch of String(text)) {
      pressKey(el, ch, "keydown");
      setNativeValue(el, el.value + ch);
      dispatch(el, "input");
      pressKey(el, ch, "keyup");
      if (delay) await sleep(delay);
    }
  }

  // Poll `fn` until it returns truthy or `timeout` elapses. Returns the value or null.
  async function waitFor(fn, timeout, interval) {
    const end = Date.now() + (timeout == null ? 1500 : timeout);
    const step = interval || 40;
    for (;;) {
      let v = null;
      try { v = fn(); } catch (_) { v = null; }
      if (v) return v;
      if (Date.now() >= end) return null;
      await sleep(step);
    }
  }

  JA.Util = {
    sleep, norm, normLoose, stripDecor, tokens, tokenSet, hasWord, hasAllWords, tokenF1,
    isVisible, isDisabled, deepQueryAll, getById, ownText, isInside,
    dispatch, setNativeValue, setNativeChecked, realClick, pressKey, typeInto, waitFor,
  };
})();
