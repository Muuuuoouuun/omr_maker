// Local public PDFs + synthetic pen gestures only. No saved images, answer keys or free-form model text.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { csatPairs, drawCsatPair } from "./ink-diagnosis-fixtures/csat-pairs.mjs";

const usage = [
    "node scripts/evaluate-ink-csat.mjs --dir <2027 PDF 폴더> [--prior-dir output/pdf] [--mode compare|original|retake|all] [--live|--benchmark]",
    "2027학년도 수능 원본 6개가 필요합니다. math.pdf, math-key.pdf, kor.pdf, kor-key.pdf, eng.pdf, eng-key.pdf",
    "이전 국어 시험은 2025학년도-수능-국어-언어와매체-홀수형.pdf 또는 2026년도의 같은 이름을 사용합니다.",
    "기본값은 compare입니다. 오프라인에서는 문항과 합성 필기만 검증합니다.",
    "--benchmark는 두 풀이를 준비하는 시간만 측정합니다. compare 모드에서만 사용할 수 있으며 외부 AI를 호출하지 않습니다.",
    "--live와 ANTHROPIC_API_KEY를 함께 쓰면 문항·지문 이미지, 합성 필기와 채점값을 Anthropic으로 보냅니다.",
    "모드별로 각 문항에 1회씩 과금될 수 있습니다. all은 3개 모드를 실행합니다.",
].join("\n");

const editions = [
    [2027, "math", "수학", "math", "bb8b8a8cf982d208f75a0114b9c9ada2cd438c5a658c46ae72df527478fff22f",
        "34bbb012361c73ec829c9f11c5f758c94c81619a56cbe1984f85b93c6dc16ab5"],
    [2027, "korean", "국어", "kor", "6d9560b193a4e68d61a356215447f5268408793615ba013f777ac309ce109b84",
        "201fd57b6ff7c3959304b764fd0d3581ecf22d9fa5b8c3cff5c49887d6e2ad65"],
    [2027, "english", "영어", "eng", "139f0f9e0a746948a982ff1b37418f808130132000b5435e6a9c101a81a4ec2f",
        "716c0ef7bfd63b57b92830df6d625327769e43f219b6a344c1e16e255f8075e4"],
    [2025, "korean", "국어", "2025학년도-수능-국어-언어와매체-홀수형", "da9e754404f5042a4bdb66e6e05a8f8bc4c53faf7d8f47751129e02ae5b500e8"],
    [2026, "korean", "국어", "2026학년도-수능-국어-언어와매체-홀수형", "83463364ce6db297754b3b434294464c59abddfe004a8e6397732e5b6cd05746"],
];

// Verify every selected file before parsing or making the first paid request.
// Pass exactly these bytes to PDF.js, without reopening any user-provided path.
function readEdition(dir, names, digest, optional = false) {
    const files = readdirSync(dir).filter(f => names.includes(f.normalize("NFC")));
    if (optional && !files.length) return;
    if (files.length !== 1) throw Error(names[0] + " 파일을 하나만 지정하세요.");
    const fd = openSync(join(dir, files[0]), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error(names[0] + " PDF 형식 오류");
        const bytes = readFileSync(fd);
        if (createHash("sha256").update(bytes).digest("hex") !== digest) throw Error(names[0] + " SHA-256 불일치");
        return bytes;
    } finally {
        closeSync(fd);
    }
}

async function compile(app, { year, name, stem, paper, key, examId }) {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const assets = resolve("node_modules/pdfjs-dist");
    const open = data => getDocument({
        data: new Uint8Array(data), verbosity: 0, useWorkerFetch: false, enableXfa: false,
        useSystemFonts: false, disableFontFace: true, useWasm: false, cMapPacked: true,
        cMapUrl: join(assets, "cmaps") + sep, standardFontDataUrl: join(assets, "standard_fonts") + sep,
    });
    const doc = open(paper), answers = key && open(key);
    try {
        const imported = await app.prepareCsatImport(await doc.promise, answers ? await answers.promise : null,
            { subject: name, form: "홀수", option: key ? 0 : 1 });
        assert.ok(imported.title.startsWith(year + "학년도"));
        let questions = imported.questions;
        if (!key) {
            // Historical selected booklets have no separate key PDF. Only use the edition's grading fields.
            const { buildKoreanExamFixture } = await import("./korean-exam-fixture-core.mjs");
            const exam = buildKoreanExamFixture().exams.find(e => e.id === examId);
            assert.equal(exam.pdfDataRef.name, stem + ".pdf");
            questions = questions.map(q => {
                const { answer, score } = exam.questions.find(x => x.number === q.number && x.id === q.id);
                return { ...q, answer, score };
            });
        }
        assert.equal(questions.reduce((sum, q) => sum + q.score, 0), 100);
        return { exam: { id: examId, title: imported.title, questions }, bytes: new Uint8Array(await imported.file.arrayBuffer()) };
    } finally {
        await Promise.all([doc.destroy(), answers?.destroy()]);
    }
}

