import { describe, expect, it } from "vitest";
import type { Attempt, QuestionResult } from "@/types/omr";
import { buildQuestionResults } from "@/lib/questionResultBuilder";
import { buildMistakeHistory, relatedMistakes, reviewSignals } from "./mistakeHistory";
import { hasPlanEntitlement } from "@/utils/plans";

function makeAttempt(day: number, overrides: Partial<Attempt> = {}) {
    const date = new Date(Date.UTC(2026, 1, day)).toISOString();
    const attempt: Attempt = {
        id: "a" + day, examId: "e", examTitle: "시험", studentName: "학생", studentId: "s",
        organizationId: "org", startedAt: date, finishedAt: date, status: "completed",
        answers: { 7: 3 }, score: 0, totalScore: 100, ...overrides,
    };
    attempt.questionResults = buildQuestionResults({
        id: attempt.examId, title: "시험", createdAt: date,
        questions: [{ id: 7, number: 2, answer: 1, tags: { concept: "일차함수", subject: "수학" } }],
    }, attempt);
    return attempt;
}

function retake(sourceAttemptId: string): NonNullable<Attempt["retake"]> {
    return { sourceAttemptId, questionIds: [7], createdAt: "2026-01-01", mode: "wrong" };
}

describe("mistake history", () => {
    it("follows explicit links including repeated misses and keeps independent sittings separate", () => {
        const original = makeAttempt(1, { answers: {} });
        const second = makeAttempt(2, { retake: retake("a1") });
        const third = makeAttempt(3, { retake: retake("a2"), answers: { 7: 1 } });
        const history = buildMistakeHistory([third, makeAttempt(4), original, second]);
        expect(history.notes.map(chain => chain.map(x => x.row.status))).toEqual([
            ["wrong"], ["unanswered", "wrong", "correct"],
        ]);
        expect(history.log.map(item => item.corrected)).toEqual([1, 0]);
    });
    it("only joins server attempts after the server verified their original grading definitions", () => {
        const base = makeAttempt(1);
        const redo = makeAttempt(2, { retake: retake("a1"), answers: { 7: 1 } });
        expect(buildMistakeHistory([base, redo], new Set()).log[0].compared).toBe(0);
        expect(buildMistakeHistory([base, redo], new Set([redo.id])).log[0].corrected).toBe(1);
    });
    it("does not count incompatible, ungraded or unrelated results as a recovery", () => {
        const history = buildMistakeHistory([makeAttempt(1),
            ...[{ studentId: "other" }, { examId: "other" }, { organizationId: "org2" },
                { questionResultsSource: "incomplete_or_invalid" as const }].map((extra, i) =>
                makeAttempt(2 + i, { retake: retake("a1"), answers: { 7: 1 }, ...extra }))]);
        expect(history.notes[0]).toHaveLength(1);
        expect(history.log.every(item => !item.corrected)).toBe(true);
    });
    it("only uses earlier misses of the same owner and subject, with explicit matching evidence", () => {
        const now = makeAttempt(10);
        const row = { ...now.questionResults![0], prerequisites: ["방정식"] };
        const prerequisite = makeAttempt(2, { examId: "exam2" });
        prerequisite.questionResults![0].concept = "방정식";
        const other = makeAttempt(3);
        other.questionResults![0].subject = "영어";
        const result = relatedMistakes(now, row, [other, makeAttempt(1), prerequisite, makeAttempt(11),
            makeAttempt(4, { studentId: "other" }), makeAttempt(5, { organizationId: "elsewhere" }),
            makeAttempt(6, { answers: { 7: 1 } }), now]);
        expect(result.inspected).toBe(3);
        expect(result.matches.map(item => item.reasons)).toEqual([
            ["같은 시험 문항", "같은 개념 · 일차함수"], ["선수 개념 · 방정식"],
        ]);
    });
    it("does not treat a single initial answer as a change or missing timing as zero", () => {
        const attempt = makeAttempt(1);
        const row: QuestionResult = { ...attempt.questionResults![0], answerChangeCount: 1 };
        expect(reviewSignals(attempt, row)).toMatchObject({ hints: [], seconds: undefined });
        expect(reviewSignals(attempt, { ...row, answerChangeCount: 3, revisitCount: 1 }).hints).toHaveLength(2);
    });
    it("counts behavior only where measured, independently of question tags", () => {
        const now = makeAttempt(10);
        const row = { ...now.questionResults![0], concept: undefined, revisitCount: 2, answerChangeCount: 3 };
        const prior = [makeAttempt(1, { examId: "other" }), makeAttempt(2, { examId: "other" }), makeAttempt(3, { examId: "other" })];
        prior[0].questionResults![0].revisitCount = 1;
        prior[1].questionResults![0].revisitCount = 0;
        const result = relatedMistakes(now, row, prior);
        expect(result.matches).toHaveLength(0);
        expect(result.patterns).toMatchObject([{ label: "재방문", known: 2, repeated: 1 }]);
        const same = relatedMistakes(now, row, [makeAttempt(1), makeAttempt(2)]);
        expect(same.repeated).toEqual([["같은 시험 문항", 2]]);
    });
    it("only enables tracking on Academy", () => {
        for (const plan of ["free", "pro", "academy"] as const) {
            expect(hasPlanEntitlement(plan, "solutionTracking")).toBe(plan === "academy");
        }
    });
});
