// lib/report.js — aggregate per-job results into a console table + results.json.
//
// A job "result" combines the fill outcome (from lib/fill.js drive()) with the mock submit
// verdict (from triggerSubmit). The interesting number is the submit verdict: 201 means every
// required field the mock declared was filled; 422 lists what is still empty — the actionable
// signal for improving autofill_extension/lib/*.
"use strict";

const fs = require("fs");
const path = require("path");

const RESULTS_JSON = path.join(__dirname, "..", "results.json");

function combine(job, fillResult, submitVerdict) {
  const fill = fillResult || {};
  const submit = submitVerdict || null;
  return {
    ats: job.ats,
    company: job.company,
    title: job.title,
    location: job.location,
    jobId: job.jobId,
    fillOk: !!fill.ok,
    fillError: fill.error || null,
    resumeAttached: !!fill.resumeAttached,
    summary: fill.summary || { total: 0, filled: 0, needsYou: 0, failed: 0 },
    submit: submit
      ? { status: submit.status, ok: !!(submit.body && submit.body.ok), missing: (submit.body && submit.body.missing) || [] }
      : { status: 0, ok: false, missing: ["__no-submit-result"] },
    fields: fill.fields || [],
  };
}

function print(results) {
  console.log("");
  console.log("=".repeat(72));
  console.log("  APPLY HARNESS — " + results.length + " mock application(s), dummy data");
  console.log("=".repeat(72));

  for (const r of results) {
    const tag = r.submit.ok ? "PASS" : "REJECT";
    const s = r.summary;
    const head =
      "[" + tag + "] " + r.ats + " · " + r.company + " — " + r.title + "  (" + r.location + ")";
    console.log("");
    console.log(head);
    if (!r.fillOk) {
      console.log("  fill error: " + r.fillError);
      continue;
    }
    console.log(
      "  fields: " +
        s.filled +
        " filled · " +
        s.needsYou +
        " needs-you · " +
        s.failed +
        " failed (of " +
        s.total +
        ")   resume: " +
        (r.resumeAttached ? "attached" : "—")
    );
    console.log(
      "  submit: HTTP " + r.submit.status + (r.submit.ok ? " (accepted by mock)" : " (rejected by mock)")
    );
    if (r.submit.missing && r.submit.missing.length) {
      console.log("  missing required: " + r.submit.missing.join(", "));
    }
    // Surface fields that did not fill cleanly — the concrete to-do list for the filler.
    const rough = (r.fields || []).filter((f) => f.status !== "filled");
    if (rough.length) {
      for (const f of rough) {
        console.log("    - " + f.status + ": " + f.fieldId + "  «" + (f.question || f.label) + "»  " + (f.message || ""));
      }
    }
  }

  // Totals.
  const total = results.length;
  const pass = results.filter((r) => r.submit.ok).length;
  const reject = total - pass;
  const filled = results.reduce((a, r) => a + (r.summary.filled || 0), 0);
  const needsYou = results.reduce((a, r) => a + (r.summary.needsYou || 0), 0);
  const failed = results.reduce((a, r) => a + (r.summary.failed || 0), 0);

  console.log("");
  console.log("-".repeat(72));
  console.log(
    "  submits: " + pass + "/" + total + " accepted   |   fields: " +
      filled + " filled, " + needsYou + " needs-you, " + failed + " failed"
  );
  if (reject) console.log("  rejected submissions: " + reject + " (see per-job 'missing required' above)");
  console.log("-".repeat(72));
  console.log("");
}

function write(results, extra) {
  const payload = Object.assign(
    {
      generatedAt: new Date().toISOString(),
      note: "Sandboxed dry-run against MOCK ATS forms on localhost. No real server was contacted. Dummy data only.",
      totals: {
        jobs: results.length,
        accepted: results.filter((r) => r.submit.ok).length,
        rejected: results.filter((r) => !r.submit.ok).length,
      },
    },
    extra || {}
  );
  payload.results = results;
  fs.writeFileSync(RESULTS_JSON, JSON.stringify(payload, null, 2));
  return RESULTS_JSON;
}

