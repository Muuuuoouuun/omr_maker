// Run from repository root. No network unless explicitly requested with --live.
// The only inputs to this runner are the synthetic pen movements checked in here.
import { createServer } from "vite";
import { buildHoldoutFixtures } from "./ink-diagnosis-fixtures/holdout.mjs";
import { buildReadingHoldoutFixtures } from "./ink-diagnosis-fixtures/reading-holdout.mjs";
import { createCanvas } from "canvas";
import { buildInkFixtures } from "./ink-diagnosis-fixtures/index.mjs";
import { buildLanguageFixtures } from "./ink-diagnosis-fixtures/languages.mjs";
import { resolve } from "node:path";
import { writeFile, mkdir } from "node:fs/promises";
import { performance } from "node:perf_hooks";

const option = name => process.argv.find(arg => arg.startsWith("--" + name + "="))?.split("=")[1];
const live = process.argv.includes("--live");
const out = option("out");
const seed = Number(option("seed") ?? 741);
const ids = new Set(option("cases")?.split(",") ?? []);
const stance = process.argv.includes("--stance");
const holdout = process.argv.includes("--holdout");
const compare = process.argv.includes("--compare");
const paired = compare || process.argv.includes("--paired");
const retake = stance || paired || process.argv.includes("--retake");
const images = process.argv.includes("--images");
const languages = process.argv.includes("--languages");
if (stance && (holdout || paired)) throw new Error("--stance is a separate retake set. Omit --holdout, --paired and --compare.");
const build = stance ? (await import("./ink-diagnosis-fixtures/stance.mjs")).buildStanceFixtures
    : paired ? (await import("./ink-diagnosis-fixtures/paired.mjs")).buildPairedFixtures
    : languages && holdout ? buildReadingHoldoutFixtures : languages ? buildLanguageFixtures
    : holdout ? buildHoldoutFixtures : buildInkFixtures;
const fixtures = build(seed).filter(item => !ids.size || ids.has(item.id));
const originals = compare ? new Map([...buildInkFixtures(seed), ...buildLanguageFixtures(seed)].map(item => [item.id, item])) : null;
if (!Number.isSafeInteger(seed) || !fixtures.length || (ids.size && fixtures.length !== ids.size)) throw new Error("Invalid fixture selection");
if (live && !process.env.ANTHROPIC_API_KEY) throw new Error("Set ANTHROPIC_API_KEY for synthetic vision evaluation.");
if (out) await mkdir(out, { recursive: true, mode: 0o700 });

function sameStrokes(step, expected) {
    if (!step || !expected?.length) return false;
    const observed = new Set(step.fragments.map(fragment => fragment.strokeNumber));
    return observed.size === expected.length && expected.every(n => observed.has(n));
}

function problemPage({ region, problemText }) {
    const w = 595, h = 842;
    const page = createCanvas(w, h, "pdf");
    const ctx = page.getContext("2d");
    // Keep the question's visible glyphs inspectable in the PDF for the
    // final local check. The provider receives only the rasterized crop.
    if (stance) ctx.textDrawingMode = "glyph";
    ctx.font = "11px Noto Sans CJK KR, sans-serif";
    ctx.fillStyle = "#102535";
    let line = "", y = region.y * h + 17;
    function write() {
        ctx.fillText(line.trim(), region.x * w + 6, y);
        y += 15;
        line = "";
    }
    for (const row of stance ? problemText.split("\n") : [problemText]) {
        for (const word of row.split(" ")) {
            if (ctx.measureText(line + word).width > w * region.width - 14) write();
            line += word + " ";
        }
        write();
    }
    return new Uint8Array(page.toBuffer());
}

