import { describe, expect, it, vi } from "vitest";
import type { Attempt, Question, SolutionEvent } from "@/types/omr";
import * as analytics from "../premiumAnalytics";
import { MAX_EVENTS_PER_QUESTION } from "../solutionEvents";
import { buildServerAttempt } from "../studentExamServerGrading";
import { buildAnswerPatternIndex, findAnswerPattern } from "./answerPattern";

type Trace = { picks: (number | "visit" | "clear")[]; question?: Partial<Question>; final?: number };
const changed: Trace = { picks: ["visit", 2, "visit", 4, "visit"] };
const blank: Trace = { picks: ["visit", 3, "clear", "visit"] };
const math = "2027학년도 대학수학능력시험 수학 영역 홀수형";

function sitting(day: number, traces: Trace[] = [changed], title = math, retake?: string, {
    organizationId = "academy", studentId = "student", delay = 0,
} = {}) {
    const start = Date.UTC(2026, 10, day) + delay;
    const finishedAt = new Date(start + 60_000).toISOString();
    const answers: Attempt["answers"] = {};
    const questions: Question[] = [];
    let order = 0;
    const questionTimings = traces.map(({ picks, question, final }, i) => {
        const item = { id: 41 + i, number: 10 + i, score: 4, answer: 2, ...question };
        questions.push(item);
        const events = picks.map((pick): SolutionEvent => {
            const stamp = { order: ++order, at: start + order * 10 };
            return typeof pick === "number" ? { ...stamp, kind: "answer", value: pick } : { ...stamp, kind: pick };
        });
        const edits = events.filter(event => event.kind !== "visit");
        const last = edits.at(-1);
        if (final) answers[item.id] = final;
        else if (last?.kind === "answer") answers[item.id] = last.value;
        return {
            questionId: item.id, questionNumber: item.number, events: events.slice(-MAX_EVENTS_PER_QUESTION),
            answerChangeCount: edits.length, visitCount: picks.length - edits.length, revisitCount: 0, totalTimeSec: 2,
            lastAnsweredAt: last && new Date(last.at).toISOString(),
        };
    });
    const examId = "exam-" + (retake ?? day);
    return buildServerAttempt({
        examId, submissionId: "test", startedAt: new Date(start).toISOString(), answers, questionTimings,
        retake: retake ? {
            mode: "wrong", sourceAttemptId: "attempt-" + retake, createdAt: finishedAt,
            questionIds: questions.map(q => q.id),
        } : undefined,
    }, {
        id: examId, title, questions, organizationId, createdAt: "2026-10-01T00:00:00Z",
    }, {
        kind: "student", name: "학생", identityType: "registered", studentId, organizationId,
        issuedAt: 0, expiresAt: Number.MAX_SAFE_INTEGER,
    }, "attempt-" + day, finishedAt);
}

function pattern(current: Attempt, ...history: Attempt[]) {
    return findAnswerPattern(current, current.questionResults![0], history);
}

