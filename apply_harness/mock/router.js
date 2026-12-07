// mock/router.js — the in-process mock ATS.
//
// There is no server. Every request the guard lets through (host ∈ {localhost,127.0.0.1}) is
// fulfilled here via route.fulfill(): form pages are rendered from mock/forms/*, submits are
// validated by mock/validate.js, and anything unexpected gets a 404. The mock never calls
// route.continue() — there is no upstream to continue to.
//
// Form pages and submits are STATELESS: the job context rides in the URL (path = ats/jobId,
// query = company/title/location/variant), so the runner simply navigates to
// http://localhost/apply/<ats>/<jobId>?company=...&title=...&variant=...
"use strict";

const path = require("path");
const validate = require("./validate");

const FORMS_DIR = path.join(__dirname, "forms");
const formCache = Object.create(null);

function formModule(ats) {
  if (formCache[ats]) return formCache[ats];
  let mod;
  try {
    mod = require(path.join(FORMS_DIR, ats + ".js"));
  } catch (_) {
    mod = require(path.join(FORMS_DIR, "generic.js"));
  }
  formCache[ats] = mod;
  return mod;
}

function parseJob(params, jobId) {
  const dec = (s) => {
    try {
      return decodeURIComponent((s || "").replace(/\+/g, " "));
    } catch (_) {
      return s || "";
    }
  };
  return {
    company: dec(params.get("company")) || "Mock Co",
    title: dec(params.get("title")) || "Software Engineer",
    location: dec(params.get("location")) || "Remote",
    workType: dec(params.get("workType")) || "",
    jobId: jobId || "0",
    url: dec(params.get("url")) || "",
  };
}

async function handle(route, request) {
  let url;
  try {
    url = new URL(request.url());
  } catch (_) {
    return route.fulfill({ status: 400, body: "bad url" });
  }
  const method = request.method();
  const pathname = url.pathname;
  const params = url.searchParams;

  // ---- health probe ----
  if (pathname === "/health") {
    return route.fulfill({ status: 200, contentType: "text/plain", body: "ok" });
  }

  // ---- form page: GET /apply/<ats>/<jobId> ----
  let m = pathname.match(/^\/apply\/([a-z0-9_+-]+)\/([^/]+)$/i);
  if (method === "GET" && m) {
    const ats = m[1].toLowerCase();
    const jobId = decodeURIComponent(m[2]);
    const job = parseJob(params, jobId);
    const variant = params.get("variant") === "adversarial" ? "adversarial" : "standard";
    let html;
    try {
      html = formModule(ats).renderForm({ ats, job, variant });
    } catch (err) {
      html = "<html><body>mock form error: " + ((err && err.message) || err) + "</body></html>";
    }
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html });
  }

  // ---- submit: POST /apply/<ats>/<jobId>/submit ----
  m = pathname.match(/^\/apply\/([a-z0-9_+-]+)\/([^/]+)\/submit$/i);
  if (method === "POST" && m) {
    const ats = m[1].toLowerCase();
    let body = {};
    try {
      body = JSON.parse(request.postData() || "{}");
    } catch (_) {
      body = {};
    }
    const verdict = validate(ats, body);
    return route.fulfill({
      status: verdict.status,
      contentType: "application/json",
      body: JSON.stringify(verdict.body),
    });
  }

  // ---- unknown localhost request ----
  return route.fulfill({
    status: 404,
    contentType: "text/plain",
    body: "mock: no route for " + method + " " + pathname,
  });
}

module.exports = { handle, formModule, parseJob };
