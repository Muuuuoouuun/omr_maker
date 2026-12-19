import { describe, expect, it } from "vitest";
import type { Attempt, QuestionResult } from "@/types/omr";
import { buildQuestionResults } from "@/lib/questionResultBuilder";
import { buildMistakeHistory, buildRelatedMistakeIndex, relatedMistakes, reviewSignals } from "./mistakeHistory";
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
        expect(reviewSignals(attempt, { ...row, answerType: "numeric", answerChangeCount: 3 }).hints[0]).toContain("중간 과정");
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

describe("indexed mistake links", () => {
    it("uses missing-subject clues on either side for both content and measured behavior", () => {
        const history = ["영어 중간고사", "2027학년도 대학수학능력시험 국어 영역", "모의평가"].map((examTitle, i) => {
            const previous = makeAttempt(i + 1, { examId: "exam-" + i, examTitle });
            Object.assign(previous.questionResults![0], {
                subject: i === 1 ? " " : undefined, unit: "1단원", concept: "문장 성분",
                skill: "분류", mistakeTypes: ["읽기"], revisitCount: i === 0 ? 2 : 0, answerChangeCount: 2,
            });
            return previous;
        });
        const now = makeAttempt(10, { examTitle: "국어 단원평가" });
        const index = buildRelatedMistakeIndex(now, history);
        const target = { ...now.questionResults![0], unit: "1단원", concept: "문장 성분", skill: "분류",
            mistakeTypes: ["읽기"], revisitCount: 2, answerChangeCount: 2 };
        for (const subject of ["국어", undefined]) {
            const result = index.query({ ...target, subject });
            expect(result.inspected).toBe(3);
            expect(result.matches.map(item => item.attempt.id)).toEqual(["a3", "a2"]);
            expect(result.patterns).toMatchObject([
                { field: "revisitCount", known: 2, repeated: 0 },
                { field: "answerChangeCount", known: 2, repeated: 2 },
            ]);
        }
        // Explicit labels override a paper title. Ambiguous subjects retain legacy matches.
        expect(index.query({ ...target, subject: "영어" }).matches.map(m => m.attempt.id)).toEqual(["a3", "a1"]);
        expect(index.query({ ...target, subject: undefined, examTitle: "영어 · 국어" }).matches).toHaveLength(3);
    });

    it("keeps explicit course boundaries even when both titles imply the same subject", () => {
        const prior = makeAttempt(2, { examId: "past", examTitle: "수학 기말고사" });
        const now = makeAttempt(3, { examTitle: "수학 단원평가" });
        const row = { ...now.questionResults![0], subject: "수학 I" };
        prior.questionResults![0].subject = "수학 II";
        expect(relatedMistakes(now, row, [prior]).matches).toHaveLength(0);
        const tracked = { ...row, revisitCount: 1 };
        prior.questionResults![0].revisitCount = 1;
        expect(relatedMistakes(now, tracked, [prior]).patterns).toEqual([]);
        prior.questionResults![0].subject = undefined;
        expect(relatedMistakes(now, tracked, [prior])).toMatchObject({
            matches: [{ attempt: { id: "a2" } }], patterns: [{ known: 1, repeated: 1 }],
        });
        prior.questionResults![0].subject = "수학 I";
        prior.questionResults![0].examTitle = "영어 단원평가";
        expect(relatedMistakes(now, row, [prior]).matches).toHaveLength(1);
    });

    it("keeps the index bound to the selected student, organization, row, and time", () => {
        const now = makeAttempt(15, { studentProfileId: "profile" });
        const previous = (day: number, extra: Partial<Attempt> = {}) => makeAttempt(day, { studentProfileId: "profile", ...extra });
        const foreign = previous(1);
        foreign.questionResults![0].studentProfileId = "elsewhere";
        const wrongOrg = previous(2);
        wrongOrg.questionResults![0].organizationId = "unrelated";
        const row = now.questionResults![0];
        const index = buildRelatedMistakeIndex(now, [
            foreign, wrongOrg, previous(3, { studentProfileId: "other" }), previous(4, { organizationId: "other" }),
            previous(5, { identityType: "guest", guestId: "profile" }), previous(6, { organizationId: undefined }),
            previous(7, { finishedAt: "bad" }), previous(8, { finishedAt: now.finishedAt }), previous(16),
            previous(9, { questionResultsSource: "incomplete_or_invalid" }),
            previous(10, { questionResultsSource: "legacy_derived_current_exam" }),
            previous(11, { status: "in_progress" }), previous(12), now,
        ]);
        expect(index.query(row)).toMatchObject({ inspected: 1, matches: [{ attempt: { id: "a12" } }] });
        for (const change of [{ attemptId: "a12" }, { studentProfileId: "other" }, { examId: "other" },
            { organizationId: "other" }, { studentId: "other" }, { status: "correct" as const }]) {
            expect(index.query({ ...row, ...change })).toEqual({ inspected: 0, matches: [], patterns: [], repeated: [] });
        }
    });

    it("requires stable identity, including for guest sessions", () => {
        const guest = makeAttempt(10, { identityType: "guest", guestId: "g" });
        const row = guest.questionResults![0];
        expect(relatedMistakes(guest, row, [
            makeAttempt(1, { identityType: "guest", guestId: "g" }),
            makeAttempt(2, { identityType: "guest", guestId: " " }),
            makeAttempt(3, { studentId: "g" }), makeAttempt(4),
        ]).inspected).toBe(1);
        const anonymous = makeAttempt(10, { studentId: undefined });
        expect(relatedMistakes(anonymous, anonymous.questionResults![0],
            [makeAttempt(1, { studentId: undefined })]).inspected).toBe(0);
        expect(relatedMistakes(makeAttempt(10), makeAttempt(10).questionResults![0],
            [makeAttempt(1, { identityType: "guest" })]).inspected).toBe(0);
    });

    it("respects retake scope and counts snapshots, questions and normalized tags once", () => {
        const now = makeAttempt(12, { retake: retake("a4") });
        const prev = makeAttempt(4, { retake: retake("a1") });
        const p = prev.questionResults![0];
        Object.assign(p, { concept: "Ｆ(X)", mistakeTypes: [" Ａ ", "a", "부호"], skill: "계산", unit: "함수" });
        prev.questionResults!.push({ ...p }, { ...p, questionId: 8 });
        const row = { ...now.questionResults![0], concept: " f(x) ", prerequisites: ["F(X)"],
            mistakeTypes: ["A", "a", "부호", ""], unit: "함수", skill: "계산" };
        const unrelated = makeAttempt(5, { retake: retake("a1") });
        unrelated.questionResults![0].retakeSourceAttemptId = "different";
        const index = buildRelatedMistakeIndex(now, [{ ...prev, questionResults: [] }, prev, { ...prev }, unrelated]);
        expect(index.query(row)).toMatchObject({
            inspected: 1, repeated: [],
            matches: [{ weight: 21, reasons: [
                "같은 시험 문항", "같은 개념 · f(x)", "같은 기능 · 계산", "공통 오답 태그 · A, 부호", "같은 단원 · 함수",
            ] }],
        });
        expect(index.query({ ...row, questionId: 8 }).matches).toHaveLength(0);
    });

    it("never links two grading definitions as the same question or a recovery", () => {
        const original = makeAttempt(1);
        for (const changed of [{ answerType: "numeric" }, { canonicalQuestionId: "other:7" },
            { correctAnswer: 4 }, { score: 3 }, { questionNumber: 4 }]) {
            const redo = makeAttempt(2, { retake: retake("a1") });
            const row = redo.questionResults![0];
            Object.assign(row, changed);
            expect(relatedMistakes(redo, row, [original]).matches[0].reasons).toEqual(["같은 개념 · 일차함수"]);
            expect(buildMistakeHistory([original, redo]).log[0].compared).toBe(0);
        }
    });

    it("separates behavior from matches and drops mismatched timings and invalid counts", () => {
        const now = makeAttempt(10);
        const priors = [1, 2, 3, 4, 5].map(day => makeAttempt(day, { examId: "other" }));
        priors.forEach(attempt => Object.assign(attempt.questionResults![0], { revisitCount: 1, answerChangeCount: 0 }));
        priors[0].questionResults![0].subject = "영어";
        priors[1].questionResults![0].subject = "";
        priors[2].questionResults![0].revisitCount = 1.5;
        priors[2].questionResults![0].answerChangeCount = -1;
        priors[3].questionTimings = [{ questionId: 7, questionNumber: 5, visitCount: 1, revisitCount: 0, answerChangeCount: 2, totalTimeSec: 20 }];
        priors[4].questionTimings = [{ questionId: 7, questionNumber: 2, visitCount: 1, revisitCount: 0, answerChangeCount: 2, totalTimeSec: 20 }];
        const index = buildRelatedMistakeIndex(now, priors);
        const row = { ...now.questionResults![0], revisitCount: 1, answerChangeCount: 2, concept: undefined };
        expect(index.query(row)).toMatchObject({
            inspected: 5, matches: [], patterns: [
                { field: "revisitCount", known: 3, repeated: 2 },
                { field: "answerChangeCount", known: 3, repeated: 1 },
            ],
        });
        expect(index.query({ ...row, subject: "영어" }).patterns).toMatchObject([
            { known: 2, repeated: 2 }, { known: 2, repeated: 0 },
        ]);
        expect(index.query({ ...row, subject: undefined }).patterns).toMatchObject([
            { known: 4, repeated: 3 }, { known: 4, repeated: 1 },
        ]);
        expect(index.query(now.questionResults![0]).patterns).toHaveLength(0);
    });

    it("does not rescan unrelated results when switching questions or returning", () => {
        const now = makeAttempt(10);
        const prior = makeAttempt(1, { examId: "other" });
        const row = now.questionResults![0];
        let reads = 0;
        Object.defineProperty(prior.questionResults![0], "concept", { get() { reads++; return "일차함수"; } });
        const index = buildRelatedMistakeIndex(now, [prior]);
        const first = index.query(row);
        const capturedReads = reads;
        expect(first.matches).toHaveLength(1);
        expect(index.query({ ...row, concept: "다른 개념" }).matches).toHaveLength(0);
        expect(index.query(row).matches[0].reasons).toEqual(["같은 개념 · 일차함수"]);
        expect(reads).toBe(capturedReads);
    });
});