describe("cross-exam answer events", () => {
    it("distinguishes a changed key from a repeated choice number and counts distinct untagged papers", () => {
        const current = sitting(9);
        const prior = sitting(3, [changed, changed]);
        const retry = sitting(5, [{ picks: [5, 3], question: { answer: 5 } }], math, "3");
        const view = pattern(current, prior, sitting(2), retry, sitting(4), prior, current)!;
        expect(view.observation).toContain("정답인 2번");
        expect(view.observation).toContain("4번");
        expect(view.observation).toContain("이전 수학 시험 3개");
        expect(view.prompt).toContain("조건");
        expect(view.matches.map(m => [m.attempt.id, m.row.questionNumber])).toEqual([
            ["attempt-5", 10], ["attempt-4", 10],
        ]);
        expect(view.matches[0].row).toBe(retry.questionResults![0]);
        expect(view.matches[0].row.correctAnswer).toBe(5);
        expect(view.observation).not.toMatch(/원인|불안|실수|때문/);
    });

    it("requires a visible selection before a final clear, ignoring later visits and earlier changes", () => {
        const current = sitting(9, [{ picks: [2, 5, "clear", "visit"] }]);
        const view = pattern(current, sitting(1, [blank]), sitting(2), sitting(3, [{ picks: ["clear"] }]))!;
        expect(view.observation).toContain("5번");
        expect(view.observation).toContain("미응답");
        expect(view.observation).toContain("이전 수학 시험 1개");
        expect(view.observation).not.toContain("정답");
        expect(view.prompt).toContain("근거");
        expect(view.matches.map(m => m.attempt.id)).toEqual(["attempt-1"]);
    });

    it.each([
        ["국어", "2027학년도 수능 국어 화법과 작문", "지문"],
        ["영어", "대학수학능력시험 영어 영역", "영어 표현"],
    ])("pairs a known %s subject across explicit tags and a title only", (subject, title, prompt) => {
        const before = sitting(1, [{ ...changed, question: { tags: { subject } } }], "단원 점검");
        const result = pattern(sitting(5, [changed], title), before, sitting(2, [changed], "한국사"), sitting(3))!;
        expect(result.prompt).toContain(prompt);
        expect(result.matches).toEqual([{ attempt: before, row: before.questionResults![0] }]);
    });

    it.each<Trace>([
        { picks: [2, 23], question: { answerType: "numeric" } },
        { picks: [2, "clear"], question: { answerType: "numeric" } },
        { picks: [1, 3] }, { picks: [3, 2] }, { picks: [3, "clear", 4] },
        { picks: ["visit", "clear"] }, { picks: [2, 2, 3] }, { picks: [2, "clear", "clear"] },
        { picks: [2, 4], final: 3 }, { picks: [2, "clear"], final: 3 },
    ])("does not infer a pattern from an unsupported or inconsistent sequence %o", trace => {
        expect(pattern(sitting(6, [trace]), sitting(1, [blank, changed]))).toBeNull();
        const previous = sitting(1, [trace]);
        expect(pattern(sitting(6), previous)).toBeNull();
        expect(pattern(sitting(6, [blank]), previous)).toBeNull();
    });

    it("rejects separately sealed same-name students, other organizations and overlapping sittings", () => {
        const current = sitting(6);
        const differentStudent = sitting(1, [changed], math, undefined, { studentId: "another" });
        const differentOrg = sitting(2, [changed], math, undefined, { organizationId: "other" });
        const overlapping = sitting(5, [changed], math, undefined, { delay: 86_400_000 - 30_000 });
        expect(pattern(current, differentStudent, differentOrg, overlapping)).toBeNull();
    });

    it("excludes unrelated, ambiguous and future exams, including repeated sittings", () => {
        const current = sitting(8, [changed], math, "1");
        expect(pattern(current, sitting(1), sitting(2, [changed], "국어"), sitting(3, [changed], "국어·수학"),
            sitting(4, [changed], "2027학년도 대학수학능력시험"), sitting(8), sitting(9))).toBeNull();
        expect(pattern(sitting(5, [changed], "진단"), sitting(2, [changed], "진단"))).toBeNull();
        const earlier = sitting(2);
        expect(pattern(current, earlier, structuredClone(earlier))).toBeNull();
        expect(pattern(current, earlier, earlier)?.matches).toHaveLength(1);
    });

    it("uses only changes visible in the retained 64 events, without assuming the first answer", () => {
        const visits = Array<"visit">(63).fill("visit");
        const retained = sitting(1, [{ picks: [3, ...visits, 2, 4] }]);
        const missingKey = sitting(2, [{ picks: [2, ...visits, 3, 4] }]);
        expect(pattern(sitting(4), retained, missingKey)?.matches.map(m => m.attempt.id)).toEqual(["attempt-1"]);
    });

    it("refuses ambiguous questions or timings and mismatched device sequences", () => {
        const duplicateNumber = sitting(1, [changed, { ...changed, question: { number: 10 } }]);
        expect(pattern(sitting(5), duplicateNumber)).toBeNull();
        for (const mutate of [
            (a: Attempt) => { a.questionTimings![1].questionId = 41; },
            (a: Attempt) => { a.questionTimings![1].questionNumber = 10; },
            (a: Attempt) => { a.questionTimings![0].questionNumber = 12; },
            (a: Attempt) => { a.questionTimings![0].events![2].at = 0; },
            (a: Attempt) => { a.questionTimings![0].events![2].order = 1; },
            (a: Attempt) => { a.questionTimings![0].events![3].at++; },
            (a: Attempt) => { a.questionTimings![0].answerChangeCount++; },
            (a: Attempt) => { a.questionTimings![0].lastAnsweredAt = a.startedAt; },
            (a: Attempt) => { a.questionTimings![0].events![1] = { kind: "answer", order: 2, at: 4, value: 99 }; },
            (a: Attempt) => { a.questionTimings![0].events = undefined; },
        ]) {
            const earlier = sitting(1, [changed, blank]);
            mutate(earlier);
            expect(pattern(sitting(5), earlier)).toBeNull();
        }
    });

    it("requires registered and verified grades on both sides, including actual submitted choices", () => {
        for (const extra of [
            { organizationId: "" }, { organizationId: "other" }, { studentProfileId: "other" }, { studentId: "other" },
            { identityType: "guest" }, { identityType: "temporary" }, { guestId: "guest" },
            { questionResultsSource: "legacy_derived_current_exam" }, { status: "in_progress" },
            { questionResultsQuestionCount: 2 }, { questionResultsDefinitionManifestHash: undefined },
            { questionResultsFullEvidenceHash: "sha256:" + "0".repeat(64) }, { answers: { 41: 5 } },
        ]) {
            expect(pattern(sitting(5), Object.assign(sitting(1), extra))).toBeNull();
            expect(pattern(Object.assign(sitting(5), extra), sitting(1))).toBeNull();
        }
        const tampered = sitting(2);
        tampered.questionResults![0].subject = "수학";
        expect(pattern(sitting(5), tampered)).toBeNull();
    });

    it("indexes only eligible grades once and resolves a picker change without scanning the history again", () => {
        const previous = sitting(1, [blank, changed]);
        const current = sitting(5, [changed, blank]);
        const rows = current.questionResults!;
        const checks = vi.spyOn(analytics, "resolveAttemptGrading");
        try {
            const index = buildAnswerPatternIndex(current, [previous, sitting(2, [{ picks: ["visit", 3] }]), sitting(3, [changed], "영어")]);
            expect(checks).toHaveBeenCalledTimes(2);
            for (let i = 0; i < 50; i++) {
                expect(index.query(rows[i % 2])?.matches[0].row.questionNumber).toBe(i % 2 ? 10 : 11);
            }
            expect(index.query(structuredClone(rows[1]))?.matches[0].row.questionId).toBe(41);
            expect(index.query({ ...rows[0], selectedAnswer: 5 })).toBeNull();
            expect(index.query(previous.questionResults![0])).toBeNull();
            expect(checks).toHaveBeenCalledTimes(2);
        } finally {
            checks.mockRestore();
        }
    });
});