async function preparePair(app, { exam, bytes }, item) {
    const { number, subject } = item;
    const rows = app.buildQuestionResults(exam, {
        id: "original", answers: { [number]: item.original }, finishedAt: "2026-12-10T00:00:00Z",
    });
    const retake = app.buildQuestionResults(exam, {
        id: "retake", answers: { [number]: item.retake }, finishedAt: "2026-12-17T00:00:00Z",
        retake: { sourceAttemptId: "original", mode: "wrong", questionIds: [number] },
    });
    const row = rows.find(q => q.questionNumber === number);
    assert.ok(row.status === "wrong" && retake.length === 1 && retake[0].correctAnswer === row.correctAnswer);
    assert.equal(retake[0].status, item.change === "different" ? "wrong" : "correct");
    const region = app.resolveInkRegion(row, rows);
    assert.ok(region);
    assert.deepEqual(region, app.resolveInkRegion(retake[0], retake));
    const passages = app.resolvePrintedPassageRegions(row, rows) ?? [];
    assert.deepEqual(passages, row.passagePdfRegions ?? []);
    const crop = await app.cropProblemPdf(bytes, region, passages, true);
    assert.ok(crop?.png && (subject === "math" || crop.matchPrint));
    assert.equal(crop.passagePngs?.length ?? 0, passages.length);
    async function sheet(sitting, selectedAnswer) {
        const { drawings, groups } = drawCsatPair(item, region, sitting === "retake");
        const ink = app.extractInkEvidence(drawings, region);
        assert.ok(app.hasSubstantiveInk(ink) && !ink.truncated);
        assert.deepEqual(ink.steps.map(s => s.fragments.map(f => f.strokeNumber)), groups);
        const inkPng = await app.renderInkSheet(ink, crop.pageRatio);
        assert.ok(inkPng);
        return { inkPng, stepIds: ink.steps.map(s => s.id), sitting, selectedAnswer };
    }
    const previous = await sheet("original", row.selectedAnswer);
    const current = await sheet("retake", retake[0].selectedAnswer);
    assert.ok(previous.stepIds.includes(item.priorStepId) && current.stepIds.includes(item.stepId));
    const print = {
        subject, answerType: row.answerType ?? "choice", correctAnswer: row.correctAnswer, problemPng: crop.png,
        ...(passages.length ? { passagePngs: crop.passagePngs } : {}),
    };
    const inputs = { original: { ...print, ...previous }, retake: { ...print, ...current }, compare: { ...print, ...current, previous } };
    assert.ok(Object.values(inputs).every(app.validateInkVisionInput));
    return { item, inputs, matchPrint: crop.matchPrint, region, passages };
}

async function evaluate(app, pairs, mode) {
    const results = [];
    let index = 0;
    async function worker() {
        while (index < pairs.length) {
            const { item, inputs, matchPrint } = pairs[index++];
            const input = inputs[mode];
            const started = performance.now();
            const response = await app.analyzeInkVision(input);
            const ms = Math.round(performance.now() - started);
            const found = response.status === "ok" ? app.checkPrintedChoices(input, response.diagnosis, matchPrint) : null;
            const kind = mode !== "original" && item.change === "repaired" ? "supported" : "reasoning";
            const wanted = mode === "original" ? item.priorStepId : item.stepId;
            const exact = found?.kind === kind && found.stepId === wanted;
            const link = found?.comparison;
            const verified = item.subject !== "math" && ["supported", "reasoning"].includes(found?.kind)
                ? matchPrint(found.explanation, item.subject).status === "verified" : undefined;
            results.push({
                id: item.id, status: response.status, ms, wanted, kind: found?.kind, stepId: found?.stepId, exact, verified,
                ...(mode === "compare" && {
                    priorStepId: link?.priorStepId, change: link?.change,
                    exactPair: exact && link?.priorStepId === item.priorStepId && link.change === item.change,
                }),
            });
        }
    }
    await Promise.all([worker(), worker(), worker()]);
    const count = key => results.filter(r => r[key]).length;
    const ok = results.filter(r => r.status === "ok").length;
    if (ok !== results.length) process.exitCode = 1;
    return {
        mode, count: results.length, ok, exact: count("exact"), ...(mode === "compare" && { exactPairs: count("exactPair") }),
        reviewed: results.filter(r => r.verified !== undefined).length, verified: count("verified"),
        results: results.sort((a, b) => a.id.localeCompare(b.id)),
    };
}

