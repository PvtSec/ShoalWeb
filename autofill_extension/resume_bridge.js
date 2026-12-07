// resume_bridge.js — content script for the job_auto DASHBOARD origin (localhost:8000).
//
// This is a READ-ONLY postMessage bridge, NOT a form filler. When the dashboard's
// resume-builder dialog opens it asks for the profile via
//   window.postMessage({ type: "JA_GET_PROFILE" }, location.origin)
// and this script replies with the single profile stored in chrome.storage.local
// (the same one the ATS autofill panel uses). It never writes to the page, never
// submits anything, and never runs on ATS hosts (the ATS content_scripts entry
// in manifest.json handles those). The page fills its own form fields from the
// profile it receives; the extension does not touch them.
(function () {
  "use strict";
  if (globalThis.JA_RESUME_BRIDGE) return;
  globalThis.JA_RESUME_BRIDGE = true;

  const JA = globalThis.JA;
  if (!JA || !JA.Storage) {
    // Storage failed to load for some reason — stay silent; the dialog just won't
    // auto-fill and the user types their info manually.
    return;
  }

  window.addEventListener("message", async (event) => {
    // Only answer messages from the same page that the dashboard runs on.
    if (event.source !== window) return;
    const data = event.data;
    if (!data || data.type !== "JA_GET_PROFILE") return;
    // Restrict to the dashboard origin we were injected into. event.origin is the
    // origin of the sender; for same-page postMessage it equals location.origin.
    if (event.origin !== location.origin) return;
    try {
      const profile = (await JA.Storage.getProfile()) || {};
      // Send only what the dashboard's resume builder actually reads (see
      // repo/app/frontend/src/components/ResumeDialog.tsx). Work-eligibility answers,
      // EEO responses, salary and the saved-answers book never leave the extension.
      const payload = {
        firstName: profile.firstName || "",
        lastName: profile.lastName || "",
        email: profile.email || "",
        phone: { countryCode: (profile.phone && profile.phone.countryCode) || "", number: (profile.phone && profile.phone.number) || "" },
        location: profile.location || "",
        linkedIn: profile.linkedIn || "",
        github: profile.github || "",
        website: profile.website || "",
      };
      event.source.postMessage({ type: "JA_PROFILE", profile: payload }, event.origin);
    } catch (e) {
      event.source.postMessage({ type: "JA_PROFILE", profile: {}, error: String(e) }, event.origin);
    }
  });
})();