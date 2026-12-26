// Offline regression for complete, text-based KICE papers and synthetic pen paths.
// Never persist a PDF, its text, an answer key or a rendered page.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const usage = [
    "node scripts/check-ink-csat.mjs --dir <PDF 폴더>",
    "같은 학년도 수능 원본 6개가 필요합니다. 홀수형·짝수형과 모든 선택과목을 포함하세요.",
    "eng.pdf, eng-key.pdf, math.pdf, math-key.pdf, kor.pdf, kor-key.pdf",
    "한글 파일명은 영어-문제지.pdf, 영어-정답표.pdf 등으로 지정할 수 있습니다.",
    "문항과 지문의 위치, 인쇄된 텍스트, 합성 필기와 재시험을 검사합니다. 외부 서비스는 호출하지 않습니다.",
    "영어 4번 그림 선택지, 글자 일부의 잘림, 실제 학생 필체와 AI 해설 정확도는 검사 범위에서 제외됩니다.",
].join("\n");
const subjects = [
    { name: "영어", stem: "eng", linked2027: [15] },
    { name: "수학", stem: "math", linked2027: [0, 0, 0] },
    { name: "국어", stem: "kor", linked2027: [45, 42] },
];

function inputs(dir) {
    const files = readdirSync(dir);
    function find(name, alias) {
        const matches = files.filter(f => [name, alias].includes(f.normalize("NFC")));
        if (!matches.length) throw new Error(name + " 또는 " + alias + " 파일이 필요합니다.");
        if (matches.length > 1) throw new Error(name + " 또는 " + alias + " 중 한 개만 지정하세요.");
        const path = join(dir, matches[0]);
        if (!statSync(path).isFile()) throw new Error(matches[0] + "에 PDF 파일을 지정하세요.");
        return path;
    }
    return subjects.map(({ name, stem, linked2027 }) => ({
        subject: name, linked2027,
        paper: find(stem + ".pdf", name + "-문제지.pdf"),
        key: find(stem + "-key.pdf", name + "-정답표.pdf"),
    }));
}

async function withPdf(bytes, run) {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const assets = dirname(fileURLToPath(import.meta.resolve("pdfjs-dist/package.json")));
    const task = getDocument({
        data: new Uint8Array(bytes), verbosity: 0, useWorkerFetch: false, enableXfa: false,
        useSystemFonts: false, disableFontFace: true, useWasm: false, cMapPacked: true,
        cMapUrl: join(assets, "cmaps") + sep,
        standardFontDataUrl: join(assets, "standard_fonts") + sep,
    });
    try {
        return await run(await task.promise);
    } finally {
        await task.destroy();
    }
}

// Check text on the actual selected pages independently of our synthetic paths.
// PDF.js supplies the baseline, so this cannot detect every partially clipped glyph.
function checkPrint(row, subject, items, boxes) {
    const r = row.pdfRegion;
    const inColumn = (item, box) => {
        const x = item.x + item.width / 2;
        return x >= box.x && x <= box.x + box.width;
    };
    const inside = (item, box) => inColumn(item, box) && item.y >= box.y && item.y <= box.y + box.height;
    const question = items.filter(item => inside(item, r));
    const text = question.map(item => item.str).join("").replace(/\s/g, "");
    const heading = question.filter(item => item.y <= r.y + 0.04).map(item => item.str).join("").replace(/\s/g, "");
    assert.ok(heading.includes(row.questionNumber + "."), "문항 번호 누락");
    // English listening question 4 uses a picture. Numeric answers have no options.
    if (row.answerType !== "numeric" && !(subject === "영어" && row.questionNumber === 4)) {
        assert.equal((text.match(/[①-⑤]/g) ?? []).sort().join(""), "①②③④⑤", "선택지 누락 또는 중복");
    }
    if (subject === "수학") assert.ok(text.includes("[" + row.score + "점]"), "배점 누락 또는 불일치");

    // Look immediately below the crop for a wrapped option or the last line of
    // a formula. Exclude other questions, shared text, notices and page numbers.
    const bottom = r.y + r.height;
    const footer = items.find(i => inColumn(i, r) && i.y > 0.72
        && /확인사항|답안지의해당란/.test(i.str.replace(/\s/g, "")));
    const limit = Math.min(0.91, bottom + 0.025, (footer?.y ?? 1) - 0.002);
    const clipped = items.some(i => inColumn(i, r) && i.y > bottom && i.y <= limit
        && !boxes.some(box => box.page === r.page && inside(i, box)));
    assert.ok(!clipped, "문항 바로 아래에 잘린 텍스트가 있습니다.");
}