async function main() {
    const { values } = parseArgs({ options: {
        dir: { type: "string" }, "prior-dir": { type: "string" }, mode: { type: "string", default: "compare" },
        live: { type: "boolean" }, benchmark: { type: "boolean" }, help: { type: "boolean", short: "h" },
    } });
    if (values.help) return console.log(usage);
    if (values.benchmark && (values.live || values.mode !== "compare")) throw Error(usage);
    const modes = values.mode === "all" ? ["original", "retake", "compare"] : [values.mode];
    if (!values.dir || !modes.every(m => ["original", "retake", "compare"].includes(m))) throw Error(usage);
    if (values.live && !process.env.ANTHROPIC_API_KEY?.trim()) throw Error("--live 실행에는 ANTHROPIC_API_KEY가 필요합니다.");
    const prior = values["prior-dir"];
    if (prior === "") throw Error(usage);
    const papers = [];
    for (const [year, subject, name, stem, paperHash, keyHash] of editions) {
        const dir = keyHash ? values.dir : prior;
        if (!dir) continue;
        const paper = readEdition(dir, keyHash ? [stem + ".pdf", name + "-문제지.pdf"] : [stem + ".pdf"], paperHash, !keyHash);
        if (!paper) continue;
        const key = keyHash && readEdition(dir, [stem + "-key.pdf", name + "-정답표.pdf"], keyHash);
        const examId = key ? stem : "fixture-korean-" + year + "-csat-media";
        papers.push({ year, subject, name, stem, paper, key, examId });
    }
    if (prior && papers.length === 3) throw Error("이전 학년도 국어 PDF 파일이 필요합니다.");
    process.chdir(fileURLToPath(new URL("../", import.meta.url)));
    const { createServer } = await import("vite");
    const vite = await createServer({
        configFile: false, envDir: false, appType: "custom", logLevel: "error",
        server: { middlewareMode: true, hmr: false, ws: false, watch: null },
        resolve: { alias: { "@": resolve("src"), "next/dist/compiled/server-only": resolve("node_modules/next/dist/compiled/server-only/empty.js") } },
    });
    try {
        const app = {}, pairs = [], samples = [];
        for (const file of ["csatImport", "questionResultBuilder", "inkDiagnosis/geometry", "inkDiagnosis/source.server",
            "inkDiagnosis/render.server", "inkDiagnosis/vision.server"]) {
            Object.assign(app, await vite.ssrLoadModule("/src/lib/" + file + ".ts"));
        }
        for (const paper of papers) {
            const data = await compile(app, paper);
            for (const item of csatPairs.filter(c => c.year === paper.year && c.subject === paper.subject)) {
                const pair = await preparePair(app, data, item);
                pairs.push(pair);
                if (values.benchmark) {
                    const drawings = {
                        current: drawCsatPair(item, pair.region, true).drawings,
                        previous: drawCsatPair(item, pair.region, false).drawings,
                    };
                    samples.push({
                        bytes: data.bytes, region: pair.region, passages: pair.passages, drawings, reference: pair.inputs.compare,
                    });
                }
            }
        }
        assert.equal(pairs.length, 9 + (papers.length - 3) * 2);
        const summary = pairs.map(({ item, inputs: { compare } }) => ({
            id: item.id, passages: compare.passagePngs?.length ?? 0,
            original: compare.previous.stepIds.length, retake: compare.stepIds.length,
        }));
        console.log(JSON.stringify({ live: !!values.live, modes, pairs: pairs.length, summary }));
        if (values.benchmark) {
            const { benchmarkPreparation } = await import("./ink-diagnosis-fixtures/benchmark-preparation.mjs");
            Object.assign(app, await vite.ssrLoadModule("/src/lib/inkDiagnosis/paperCache.server.ts"));
            console.log(JSON.stringify(await benchmarkPreparation(app, samples)));
        }
        if (values.live) for (const mode of modes) console.log(JSON.stringify(await evaluate(app, pairs, mode)));
    } finally {
        await vite.close();
    }
}

main().catch(error => {
    console.error(error.name === "AssertionError" ? "문항·필기 검증 실패" : error.message);
    process.exitCode = 1;
});
