import { describe, expect, it } from "vitest";
import type { Attempt, Exam, Question, QuestionResult, QuestionTiming } from "@/types/omr";
import { buildCanonicalQuestionResultEvidence } from "./canonicalQuestionResultManifest";
import { attachCsatEnglishDirections, csatPageMatches, isCsatNumeric, parseCsatKey, trimCsatPassageMargins } from "./csatImport";
import { parseFastAnswerInput } from "./fastAnswerInput";
import { detectQuestionLocationsFromText } from "./pdfQuestionDetection";
import { recordSolutionEvent, validSolutionEvents } from "./solutionEvents";
import { sanitizeQuestionTimings, validateGradingAnswers } from "./answerValidation";
import { studentSolveExamFromExam } from "./studentExamContract";
import { parseStoredDrawingPath } from "./drawingPath";

const selection = { subject: "수학", option: 1, form: "짝수" } as const;
function answerTable() {
    const tokens = ["2027학년도 대학수학능력시험", "수학 영역 정답표", "( 짝수 ) 형", "확률과 통계", "미적분", "기하", "배점"];
    for (let n = 1; n <= 30; n++) {
        for (let i = 0; i < (n <= 22 ? 1 : 3); i++) {
            const value = n === 16 ? "2" : String(168 + i);
            tokens.push(String(n), isCsatNumeric(n) ? value : "④", n <= 10 ? "4" : "3");
        }
    }
    return tokens;
}

describe("CSAT running margins on a newly separated paper", () => {
    const korean = { subject: "국어", option: 1, form: "홀수" } as const;
    const body = { page: 4, x: .045, y: .132, width: .44, height: .823 };
    const strip = { page: 4, x: .515, y: .055, width: .44, height: .06 };
    const item = (str: string, x: number, y: number, width = .05, height = .01) => ({ str, x, y, width, height });
    function page(n: number, form = "홀수", section = "") {
        const items = [
            item(String(n), .104, .113, .024, .028), item(form + "형", .83, .109, .058, .017),
            item("문항 본문", .518, .142), item("마지막 줄", .12, .893),
            item(String(n), .475, .918), item("20", .507, .924, .018),
            item("이 문제지에 관한 저작권은 한국교육과정평가원에 있습니다.", .589, .935),
        ];
        if (section) items.push(item("(" + section + ")", .47, .113, .195, .024));
        return { page: n, items };
    }
    const rows: Question[] = [10, 11].map(number => ({
        id: number, number, passagePdfRegions: [body, strip], pdfRegion: { ...strip, y: .127, height: .25 },
    }));

    it.each(["홀수", "짝수"] as const)("removes only the repeating %s form strip and the printed page footer", form => {
        const pages = [page(2, form), page(4, form)];
        const before = structuredClone({ rows, pages });
        const changed = trimCsatPassageMargins(rows, pages, { ...korean, form });
        for (const q of changed) {
            expect(q.passagePdfRegions).toEqual([{ ...body, height: .772 }]);
            expect(q.pdfRegion).toEqual(rows[0].pdfRegion);
        }
        expect({ rows, pages }).toEqual(before);
        expect(trimCsatPassageMargins(changed, pages, { ...korean, form })).toEqual(changed);
    });

    it("matches section names on both headers and retains the first band even in the margin", () => {
        const p = page(4, "홀수", "언어와 매체");
        const peer = page(2, "홀수", "언어와 매체");
        expect(trimCsatPassageMargins(rows, [peer, p], korean)[0].passagePdfRegions).toHaveLength(1);
        expect(trimCsatPassageMargins(rows, [page(2), p], korean)[0].passagePdfRegions?.[1]).toEqual(strip);
        const only = [{ ...rows[0], passagePdfRegions: [strip] }];
        expect(trimCsatPassageMargins(only, [peer, p], korean)).toEqual(only);
    });

    it("never removes a possible image-only continuation, a small overlap with the body, or an English direction", () => {
        const pages = [page(2), page(4)];
        for (const extra of [
            { ...strip, height: .304 }, { ...strip, height: .065 },
            { ...strip, width: .453, y: .109, height: .021 }, { ...strip, x: .045 },
        ]) {
            const candidates = [{ ...rows[0], passagePdfRegions: [body, extra] }];
            expect(trimCsatPassageMargins(candidates, pages, korean)[0].passagePdfRegions?.[1]).toEqual(extra);
        }
    });

    it("leaves uncertain layouts, missing template evidence or extra header and footer content intact", () => {
        const withExtra = (extra: ReturnType<typeof item>) => ({ page: 4, items: [...page(4).items, extra] });
        for (const pages of [
            [page(4)], [page(2, "짝수"), page(4)], [page(2), page(4, "홀수", "다른 글")],
            [page(2), { page: 4, items: page(4).items.slice(0, -1) }],
            [page(2), withExtra(item("보기", .66, .09))],
            [page(2), withExtra(item("위로 걸친 글자", .522, .131, .12, .025))],
            [page(2), withExtra(item("아래쪽 문장", .15, .91))],
        ]) expect(trimCsatPassageMargins(rows, pages, korean)).toEqual(rows);
    });
});

