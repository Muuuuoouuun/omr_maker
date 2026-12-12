import { describe, expect, it } from "vitest";
import type { Attempt, Exam, QuestionResult, QuestionTiming } from "@/types/omr";
import { buildCanonicalQuestionResultEvidence } from "./canonicalQuestionResultManifest";
import { csatPageMatches, isCsatNumeric, parseCsatKey } from "./csatImport";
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

describe("CSAT PDF authoring and numeric answers", () => {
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
