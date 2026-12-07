#!/usr/bin/env node
// test-guard.js — prove the load-bearing safety property: a request to any non-localhost
// host is aborted before it connects and recorded in blocked.log. This is the one test that
// must never regress. Run: node test-guard.js
"use strict";

const { chromium } = require("playwright");
const guard = require("./lib/guard");

// Minimal inline mock: serves a page that deliberately references external hosts (an <img>
// and a fetch). None of these may reach the network.
const router = {
  async handle(route, request) {
    const url = new URL(request.url());
    if (url.pathname === "/leak") {
      const body =
        '<html><body>' +
        '<img src="https://example.com/should-be-blocked.png">' +
        '<img src="https://boards.greenhouse.io/also-blocked.png">' +
        "<script>fetch('https://jobs.lever.co/leak').catch(function(){})</script>" +
        "</body></html>";
      return route.fulfill({ status: 200, contentType: "text/html", body });
    }
    return route.fulfill({ status: 200, contentType: "text/plain", body: "ok" });
  },
};

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const ctx = await browser.newContext();
    await guard.install(ctx, router);
    const page = await ctx.newPage();
    await page.goto("http://localhost/leak");
    // Give the external <img>/fetch attempts time to be intercepted.
    await page.waitForTimeout(1000);
  } finally {
    await browser.close();
  }

  const blocked = guard.blocked.map((b) => b.url);
  const hits = ["example.com", "greenhouse.io", "lever.co"].filter((h) =>
    blocked.some((u) => u.includes(h))
  );
  const passed = hits.length === 3;

  console.log("blocked requests (" + blocked.length + "):");
  for (const u of blocked) console.log("  - " + u);
  console.log(
    passed
      ? "\nGUARD OK: all three external hosts were blocked before connecting."
      : "\nGUARD FAIL: missing blocks for: " + ["example.com", "greenhouse.io", "lever.co"].filter((h) => !hits.includes(h)).join(", ")
  );
  process.exit(passed ? 0 : 1);
})();
