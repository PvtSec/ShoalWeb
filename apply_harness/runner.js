#!/usr/bin/env node
// runner.js — CLI entry for the sandboxed apply harness.
//
// Launches a Playwright Chromium context whose ONLY allowed network host is localhost, loads
// each sampled job's MOCK application form, fills it with DUMMY data via the real
// autofill_extension filler, submits to the in-process mock, and reports the verdict.
//
// `--rounds R` verifies robustness over several rounds: each round re-samples a fresh random
// set of jobs (DB draws are random per connection; the synthetic fallback uses seed+round),
// runs them, and the cross-round aggregate reports per-ATS consistency + recurring gaps.
//
// Nothing ever leaves localhost. See README.md "The sandbox guarantee".
"use strict";

const { chromium } = require("playwright");
const guard = require("./lib/guard");
const loader = require("./lib/loader");
const fill = require("./lib/fill");
const jobs = require("./lib/jobs");
const report = require("./lib/report");

function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  if (i === -1 || i === process.argv.length - 1) return fallback;
  return process.argv[i + 1];
}
function flag(name) {
  return process.argv.includes("--" + name);
}

// Fill + submit one job's mock form on the given (reused) page.
async function runOne(page, job, variant) {
  const q = new URLSearchParams({
    company: job.company,
    title: job.title,
    location: job.location,
    workType: job.workType || "",
    url: job.url || "",
    variant,
  });
  const url =
    "http://localhost/apply/" +
    encodeURIComponent(job.ats) +
    "/" +
    encodeURIComponent(job.jobId) +
    "?" +
    q.toString();
  let fillResult, submitVerdict;
  try {
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await loader.setup(page);
    fillResult = await fill.drive(page, job.ats);
    submitVerdict = await fill.triggerSubmit(page);
  } catch (err) {
    fillResult = { ok: false, ats: job.ats, error: (err && err.message) || String(err) };
  }
  return report.combine(job, fillResult, submitVerdict);
}

async function main() {
  const atsFilter = arg("ats", null);
  const n = parseInt(arg("n", "5"), 10);
  const rounds = Math.max(1, parseInt(arg("rounds", "1"), 10));
  const variant = arg("variant", "standard") === "adversarial" ? "adversarial" : "standard";
  const matchedDefault = !flag("all"); // --all relaxes the matched filter
  const strict = flag("strict");
  const headed = flag("headed");
  const baseSeed = parseInt(arg("seed", "12345"), 10);
  const multi = rounds > 1;

  console.log(
    "apply_harness: " + rounds + " round(s) × " + n + " job(s)/round · variant=" +
      variant + " · strict=" + strict
  );
  console.log("  (dummy data · localhost-only · no real server is ever contacted)");

  let browser;
  try {
    browser = await chromium.launch({ headless: !headed });
  } catch (err) {
    console.error("Failed to launch Chromium. Install it once with:\n  npx playwright install chromium\n\n" + err.message);
    process.exit(2);
  }

  const allRounds = [];
  try {
    const context = await browser.newContext();
    await guard.install(context, require("./mock/router"));
    const page = await context.newPage();

    for (let r = 0; r < rounds; r++) {
      // Fresh random sample each round: DB rows come back in a new RANDOM() order per
      // connection; the synthetic fallback varies via seed + round.
      const sample = jobs.sample({ atsFilter, n, matchedOnly: matchedDefault, seed: baseSeed + r });
      const results = [];
      for (let i = 0; i < sample.length; i++) {
        const job = sample[i];
        const tag = multi
          ? "  r" + (r + 1) + " [" + (i + 1) + "/" + sample.length + "]"
          : "  [" + (i + 1) + "/" + sample.length + "]";
        process.stdout.write(tag + " " + job.ats + " · " + job.company + " — " + job.title + " … ");
        const res = await runOne(page, job, variant);
        results.push(res);
        console.log(res.submit.ok ? "PASS" : "REJECT");
      }
      allRounds.push({ round: r, results });
    }
  } finally {
    try {
      await browser.close();
    } catch (_) {}
  }

  const outPath = multi
    ? (report.printRounds(allRounds), report.writeRounds(allRounds, { variant, atsFilter, blocked: guard.blocked.length }))
    : (report.print(allRounds[0].results), report.write(allRounds[0].results, { variant, atsFilter, blocked: guard.blocked.length }));

  if (guard.blocked.length) {
    console.log("  ⚠ " + guard.blocked.length + " request(s) BLOCKED (non-localhost). See blocked.log.");
    for (const b of guard.blocked.slice(0, 10)) console.log("    - " + b.method + " " + b.url);
  } else {
    console.log("  ✓ guard: 0 non-localhost requests (nothing leaked).");
  }
  console.log("  results written to " + outPath);

  if (strict) {
    const allResults = allRounds.flatMap((r) => r.results);
    const rejected = allResults.filter((r) => !r.submit.ok);
    if (rejected.length) {
      console.error("\n--strict: " + rejected.length + " submission(s) rejected by the mock. Exit 1.");
      process.exit(1);
    }
  }
}

main().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(3);
});
