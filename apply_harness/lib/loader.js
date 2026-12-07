// lib/loader.js — bring the real filler into the page.
//
// Injects (1) a minimal in-memory chrome.storage.local shim seeded with the DUMMY profile +
// resume bytes, then (2) autofill_extension/lib/*.js in the manifest's load order, so the
// page exposes the same globalThis.JA the real extension does. We skip the extension UI /
// lifecycle scripts (content/background/settings/resume_bridge) — the harness runs its own
// orchestration (lib/fill.js) in their place.
//
// Only chrome.storage.local.{get,set,remove} is used by the loadable libs (verified by grep),
// so that is all the shim implements.
"use strict";

const path = require("path");
const { dummyProfile, dummyResumeBytes, RESUME_ID } = require("../profile/dummy");

const EXT_LIB_DIR = path.join(__dirname, "..", "..", "autofill_extension", "lib");

// Manifest load order, minus the UI/lifecycle scripts we replace.
const LIBS = [
  "storage",
  "util",
  "labels",
  "schema",
  "answers",
  "widgets",
  "matcher",
  "profile",
  "ats",
  "fill",
];

// The shim source. `seed` is { profile: {...}, "resumeBytes:<id>": {dataB64,name,type} }.
// get/set/remove mirror chrome.storage.local's callback contract; setTimeout(0) keeps them
// async like the real API.
function shimSource(seed) {
  return (
    "(function(){\n" +
    "  const store = Object.assign({}, " +
    JSON.stringify(seed) +
    ");\n" +
    "  const get = (key, cb) => {\n" +
    "    let out;\n" +
    "    if (key == null) out = Object.assign({}, store);\n" +
    "    else if (Array.isArray(key)) { out = {}; for (const k of key) if (k in store) out[k] = store[k]; }\n" +
    "    else out = (key in store) ? {[key]: store[key]} : {};\n" +
    "    setTimeout(() => cb && cb(out), 0);\n" +
    "  };\n" +
    "  const set = (obj, cb) => { Object.assign(store, obj || {}); setTimeout(() => cb && cb(), 0); };\n" +
    "  const remove = (keys, cb) => { for (const k of (Array.isArray(keys) ? keys : [keys])) delete store[k]; setTimeout(() => cb && cb(), 0); };\n" +
    "  window.chrome = window.chrome || {};\n" +
    "  window.chrome.storage = window.chrome.storage || {};\n" +
    "  window.chrome.storage.local = { get, set, remove };\n" +
    "})();"
  );
}

async function setup(page) {
  const seed = {
    profile: dummyProfile(),
    ["resumeBytes:" + RESUME_ID]: dummyResumeBytes,
  };

  // Shim first, then libs in order. addScriptTag is awaited sequentially, so the shim and
  // each IIFE have fully run before the next script loads.
  await page.addScriptTag({ content: shimSource(seed) });
  for (const name of LIBS) {
    await page.addScriptTag({ path: path.join(EXT_LIB_DIR, name + ".js") });
  }

  // Block until globalThis.JA exposes every module the orchestration needs.
  await page.waitForFunction(() => {
    const JA = globalThis.JA;
    const need = ["Util", "Labels", "Schema", "Answers", "Widgets", "Matcher", "Profile", "Ats", "Fill", "Storage"];
    return !!(JA && need.every((m) => JA[m]));
  });
}

module.exports = { setup, EXT_LIB_DIR, LIBS };