function syntheticPageInk(rows, passages, sitting) {
    const drawings = {};
    const expected = new Map();
    function draw(r, mode, offset) {
        const page = drawings[r.page] ??= [];
        const x = r.x + r.width * offset, y = r.y + r.height * 0.52;
        const points = [{ x, y }, { x: x + r.width * 0.07, y: y + r.height * 0.18 }];
        const strokeNumber = page.push(JSON.stringify({ mode, completedAt: 1788181200000 + page.length * 200, points }));
        return { strokeNumber, points };
    }
    for (const box of passages) {
        draw(box, "highlighter", 0.25);
        draw(box, "pen", 0.4);
    }
    // Keep neighboring work on the page even when only one question is retaken.
    // Change both position and order so original and retake paths cannot be swapped.
    const offsets = { original: [0.3, 0.37], solo: [0.58, 0.72], odd: [0.43, 0.53] }[sitting];
    for (const { questionId, pdfRegion: box } of sitting === "original" ? rows : rows.toReversed()) {
        draw(box, "highlighter", 0.2);
        expected.set(questionId, offsets.map(x => draw(box, "pen", x)));
    }
    return { drawings, expected };
}

async function checkVariant(app, imported, selection, year, linked2027) {
    const { subject, option } = selection;
    const exam = { id: "local-csat", title: "synthetic", questions: imported.questions };
    const answers = Object.fromEntries(exam.questions.map(q => [q.id, q.answer === 1 ? 2 : 1]));
    const attempt = { id: "source", answers, finishedAt: "2026-12-11T00:00:00Z" };
    const rows = app.buildQuestionResults(exam, attempt);
    const numbers = Array.from({ length: app.CSAT[subject].count }, (_, i) => i + 1);
    assert.deepEqual(rows.map(r => r.questionNumber), numbers, "문항 순서 또는 개수 불일치");
    assert.ok(rows.every(r => r.pdfRegion && r.status === "wrong"), "문항 영역 또는 정답 누락");
    const linked = rows.filter(r => r.passagePdfRegions?.length);
    if (year === "2027") assert.equal(linked.length, linked2027[option], "공통 지문 또는 지시문 누락");
    const passages = linked.flatMap(r => r.passagePdfRegions);
    const boxes = [...rows.map(r => r.pdfRegion), ...passages];
    const original = syntheticPageInk(rows, passages, "original");
    const rewritten = syntheticPageInk(rows, passages, "solo");
    const subset = syntheticPageInk(rows, passages, "odd");
    const retake = questionIds => app.buildQuestionResults(exam, {
        ...attempt, id: "retake", retake: { sourceAttemptId: attempt.id, mode: "wrong", questionIds },
    });
    const oddIds = rows.filter(r => r.questionNumber % 2).map(r => r.questionId);
    const odd = retake(oddIds);
    assert.deepEqual(odd.map(r => r.questionId), oddIds, "재시험 문항 불일치");
    function checkInk(row, sitting, ink) {
        const target = sitting.find(q => q.questionId === row.questionId);
        const region = app.resolveInkRegion(target, sitting);
        assert.deepEqual(region, row.pdfRegion, "문항 영역 불일치");
        const evidence = app.extractInkEvidence(ink.drawings, region);
        assert.ok(!evidence.truncated, "필기 추출 중단");
        const paths = evidence.steps.flatMap(step => step.fragments.map(({ strokeNumber, points }) => ({ strokeNumber, points })));
        assert.deepEqual(paths, ink.expected.get(row.questionId), "필기 누락, 인접 문항 혼입 또는 형광펜 잔존");
    }
    await withPdf(await imported.file.arrayBuffer(), async pdf => {
        const pages = new Map();
        for (const row of rows) {
            try {
                const { page } = row.pdfRegion;
                if (!pages.has(page)) pages.set(page, await app.pdfTextItems(pdf, page));
                checkPrint(row, subject, pages.get(page), boxes);
                assert.ok(!passages.some(p => app.inkRegionsOverlap(row.pdfRegion, p)), "지문과 문항이 겹칩니다.");
                if (row.passagePdfRegions?.length) {
                    assert.deepEqual(app.resolvePrintedPassageRegions(row, rows), row.passagePdfRegions, "공통 지문 불일치");
                }
                checkInk(row, rows, original);
                const solo = retake([row.questionId]);
                assert.equal(solo.length, 1, "단일 재시험 범위 불일치");
                checkInk(row, solo, rewritten);
                if (oddIds.includes(row.questionId)) checkInk(row, odd, subset);
            } catch (error) {
                throw new Error(row.questionNumber + "번 " + error.message, { cause: error });
            }
        }
    });
    return {
        subject, form: selection.form, option: app.CSAT[subject].options[option] ?? null,
        suggestedSkills: imported.suggestions.length,
        originals: rows.length, linked: linked.length, originalStrokes: rows.length * 2,
        singleRetakes: rows.length, oddRetakeRows: odd.length, retakeStrokes: (rows.length + odd.length) * 2,
    };
}

