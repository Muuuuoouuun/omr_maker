import { describe, expect, it } from "vitest";
import type { Attempt, Exam, Question } from "@/types/omr";
import { buildCanonicalQuestionResultEvidence } from "../canonicalQuestionResultManifest";
import { buildQuestionResults, summarizeQuestionResults } from "../premiumAnalytics";
import { compareInkPair, compareInkSittings } from "./retakes";

const paper: Exam = {
    id: "math", title: "시험", createdAt: "2026-11-01T00:00:00Z",
    questions: [
        { id: 41, number: 9, answer: 2, score: 3 },
        { id: 42, number: 10, answer: 4, score: 2 },
    ],
};

function sitting(day: number, options: {
    parent?: string; answer?: number; scope?: number[]; change?: Partial<Question>;
    extra?: Partial<Attempt>; exam?: Exam;
} = {}): Attempt {
    const exam = options.exam ?? { ...paper, questions: [
        { ...paper.questions[0], ...options.change }, paper.questions[1],
    ] };
    const finishedAt = new Date(Date.UTC(2026, 10, day, 1)).toISOString();
    const record: Attempt = {
        id: "s" + day, examId: exam.id, examTitle: exam.title, studentName: "학생",
        organizationId: "org", studentProfileId: "p", studentId: "p", identityType: "registered",
        status: "completed", score: 0, totalScore: 0, answers: { 41: options.answer ?? 3 },
        startedAt: new Date(Date.UTC(2026, 10, day)).toISOString(), finishedAt,
        retake: options.parent ? {
            sourceAttemptId: options.parent, mode: "custom", questionIds: options.scope ?? [41], createdAt: finishedAt,
        } : undefined,
        ...options.extra,
    };
    const questionResults = buildQuestionResults(exam, record);
    const totals = summarizeQuestionResults(questionResults);
    const canonical = { ...record, score: totals.earnedScore, totalScore: totals.totalScore, questionResults };
    return { ...canonical, ...buildCanonicalQuestionResultEvidence(canonical, questionResults) };
}

function compare(attempt: Attempt, ...peers: Attempt[]) {
    return compareInkSittings(attempt, attempt.questionResults![0], peers);
}

