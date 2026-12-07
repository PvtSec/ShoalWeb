// lib/jobs.js — read-only job sampler.
//
// The harness exercises MOCK forms, so a "job" is really just a label: which ATS form to
// render plus a realistic company/title/location for the report. We prefer real tuples read
// READ-ONLY from repo/data/jobs.db (matched+open, ATS variety) and fall back to synthetic
// specs so the harness always runs even with an empty/legacy/stale DB. No data is written.
//
// Only ATS with a mock form (greenhouse, lever, ashby, workable, smartrecruiters) are sampled
// by name; anything else renders via the generic mock.
"use strict";

const path = require("path");
const fs = require("fs");

const MOCK_ATS = ["greenhouse", "lever", "ashby", "workable", "smartrecruiters"];

const SYNTH = {
  companies: ["Acme Security", "Nimbus Labs", "Ironpeak", "Sentinel Cloud", "Halcyon", "Northbridge", "Cinder", "Vector AI", "Bluehawk", "Mesa Systems"],
  titles: [
    "Senior Security Engineer", "Application Security Engineer", "Detection Engineer",
    "SOC Analyst", "DevSecOps Engineer", "GRC Analyst", "Cloud Security Engineer",
    "Penetration Tester", "Security Automation Engineer", "Threat Intelligence Analyst",
  ],
  locations: ["Remote", "Bengaluru, IN", "Berlin, DE", "Singapore", "Austin, TX", "London, UK", "Sydney, AU"],
};

// Deterministic pseudo-random so two runs with the same seed sample the same specs. Avoids
// Math.random for reproducible bug reports.
function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function synthetic({ atsFilter, n, seed }) {
  const rng = mulberry(seed);
  const pool = atsFilter && MOCK_ATS.includes(atsFilter) ? [atsFilter] : MOCK_ATS;
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({
      ats: pool[i % pool.length],
      company: pick(SYNTH.companies),
      title: pick(SYNTH.titles),
      location: pick(SYNTH.locations),
      jobId: "synth_" + i,
      url: "",
      source: "synthetic",
    });
  }
  return out;
}

// Try a read-only query against candidate DB paths. Returns rows or null.
// Open the DB once and load a small random pool PER ATS so the harness spreads N across all
// mock forms (a single ORDER BY RANDOM over a greenhouse-heavy table would only ever exercise
// greenhouse). Returns a Map ats -> [spec] drawn from real rows, matched-first-then-open.
function loadDbPool(atsList, perAts, matchedOnly) {
  const dbPath = path.join(__dirname, "..", "..", "repo", "data", "jobs.db");
  let Database;
  try {
    Database = require("better-sqlite3");
  } catch (_) {
    return null; // dependency not installed — synthetic covers it
  }
  if (!fs.existsSync(dbPath)) return null;

  const pool = new Map();
  let db;
  try {
    db = new Database(dbPath, { readonly: true, fileMustExist: true });
    const cols = new Set(db.prepare("PRAGMA table_info(jobs)").all().map((r) => r.name));
    for (const need of ["ats", "job_id", "url", "matched"]) {
      if (!cols.has(need)) throw new Error("missing column " + need);
    }
    const hasClosed = cols.has("closed") && cols.has("hidden");
    const extra = hasClosed ? "AND closed = 0 AND hidden = 0" : "";
    const sql = "SELECT ats, company, job_id, title, location, url FROM jobs WHERE ats = ? AND matched = ? "
      + extra + " ORDER BY RANDOM() LIMIT ?";
    const toSpec = (r) => ({
      ats: String(r.ats), company: String(r.company || "Mock Co"),
      title: String(r.title || "Software Engineer"), location: String(r.location || "Remote"),
      jobId: String(r.job_id || "0"), url: String(r.url || ""), source: "db",
    });
    for (const ats of atsList) {
      let rows = matchedOnly ? db.prepare(sql).all(ats, 1, perAts) : [];
      if (!rows.length) rows = db.prepare(sql).all(ats, 0, perAts); // relax to open
      if (rows.length) pool.set(ats, rows.map(toSpec));
    }
  } catch (_) {
    // stale/legacy schema or read error → synthetic covers it
  } finally {
    try {
      if (db) db.close();
    } catch (_) {}
  }
  return pool;
}

function synthTuple(ats, rng, i) {
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  return {
    ats,
    company: pick(SYNTH.companies),
    title: pick(SYNTH.titles),
    location: pick(SYNTH.locations),
    jobId: "synth_" + ats + "_" + i,
    url: "",
    source: "synthetic",
  };
}

// sample({ atsFilter, n, matchedOnly, seed })
//
// Spreads N specs across the target ATS list (cycling), preferring real DB tuples per ATS and
// falling back to synthetic per ATS. So `--n 10` with no filter yields ~2 of each mock ATS,
// not 10 of whichever the DB happens to be heavy on.
function sample(opts) {
  const n = Math.max(1, opts.n || 5);
  const matchedOnly = opts.matchedOnly !== false;
  const seed = opts.seed || 12345;
  const rng = mulberry(seed);

  const targetATS =
    opts.atsFilter ? [opts.atsFilter] : MOCK_ATS;

  const perAts = Math.ceil(n / targetATS.length) + 2;
  const pool = loadDbPool(targetATS, perAts, matchedOnly) || new Map();
  const counters = new Map(); // synthetic de-dup index per ats

  const out = [];
  for (let i = 0; i < n; i++) {
    const ats = targetATS[i % targetATS.length];
    const bucket = pool.get(ats);
    if (bucket && bucket.length) {
      out.push(bucket.shift());
    } else {
      const k = counters.get(ats) || 0;
      counters.set(ats, k + 1);
      out.push(synthTuple(ats, rng, k));
    }
  }
  return out;
}

module.exports = { sample, MOCK_ATS, synthetic, synthTuple };
