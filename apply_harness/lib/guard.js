// lib/guard.js — THE BLOCK.
//
// The single load-bearing safety property of this harness: the browser may only ever talk
// to {localhost, 127.0.0.1}. Every other host is aborted before a socket opens and logged
// to blocked.log. Because the mock lives inside route.fulfill() (there is no real server),
// a "leaked" request is impossible to overlook — it shows up here as a BLOCKED line.
//
// Do not weaken the allowlist. If you need a new local host, add it explicitly.
"use strict";

const fs = require("fs");
const path = require("path");

const BLOCKED_LOG = path.join(__dirname, "..", "blocked.log");
const ALLOWED_HOSTS = new Set(["localhost", "127.0.0.1"]);

// In-memory mirror of blocked.log for the run report.
const blocked = [];

function logBlock(method, url, resourceType) {
  const line = { ts: new Date().toISOString(), method, url, resourceType };
  blocked.push(line);
  try {
    fs.appendFileSync(BLOCKED_LOG, JSON.stringify(line) + "\n");
  } catch (_) {
    // Logging must never compromise the abort decision.
  }
}

// One route handler to rule them all. Installed with context.route("**/*", guard.handler).
// `mockRouter` is mock/router.js and must fulfill (or 404) every localhost request.
function install(context, mockRouter) {
  async function handler(route, request) {
    let host;
    try {
      host = new URL(request.url()).hostname;
    } catch (_) {
      return route.abort("blockedbyclient");
    }
    if (!ALLOWED_HOSTS.has(host)) {
      logBlock(request.method(), request.url(), request.resourceType());
      return route.abort("blockedbyclient");
    }
    // localhost — hand to the mock. The mock must not call route.continue() (there is no
    // upstream server); it fulfills or returns a 404.
    return mockRouter.handle(route, request);
  }
  return context.route("**/*", handler);
}

module.exports = { install, blocked, ALLOWED_HOSTS };