async function main() {
    const { values } = parseArgs({ options: { dir: { type: "string" }, help: { type: "boolean", short: "h" } } });
    if (values.help) return console.log(usage);
    if (!values.dir) throw new Error(usage);
    const papers = inputs(resolve(values.dir));
    const { createServer } = await import("vite");
    const root = fileURLToPath(new URL("../", import.meta.url));
    // Same local TypeScript and server-only aliases as the test suite. No
    // HTTP listener, project environment variables or live provider requests.
    const vite = await createServer({
        root, configFile: false, envDir: false, appType: "custom", logLevel: "error",
        server: { middlewareMode: true, hmr: false, ws: false, watch: null },
        resolve: { alias: {
            "@": join(root, "src"),
            "next/dist/compiled/server-only": fileURLToPath(import.meta.resolve("next/dist/compiled/server-only/empty.js")),
        } },
    });
    try {
        const app = {
            ...await vite.ssrLoadModule("/src/lib/csatImport.ts"),
            ...await vite.ssrLoadModule("/src/lib/questionResultBuilder.ts"),
            ...await vite.ssrLoadModule("/src/lib/inkDiagnosis/geometry.ts"),
            ...await vite.ssrLoadModule("/src/lib/inkDiagnosis/source.server.ts"),
        };
        const variants = [];
        let year;
        for (const { subject, paper, key, linked2027 } of papers) {
            const oddSuggestions = new Map();
            await withPdf(readFileSync(paper), pdf => withPdf(readFileSync(key), async answers => {
                for (const form of ["홀수", "짝수"]) {
                    const options = app.CSAT[subject].options;
                    for (let option = 0; option < (options.length || 1); option++) {
                        const selection = { subject, form, option };
                        try {
                            const imported = await app.prepareCsatImport(pdf, answers, selection, true);
                            const current = imported.title.match(/^(\d{4})학년도/)?.[1];
                            year ??= current;
                            assert.ok(current && current === year, "학년도 불일치");
                            const proposed = imported.suggestions;
                            assert.equal(new Set(proposed.map(s => s.questionId)).size, proposed.length, "중복 유형");
                            assert.ok(imported.questions.every(q => !q.tags?.skill), "검토 전 유형 적용");
                            assert.ok(proposed.every(s => imported.questions.some(q =>
                                q.id === s.questionId && q.number === s.questionNumber)), "유형과 문항 불일치");
                            if (year === "2027" && subject === "영어") {
                                assert.deepEqual(proposed.map(s => s.questionNumber),
                                    Array.from({ length: 28 }, (_, i) => i + 18), "독해 유형 누락 또는 듣기 문항 혼입");
                            }
                            if (form === "홀수") oddSuggestions.set(option, proposed);
                            else assert.deepEqual(proposed, oddSuggestions.get(option), "홀수형과 짝수형의 유형 불일치");
                            variants.push(await checkVariant(app, imported, selection, year, linked2027));
                        } catch (error) {
                            throw new Error([subject, form + "형", options[option], error.message].filter(Boolean).join(" "), { cause: error });
                        }
                    }
                }
            }));
        }
        const fields = ["originals", "linked", "suggestedSkills", "originalStrokes", "singleRetakes", "oddRetakeRows", "retakeStrokes"];
        const totals = Object.fromEntries(fields.map(key => [key, variants.reduce((sum, row) => sum + row[key], 0)]));
        assert.equal(variants.length, 12);
        assert.equal(totals.originals, 450);
        assert.equal(totals.oddRetakeRows, 228);
        console.log(JSON.stringify({ year, variants, totals }, null, 2));
    } finally {
        await vite.close();
    }
}

main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
});
