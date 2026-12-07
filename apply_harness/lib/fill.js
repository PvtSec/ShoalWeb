// lib/fill.js — in-page orchestration: the harness's stand-in for content.js.
//
// Mirrors content.js's scan()+doFill() flow but with no UI, no persistence, and the ATS
// adapter forced to the one the harness loaded (the page host is localhost, so
// JA.Ats.detect() would otherwise return "generic"). Every JA.* call here is the real
// filler — discover → describe → plan → selectResume → resolve → execute — exactly as the
// extension runs it on a live form.
//
// Runs inside the page via page.evaluate(), so it may only reference globalThis.JA and the
// DOM; Node values come through as args.
"use strict";

// Fill the form on the current page. Returns a serializable result.
async function drive(page, atsId) {
  return page.evaluate(async (atsId) => {
    const JA = globalThis.JA;
    const U = JA.Util;
    const W = JA.Widgets;
    const adapter = JA.Ats.adapterFor(atsId);

    // The harness mounts no panel/settings overlay, so nothing on the page is "ours".
    const isOurs = () => false;

    try {
      const profile = await JA.Storage.getProfile();

      // ---- scan (port of content.js scan) ----
      const units = W.discover(document, isOurs);
      const infos = units.map((u) => JA.Matcher.describe(u, adapter));
      const { proposals, unmatched } = JA.Matcher.plan(infos, adapter);

      const resumeChoice = JA.Profile.selectResume(profile, adapter.jobTitle(document));

      // The resume upload is often an unlabelled file input; propose it explicitly if the
      // matcher did not reach it (same fallback as content.js).
      if (!proposals.some((p) => p.field.id === "resume")) {
        const el = adapter.resumeInput(document);
        const info = el && infos.find((i) => i.el === el);
        if (info && !proposals.some((p) => p.info === info)) {
          proposals.push({
            info, field: JA.Schema.get("resume"), score: 1, via: "ats",
            detail: "resume upload control", confident: true, ambiguous: false,
          });
        }
      }

      const ctx = {
        hasCountryCodeUnit: proposals.some((p) => p.field.id === "phoneCountryCode"),
        resumeChoice,
      };

      // Taught answers (answerBook) rescue questions the profile can't answer — both fields
      // the matcher left UNMATCHED and fields it PROPOSED to a schema field with no value
      // (e.g. "How did you hear about us?" proposed as referralSource but with no value). This
      // calls the SAME centralized resolver the real extension ships (JA.Profile.fromAnswerBook),
      // so the harness exercises the exact rescue logic users get, with no drift.
      const rules = (profile && profile.answerBook) || [];
      const TAUGHT = {
        id: "__taught", label: "Your saved answer", group: "taught",
        accepts: ["text", "longtext", "choice"], answerType: "auto",
        autocomplete: [], nameTokens: [], patterns: [], forbid: [], allow: [], strict: "low",
      };

      // For the harness, fill EVERY answerable row (not just confident ones) — the point is
      // to find where filling breaks, so coverage beats conservatism.
      let rows = proposals.map((proposal) => {
        let answer = JA.Profile.resolve(profile, proposal, ctx);
        if (!answer.ok) {
          const taught = JA.Profile.fromAnswerBook(proposal.info, rules);
          if (taught) answer = taught;
        }
        return { proposal, answer, checked: !!answer.ok, status: null, message: "" };
      });

      for (const info of unmatched) {
        if (info.kind === "file") continue; // never auto-attach unidentified files
        const taught = JA.Profile.fromAnswerBook(info, rules);
        if (!taught) continue; // no taught rule → leave it (a consent checkbox with no rule is the user's call)
        rows.push({
          proposal: { info, field: TAUGHT, score: 1, via: "taught", confident: true, ambiguous: false },
          answer: taught, checked: true, status: null, message: "",
        });
      }

      const chosen = rows.filter((r) => r.checked && r.answer.ok);
      const IDENTITY = new Set(["firstName", "lastName", "fullName", "preferredName", "email", "phone", "phoneCountryCode", "location"]);

      // ---- fill (port of content.js doFill) ----
      const resumeRow = chosen.find((r) => r.proposal.field.id === "resume");
      let resumeAttached = false;

      if (resumeRow) {
        const stored = resumeChoice && resumeChoice.resume ? await JA.Storage.getResumeBytes(resumeChoice.resume.id) : null;
        const file = JA.Storage.bytesToFile(stored);
        const res = await JA.Fill.execute(resumeRow.proposal, resumeRow.answer, { file });
        resumeRow.status = res.status;
        resumeRow.message = res.message;
        resumeAttached = res.status === "filled";
        if (resumeAttached) {
          // Give the (mocked) ATS a moment to populate identity fields from the "parsed" resume.
          const watch = chosen.filter((r) => IDENTITY.has(r.proposal.field.id)).map((r) => r.proposal.info.unit);
          const start = Date.now();
          while (Date.now() - start < 1200) {
            if (watch.some((u) => U.norm(W.readValue(u)))) break;
            await U.sleep(120);
          }
        }
      }

      for (const row of chosen) {
        if (row === resumeRow) continue;
        if (IDENTITY.has(row.proposal.field.id) && U.norm(W.readValue(row.proposal.info.unit))) {
          row.status = "needs-you";
          row.message = "ATS already populated this from the resume — left as is";
          continue;
        }
        const res = await JA.Fill.execute(row.proposal, row.answer, {});
        row.status = res.status;
        row.message = res.message;
        await U.sleep(30);
      }

      const fields = rows
        .filter((r) => r.checked)
        .map((r) => ({
          fieldId: r.proposal.field.id,
          via: r.proposal.via || null,
          label: r.proposal.field.label,
          question: r.proposal.info.label || "",
          status: r.status,
          message: r.message || "",
          value: r.answer && r.answer.value ? String(r.answer.value).slice(0, 200) : "",
        }));

      const count = (s) => fields.filter((x) => x.status === s).length;
      return {
        ok: true,
        ats: atsId,
        resumeAttached,
        fields,
        summary: {
          total: fields.length,
          filled: count("filled"),
          needsYou: count("needs-you"),
          failed: count("failed"),
        },
      };
    } catch (err) {
      return { ok: false, ats: atsId, error: (err && err.message) ? err.message : String(err) };
    }
  }, atsId);
}

// Click the form's submit button and wait for the mock to record its verdict on
// window.__submitResult (set by each mock form's submit handler).
async function triggerSubmit(page, timeoutMs = 8000) {
  await page.click('button[type="submit"], input[type="submit"]').catch(() => {});
  try {
    await page.waitForFunction(() => window.__submitResult != null, { timeout: timeoutMs });
  } catch (_) {
    return null; // submit never reached the mock (e.g. JS error in the form) — caller reports it
  }
  return page.evaluate(() => window.__submitResult);
}

module.exports = { drive, triggerSubmit };
