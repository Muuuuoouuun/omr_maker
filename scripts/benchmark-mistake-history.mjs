// node scripts/benchmark-mistake-history.mjs
// Local CPU only: no network, storage, student data, API or rendering time.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = new URL("../", import.meta.url);
const file = "src/lib/mistakeHistory.ts";
const baseline = "97097255e250a34c742c775a717e3cbd60c5a856";

// Bundle each version identically, including the current subject resolver.
// The shipped baseline has no runtime imports. Read it directly from Git.
async function compile(shipped = false) {
    const entry = fileURLToPath(new URL(file, root));
    const result = await build({
        root: fileURLToPath(root), configFile: false, envDir: false, logLevel: "error",
        plugins: shipped ? [{
            name: "shipped-mistake-history",
            load(id) {
                if (id.replaceAll("\\", "/") === entry.replaceAll("\\", "/")) {
                    return execFileSync("git", ["show", baseline + ":" + file], { cwd: root, encoding: "utf8" });
                }
            },
        }] : [],
        build: { target: "es2022", write: false, minify: false, lib: { entry, formats: ["es"] } },
    });
    const { output } = Array.isArray(result) ? result[0] : result;
    assert.equal(output.length, 1);
    return import("data:text/javascript;base64," + Buffer.from(output[0].code).toString("base64"));
}

const previous = await compile(true);
const current = await compile();
assert.equal(previous.buildRelatedMistakeIndex, undefined);

function fixtures(size) {
    let seed = 20261219;
    function draw(n) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return Math.floor((seed / 2 ** 32) * n);
    }
    function sitting(day) {
        const id = "a" + day;
        const examId = "e" + day;
        const finishedAt = new Date(Date.UTC(2026, 0, 1 + day)).toISOString();
        const questionResults = Array.from({ length: 30 }, (_, i) => {
            const n = i + 1;
            const subject = day % 5 === 1 ? "영어" : "수학";
            const concept = draw(60);
            const status = day === size ? "wrong" : draw(10) < 6 ? "correct" : draw(10) ? "wrong" : "unanswered";
            return {
                attemptId: id, examId, organizationId: "o", studentProfileId: "s", studentId: "s",
                questionId: n, questionNumber: n, canonicalQuestionId: examId + ":" + n,
                status, score: 3, selectedAnswer: status === "correct" ? 1 : status === "wrong" ? 2 : undefined,
                correctAnswer: 1, finishedAt, subject, concept: "개념" + concept,
                unit: "단원" + Math.floor(concept / 5), skill: "기능" + draw(12),
                prerequisites: concept > 0 ? ["개념" + (concept - 1)] : [],
                mistakeTypes: draw(3) ? ["유형" + draw(10)] : [],
            };
        });
        return {
            id, examId, organizationId: "o", studentProfileId: "s", studentId: "s",
            finishedAt, status: "completed", questionResults,
            questionTimings: questionResults.map(({ questionId, questionNumber }) => ({
                questionId, questionNumber, revisitCount: draw(3), answerChangeCount: draw(4),
            })),
        };
    }
    return { history: Array.from({ length: size }, (_, i) => sitting(i)), selected: sitting(size) };
}

function measure(size) {
    const { history, selected } = fixtures(size);
    const rows = selected.questionResults.slice(0, 12);
    const lookup = row => previous.relatedMistakes(selected, row, history);
    const index = current.buildRelatedMistakeIndex(selected, history);
    for (const row of rows) assert.deepStrictEqual(index.query(row), lookup(row));
    const runs = [];
    function baselineMs() {
        const start = performance.now();
        for (const row of rows) lookup(row);
        return performance.now() - start;
    }
    function indexedMs() {
        const start = performance.now();
        const fresh = current.buildRelatedMistakeIndex(selected, history);
        const built = performance.now();
        for (const row of rows) fresh.query(row);
        const end = performance.now();
        return { build: built - start, indexed: end - built, total: end - start };
    }
    // Alternate execution order. Exclude warmup and compare equal output.
    for (let n = 0; n < 24; n++) {
        const run = n % 2 ? { ...indexedMs(), original: baselineMs() } : { original: baselineMs(), ...indexedMs() };
        if (n >= 4) runs.push(run);
    }
    const median = field => {
        const times = runs.map(run => run[field]).sort((a, b) => a - b);
        const middle = times.length / 2;
        return (times[middle - 1] + times[middle]) / 2;
    };
    const ms = value => +value.toFixed(3);
    return {
        attempts: size, questions: size * 30, missed: index.query(rows[0]).inspected, lookups: rows.length,
        originalMsPerQuery: ms(median("original") / rows.length),
        indexBuildMs: ms(median("build")),
        indexedMsPerQuery: ms(median("indexed") / rows.length),
        querySpeedup: ms(median("original") / median("indexed")),
        speedupIncludingBuild: ms(median("original") / median("total")),
    };
}

console.log(JSON.stringify({ baseline, node: process.version, medianTrials: 20, results: [60, 200].map(measure) }, null, 2));
