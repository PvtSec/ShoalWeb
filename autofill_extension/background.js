// background.js — MV3 service worker.
//
// Three jobs, none of which touch a form:
//   * open the profile editor as an OVERLAY on the current tab when the toolbar icon is
//     clicked, injecting the scripts first if that tab has never run them;
//   * inject on demand from the right-click menu, so a career site on an ATS that is not in
//     the manifest's host list can still be filled;
//   * relay profile changes to any open panel.
//
// Some pages cannot be scripted at all — chrome:// URLs, the Web Store, a blank new tab, a
// PDF viewer. There the overlay is impossible, so we fall back to the extension's own
// options page rather than doing nothing.
//
// This extension never submits forms and makes no network requests of its own.

const CONTENT_FILES = [
  "lib/storage.js",
  "lib/util.js",
  "lib/labels.js",
  "lib/schema.js",
  "lib/answers.js",
  "lib/widgets.js",
  "lib/matcher.js",
  "lib/profile.js",
  "lib/ats.js",
  "lib/fill.js",
  "lib/settings.js",
  "content.js",
];

const MENU_ID = "ja-autofill-here";

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "Autofill this form",
      contexts: ["page", "editable"],
    });
  });
});

// ---- injection ----------------------------------------------------------

// Ensure the content scripts are live in this tab. Returns false if the page forbids it.
async function ensureInjected(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: "PING" });
    return true;
  } catch (_) {
    // No receiver yet — inject.
  }
  try {
    await chrome.scripting.insertCSS({ target: { tabId, allFrames: true }, files: ["content.css"] });
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: CONTENT_FILES });
    return true;
  } catch (err) {
    console.warn("[job-autofill] cannot run on this page:", err && err.message);
    return false;
  }
}

async function send(tabId, message) {
  try {
    await chrome.tabs.sendMessage(tabId, message);
    return true;
  } catch (_) {
    return false;
  }
}

// ---- toolbar icon: profile editor over the current page -----------------

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || tab.id == null || (tab.url || "").startsWith("chrome")) {
    chrome.runtime.openOptionsPage();
    return;
  }
  const ready = await ensureInjected(tab.id);
  if (!ready || !(await send(tab.id, { type: "OPEN_SETTINGS" }))) {
    chrome.runtime.openOptionsPage();
  }
});

// ---- right-click: fill this form ----------------------------------------

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab || tab.id == null) return;
  if (await ensureInjected(tab.id)) await send(tab.id, { type: "OPEN_PANEL" });
});

// ---- notify open panels of profile/resume changes ----------------------

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const relevant = changes.profile || Object.keys(changes).some((k) => k.startsWith("resumeBytes:"));
  if (!relevant) return;
  chrome.tabs.query({}, (tabs) => {
    for (const t of tabs || []) {
      if (t.id == null) continue;
      chrome.tabs.sendMessage(t.id, { type: "PROFILES_CHANGED" }).catch(() => {});
    }
  });
});