describe("CSAT PDF authoring and numeric answers", () => {
    it.each([0.0051, 0.0195])("preserves separate one- and two-line English directions (%s) for all members", gap => {
        const heading = { page: 2, x: 0.104, y: 0.643, startQuestion: 16, endQuestion: 17,
            text: "[16~17] 다음 물음에 답하시오.", source: "지문 01" };
        const firstY = heading.y + gap;
        const rows: Question[] = [
            { id: 15, number: 15, pdfRegion: { page: 2, x: 0.086, width: 0.402, y: 0.44, height: 0.189 } },
            { id: 16, number: 16, pdfLocation: { page: 2, x: 0.104, y: firstY },
                pdfRegion: { page: 2, x: 0.086, width: 0.402, y: firstY - 0.004, height: 0.10 } },
            { id: 17, number: 17, pdfRegion: { page: 3, x: 0.086, width: 0.402, y: 0.15, height: 0.12 } },
        ];
        const page = { page: 2, items: [{ str: heading.text, x: 0.104, y: heading.y }] };
        const [a, b, c] = attachCsatEnglishDirections(rows, [heading], [page]);
        const passage = b.passagePdfRegions![0];
        expect(a.pdfRegion!.y + a.pdfRegion!.height).toBeLessThan(passage.y);
        expect(passage.height).toBeGreaterThan(0.02);
        expect(passage.y).toBeLessThan(heading.y - 0.01);
        expect(passage.y + passage.height).toBeLessThan(b.pdfRegion!.y);
        expect(c.passagePdfRegions).toEqual([passage]);
        expect(c.pdfRegion).toEqual(rows[2].pdfRegion);
        expect(rows[1].passagePdfRegions).toBeUndefined();
        const preserved = { ...rows[1], passagePdfRegions: [passage] };
        expect(attachCsatEnglishDirections([preserved], [heading], [page])).toEqual([preserved]);
        if (gap < 0.01) {
            const tight = { ...page, items: [...page.items, { str: "⑤", x: 0.12, y: 0.627 }] };
            expect(attachCsatEnglishDirections(rows, [heading], [tight])).toEqual(rows);
        }
    });

    it("matches the selected form, common pages and elective only", () => {
        const matches = (str: string) => csatPageMatches([{ str, x: .1, y: .09 }], selection);
        expect(matches("짝수형")).toBe(true);
        expect(matches("짝수형 (미적분)")).toBe(true);
        expect(matches("짝수형 (확률과 통계)")).toBe(false);
        expect(matches("홀수형 (미적분)")).toBe(false);
    });
    it("uses the elective column and preserves numeric type even for 2", () => {
        const questions = parseCsatKey([answerTable()], selection, "2027");
        expect(questions.filter(q => q.answerType).map(q => q.number)).toEqual([16,17,18,19,20,21,22,29,30]);
        expect(questions[15]).toMatchObject({ answer: 2, answerType: "numeric" });
        expect(questions[28].answer).toBe(169);
        const solve = studentSolveExamFromExam({ id: "csat", title: "수능", questions, createdAt: "2026-12-12" } as Exam);
        expect(solve.questions[15].answerType).toBe("numeric");
        expect(solve.questions[15]).not.toHaveProperty("answer");
        expect(validateGradingAnswers(questions, { 16: 999 })).toEqual({ answers: { 16: 999 } });
        expect(validateGradingAnswers(questions, { 1: 6 }).error).toBe("invalid_answer");
        for (const n of [0, -1, 1000, 1.5]) expect(validateGradingAnswers(questions, { 16: n }).error).toBe("invalid_answer");
        expect(parseFastAnswerInput("3 169 -", questions.slice(14))).toEqual({ ok: true, answers: [3,169,undefined] });
        expect(parseFastAnswerInput("3 1000", questions.slice(14)).ok).toBe(false);
    });
    it("does not partially apply a wrong year, incomplete or ambiguous key", () => {
        expect(() => parseCsatKey([answerTable()], selection, "2026")).toThrow();
        expect(() => parseCsatKey([answerTable().slice(0,-3)], selection, "2027")).toThrow();
        expect(() => parseCsatKey([answerTable(), answerTable()], selection, "2027")).toThrow();
    });
    it("reassembles individually positioned glyphs at both column starts", () => {
        const items = ["１", "６", "．", "다음 식을 계산하시오."].map((str, i) => ({ str, x: .1 + i * .01, y: .25, width: .009 }));
        const other = ["Q", "0", "3", ".", "다음 글"].map((str, i) => ({ str, x: .52 + i * .01, y: .25, width: .009 }));
        const locations = detectQuestionLocationsFromText([...items, ...other], [1,3,6,16]);
        expect([...locations.keys()]).toEqual([16, 3]);
        expect(locations.get(16)?.x).toBe(.1);
    });
    it("matches the PostgreSQL mixed evidence fixture", () => {
        const rows = [
            { questionId: 1, questionNumber: 1, score: 4, correctAnswer: 2, selectedAnswer: 169, answerType: "numeric", status: "wrong" },
            { questionId: 2, questionNumber: 2, score: 3, correctAnswer: 2, selectedAnswer: 2, status: "correct" },
        ] as QuestionResult[];
        expect(buildCanonicalQuestionResultEvidence({ id: "numeric", examId: "csat" } as Attempt, rows)).toMatchObject({
            questionResultsDefinitionManifestHash: "sha256:7092c53daacb1c03cda3417fd08eb2b25bf08cdea889861c671bbdce581782d5",
            questionResultsFullEvidenceHash: "sha256:38e53e689703355c05ad3eb420b0c9c0ef60cad470f949e67755ae95d7401ff7",
        });
    });
    it("bounds the device trace, rejects malformed events and preserves stroke times", () => {
        const timing: QuestionTiming = { questionId: 1, questionNumber: 1, totalTimeSec: 10, visitCount: 1, revisitCount: 0, answerChangeCount: 64 };
        recordSolutionEvent(timing, { kind: "visit", order: 1, at: 1000 });
        for (let i = 2; i <= 65; i++) recordSolutionEvent(timing, { kind: "answer", order: i, at: 1000 + i, value: 12 });
        expect(timing.events).toHaveLength(64);
        expect(validSolutionEvents(timing.events)).toBe(true);
        expect(validSolutionEvents([{ kind: "clear", order: 1, at: 1000, value: 12 }])).toBe(false);
        expect(sanitizeQuestionTimings([timing], [{ id: 1, number: 1 }])?.[0].events).toBeUndefined();
        expect(sanitizeQuestionTimings([timing], [{ id: 1, number: 1, answerType: "numeric" }])?.[0].events).toEqual(timing.events);
        expect(parseStoredDrawingPath('{"mode":"pen","completedAt":1234,"points":[{"x":0,"y":0}]}')?.completedAt).toBe(1234);
    });
});