const vite = await createServer({
    configFile: false, envDir: false, appType: "custom", logLevel: "error",
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    resolve: { alias: { "@": resolve("src"), "next/dist/compiled/server-only": resolve("node_modules/next/dist/compiled/server-only/empty.js") } },
});
try {
    const { extractInkEvidence, hasSubstantiveInk } = await vite.ssrLoadModule("/src/lib/inkDiagnosis/geometry.ts");
    const { renderInkSheet, cropProblemPdf } = await vite.ssrLoadModule("/src/lib/inkDiagnosis/render.server.ts");
    const { analyzeInkVision, checkPrintedChoices } = await vite.ssrLoadModule("/src/lib/inkDiagnosis/vision.server.ts");
    const results = [];
    let next = 0;
    async function runWorker() {
        while (next < fixtures.length) {
            const item = fixtures[next++];
            const started = performance.now();
            const evidence = extractInkEvidence(item.drawings, item.region);
            const language = item.subject === "korean" || item.subject === "english";
            const problem = images ? await cropProblemPdf(problemPage(item), item.region, [], language) : null;
            if (images && !problem) throw new Error("Could not render synthetic PDF");
            if (out && problem) await writeFile(resolve(out, item.id + "-problem.png"), Buffer.from(problem.png, "base64"));
            if (evidence.truncated) throw new Error("Could not evaluate a truncated synthetic drawing");
            const substantive = hasSubstantiveInk(evidence);
            const inkPng = substantive ? await renderInkSheet(evidence, problem?.pageRatio) : null;
            if (substantive && !inkPng) throw new Error("Could not render synthetic drawing");
            const stepIds = evidence.steps.map(step => step.id);
            if (out && inkPng) await writeFile(resolve(out, item.id + ".png"), Buffer.from(inkPng, "base64"));
            const original = originals?.get(item.originalId);
            if (compare && !original) throw new Error("Missing paired fixture");
            const prior = original && extractInkEvidence(original.drawings, original.region);
            if (prior?.truncated) throw new Error("Could not evaluate a truncated prior drawing");
            const priorPng = prior && hasSubstantiveInk(prior) ? await renderInkSheet(prior, problem?.pageRatio) : null;
            if (out && priorPng) await writeFile(resolve(out, item.id + "-prior.png"), Buffer.from(priorPng, "base64"));
            const previous = priorPng ? {
                inkPng: priorPng, stepIds: prior.steps.map(step => step.id),
                selectedAnswer: original.selectedAnswer, sitting: "original",
            } : undefined;
            const eligible = !!inkPng && (!compare || !!previous);
            const ready = performance.now();
            const { answerType, selectedAnswer, correctAnswer, problemText } = item;
            const input = {
                inkPng, stepIds, answerType, selectedAnswer, correctAnswer,
                subject: item.subject ?? "math", sitting: retake ? "retake" : "original",
                ...(previous && { previous }),
                ...(process.argv.includes("--ink-only") ? {} : problem ? { problemPng: problem.png } : { problemText }),
            };
            const result = live && eligible ? await analyzeInkVision(input) : { status: eligible ? "local" : "no_ink" };
            const { expected } = item;
            const found = result.diagnosis && checkPrintedChoices(input, result.diagnosis, problem?.matchPrint);
            const line = evidence.steps.find(step => step.id === found?.stepId);
            const expectedStrokes = expected.kind === "transfer" ? expected.lineStrokeNumbers.at(-1) : expected.strokeNumbers;
            const exact = (!eligible && expected.kind === "abstain") || (found?.kind === expected.kind &&
                (found.kind === "abstain" ? !line : sameStrokes(line, expectedStrokes)));
            const link = expected.link;
            const priorLine = prior?.steps.find(step => step.id === found?.comparison?.priorStepId);
            const linkExact = exact && (!link ? !found?.comparison : found?.comparison?.change === link.change
                && sameStrokes(priorLine, original?.expected.lineStrokeNumbers[link.priorLine - 1]));
            const record = {
                id: item.id, subject: item.subject ?? "math", kind: expected.kind, expectedLine: expected.line, steps: stepIds.length,
                renderMs: Math.round((ready - started) * 10) / 10, responseMs: Math.round(performance.now() - ready),
                status: result.status, diagnosis: found, usage: result.usage, exact: !!exact,
                ...(stance && { family: expected.family, variant: expected.variant, skill: expected.skill, reason: expected.reason,
                    printedChoiceDetected: !!problem?.matchPrint?.isBareChoice?.(expected.lines[0]),
                    withheldCopy: found !== result.diagnosis,
                    printedEvidence: expected.evidence }),
                ...(compare && { expectedLink: link, linkExact: !!linkExact }),
            };
            console.log(item.id, record.steps, record.status, found?.kind ?? "", found?.stepId ?? "", live ? record.exact : "", record.responseMs,
                ...(stance ? [record.kind, record.expectedLine ?? "-", record.skill, record.reason] : []));
            results.push(record);
        }
    }
    await Promise.all(Array.from({ length: 3 }, runWorker));
    results.sort((a,b) => a.id.localeCompare(b.id));
    const elapsed = results.filter(r => r.status === "ok").map(r => r.responseMs).sort((a,b) => a-b);
    const middle = Math.floor(elapsed.length / 2);
    const medianMs = elapsed.length % 2 ? elapsed[middle] : elapsed.length
        ? (elapsed[middle - 1] + elapsed[middle]) / 2 : undefined;
    const summary = {
        seed, holdout, images, languages, retake, paired, compare, model: live ? process.env.OMR_INK_MODEL || "claude-opus-5-5" : null,
        cases: results.length, ...(stance && { stance: true }), ...(live ? {
            exact: results.filter(r => r.exact).length,
            providerResponses: elapsed.length,
            medianMs, p95Ms: elapsed[Math.ceil(elapsed.length * .95) - 1],
            falsePositiveControls: results.filter(r => r.kind === "abstain" && r.diagnosis?.stepId != null).length,
            ...(compare && {
                exactPairs: results.filter(r => r.linkExact).length,
                expectedLinks: results.filter(r => r.expectedLink).length,
                exactLinks: results.filter(r => r.expectedLink && r.linkExact).length,
                exactNoLinkControls: results.filter(r => !r.expectedLink && r.linkExact).length,
                reportedLinks: results.filter(r => r.diagnosis?.comparison).length,
                unsafeLinks: results.filter(r => !r.expectedLink && r.diagnosis?.comparison).length,
            }),
        } : {}),
    };
    console.log(JSON.stringify(summary));
    if (out) await writeFile(resolve(out, "results.json"), JSON.stringify({ summary, results }, null, 2));
    if (live && results.some(r => !["ok","no_ink"].includes(r.status))) process.exitCode = 1;
} finally {
    await vite.close();
}