// ---- multi-round aggregation (verify across several random samples) ----

function tally(results) {
  const byAts = {};
  const missing = {};
  let pass = 0;
  for (const r of results) {
    const a = r.ats || "unknown";
    if (!byAts[a]) byAts[a] = { pass: 0, total: 0 };
    byAts[a].total++;
    if (r.submit.ok) {
      pass++;
      byAts[a].pass++;
    }
    for (const m of r.submit.missing || []) missing[m] = (missing[m] || 0) + 1;
  }
  return { pass, total: results.length, byAts, missing };
}

function printRounds(allRounds) {
  const R = allRounds.length;
  console.log("");
  console.log("=".repeat(72));
  console.log("  APPLY HARNESS — " + R + " round(s) of random mock applications, dummy data");
  console.log("=".repeat(72));

  for (const rnd of allRounds) {
    const t = tally(rnd.results);
    const atsBits = Object.keys(t.byAts)
      .sort()
      .map((a) => {
        const x = t.byAts[a];
        return a + " " + x.pass + "/" + x.total + (x.pass === x.total ? " ✓" : x.pass === 0 ? " ✗" : "");
      });
    console.log(
      "  round " +
        (rnd.round + 1) +
        " (" +
        t.total +
        " jobs): " +
        t.pass +
        " PASS / " +
        (t.total - t.pass) +
        " REJECT   [" +
        atsBits.join("   ") +
        "]"
    );
  }

  const all = allRounds.flatMap((r) => r.results);
  const tot = tally(all);
  const pct = Math.round((100 * tot.pass) / Math.max(1, tot.total));
  console.log("");
  console.log("-".repeat(72));
  console.log(
    "  CROSS-ROUND: " +
      tot.total +
      " applications · " +
      tot.pass +
      " PASS / " +
      (tot.total - tot.pass) +
      " REJECT (" +
      pct +
      "%)"
  );
  console.log("  per ATS:");
  for (const a of Object.keys(tot.byAts).sort()) {
    const x = tot.byAts[a];
    const pp = Math.round((100 * x.pass) / Math.max(1, x.total));
    // Flakiness: did this ATS give a PASS in some round and a REJECT in another?
    let mixed = false;
    for (const rnd of allRounds) {
      const bx = tally(rnd.results).byAts[a];
      if (bx && bx.pass > 0 && bx.pass < bx.total) mixed = true;
    }
    console.log(
      "    " + a.padEnd(16) + " " + x.pass + "/" + x.total + " (" + pp + "%)" + (mixed ? "   ⚠ mixed verdict across rounds" : "")
    );
  }
  const missEntries = Object.entries(tot.missing).sort((a, b) => b[1] - a[1]);
  if (missEntries.length) {
    console.log("  recurring unfilled required fields:");
    for (const [name, count] of missEntries) console.log("    " + name + "  (" + count + "×)");
  }
  console.log("-".repeat(72));
  console.log("");
}

function writeRounds(allRounds, extra) {
  const all = allRounds.flatMap((r) => r.results);
  const tot = tally(all);
  const payload = Object.assign(
    {
      generatedAt: new Date().toISOString(),
      note: "Sandboxed multi-round dry-run against MOCK ATS forms on localhost. No real server was contacted. Dummy data only.",
      rounds: allRounds.length,
      totals: {
        applications: tot.total,
        accepted: tot.pass,
        rejected: tot.total - tot.pass,
        perAts: tot.byAts,
        recurringMissing: tot.missing,
      },
    },
    extra || {}
  );
  payload.roundResults = allRounds.map((r) => ({ round: r.round, results: r.results }));
  fs.writeFileSync(RESULTS_JSON, JSON.stringify(payload, null, 2));
  return RESULTS_JSON;
}

module.exports = { combine, print, write, printRounds, writeRounds, tally, RESULTS_JSON };