describe("handwriting comparison by verified question and retake chain", () => {
    it("compares a recovered retake from either end and keeps its original despite an independent sitting", () => {
        const original = sitting(1);
        const recovered = sitting(3, { parent: original.id, answer: 2 });
        expect(original.questionResultsDefinitionManifestHash).not.toBe(recovered.questionResultsDefinitionManifestHash);
        const view = compare(recovered, sitting(2), original, { ...original }, recovered)!;
        expect(view).toMatchObject({
            selectedIndex: 1, comparisonIndex: 0,
            items: [
                { kind: "original", isSelected: false, attempt: { id: "s1" }, change: "original" },
                { kind: "retake", isSelected: true, attempt: { id: "s3" }, change: "recovered" },
            ],
        });
        expect(view.observation).toContain("선택지 3번 (오답) → 재시험 선택지 2번 (정답)");
        expect(view.prompt).toContain("근거");
        expect(compare(original, recovered)).toMatchObject({ selectedIndex: 0, comparisonIndex: 1 });
    });

    it("orders deep chains, labels relative to each explicit parent, and compares the actual displayed pair", () => {
        const original = sitting(1);
        const first = sitting(2, { parent: original.id, answer: 2 });
        const sibling = sitting(3, { parent: original.id, answer: 0 });
        const child = sitting(4, { parent: first.id, answer: 2 });
        const regressed = sitting(5, { parent: child.id, answer: 1 });
        const peers = [regressed, child, sibling, original, first];
        const result = compare(child, ...peers)!;
        expect(result.items.map(item => item.change)).toEqual([
            "original", "recovered", "still_missed", "still_correct", "regressed",
        ]);
        expect(result.selectedIndex).toBe(3);
        expect(result.comparisonIndex).toBe(4);
        expect(compare(regressed, ...peers)?.comparisonIndex).toBe(3);
        expect(compare(sibling, ...peers)?.comparisonIndex).toBe(0);
        expect(compareInkPair(result.items[0], result.items[3])).toMatchObject({ change: "recovered" });
        expect(compareInkPair(result.items[0], result.items[2]).observation).toContain("미응답");
    });

    it("handles short-answer corrections without displaying multiple-choice labels", () => {
        const change = { answerType: "numeric" as const, answer: 169 };
        const first = sitting(1, { change, answer: 196 });
        const second = sitting(2, { parent: first.id, change, answer: 169 });
        expect(compare(first, second)?.observation).toContain("입력값 196 (오답) → 재시험 입력값 169 (정답)");
    });

    it("does not infer links from same names, unknown identities, other tenants, or conflicting IDs", () => {
        const original = sitting(1);
        const good = sitting(2, { parent: original.id });
        for (const extra of [
            { organizationId: "elsewhere" }, { studentProfileId: "different" }, { studentId: "different" },
            { identityType: "guest" as const, guestId: "p" }, { status: "in_progress" as const },
        ]) expect(compare(original, sitting(2, { parent: original.id, extra }))).toBeNull();
        for (const extra of [{ organizationId: undefined }, { studentId: undefined, studentProfileId: undefined }]) {
            expect(compare(sitting(1, { extra }), sitting(2, { parent: original.id, extra }))).toBeNull();
        }
        expect(compare(original, good, sitting(2, { parent: original.id, answer: 2 }))).toBeNull();
        expect(compare(original, sitting(2))).toBeNull();
        expect(compare(original, sitting(2, { parent: original.id, exam: { ...paper, id: "other" } }))).toBeNull();
    });

    it("rejects omitted ancestors, time reversal, same-time parents, cycles and disconnected branches", () => {
        const original = sitting(1);
        const first = sitting(2, { parent: original.id });
        const second = sitting(3, { parent: first.id });
        expect(compare(original, second)).toBeNull();
        expect(compare(second, first)).toBeNull();
        expect(compare(first, second)).toBeNull();
        expect(compare(first, sitting(2, { extra: { id: original.id } }))).toBeNull();
        expect(compare(first, sitting(3, { extra: { id: original.id } }))).toBeNull();
        expect(compare(first, sitting(1, { parent: first.id }))).toBeNull();
        expect(compare(original, first, { ...second, questionResults: undefined })?.items).toHaveLength(2);
    });

    it("survives transport of valid evidence but rejects explicit subject and paper-location drift", () => {
        const page = { pdfLocation: { page: 1, x: .2, y: .5 }, tags: { subject: "수학" } };
        const original = sitting(1, { change: page });
        const child = sitting(2, { parent: original.id, change: page });
        expect(compare(JSON.parse(JSON.stringify(original)), JSON.parse(JSON.stringify(child)))).toBeTruthy();
        for (const change of [{ tags: { subject: "국어" } }, { pdfLocation: { ...page.pdfLocation, page: 2 } }]) {
            expect(compare(original, sitting(2, { parent: original.id, change }))).toBeNull();
        }
    });

    it("rejects changed definitions, out-of-scope questions and unverified submissions", () => {
        const original = sitting(1);
        const child = sitting(2, { parent: original.id });
        for (const change of [{ answer: 1 }, { number: 10 }, { score: 4 }, { answerType: "numeric" as const }]) {
            expect(compare(original, sitting(2, { parent: original.id, change }))).toBeNull();
        }
        expect(compare(original, sitting(2, { parent: original.id, scope: [42] }))).toBeNull();
        const secondChanged = { ...paper, questions: [paper.questions[0], { ...paper.questions[1], answer: 1 }] };
        expect(compare(original, sitting(2, { parent: original.id, scope: [41, 42], exam: secondChanged }))).toBeNull();
        for (const mutation of [
            { questionResults: undefined }, { questionResultsFullEvidenceHash: undefined },
            { answers: { 41: 1 } },
            { questionResults: [{ ...child.questionResults![0], concept: "변경" }] },
            { questionResultsSource: "legacy_derived_current_exam" as const },
            { questionResultsSource: "incomplete_or_invalid" as const },
        ]) expect(compare(original, { ...child, ...mutation })).toBeNull();
        expect(compareInkSittings(original, { ...original.questionResults![0], selectedAnswer: 1 }, [child])).toBeNull();
        expect(compareInkSittings(original, child.questionResults![0], [child])).toBeNull();
    });
});
