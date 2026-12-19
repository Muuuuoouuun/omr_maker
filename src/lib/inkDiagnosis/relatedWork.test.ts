import { describe, expect, it } from "vitest";
import type { Attempt, Exam, Question } from "@/types/omr";
import { attestCanonicalQuestionResultEvidence, buildCanonicalQuestionResultEvidence } from "../canonicalQuestionResultManifest";
import { relatedMistakes } from "../mistakeHistory";
import { attemptFromSupabaseRow, attemptToSupabaseRow } from "../omrPersistence";
import { buildQuestionResults, summarizeQuestionResults } from "../premiumAnalytics";
import { attemptFromSupabaseListRow, teacherAttemptSummaryFromSupabaseListRow } from "../supabaseListProjection";
import { canOpenRelatedWork, verifyRelatedWork, type RelatedWorkRequest } from "./relatedWork";

const region = { page: 1, x: .08, y: .13, width: .4, height: .28 };
const question: Question = {
    id: 7, number: 12, score: 3, answer: 2, pdfRegion: region,
    tags: { subject: "수학", concept: "분배법칙", unit: "대수" },
};
const other: Question = {
    id: 8, number: 13, score: 3, answer: 1, pdfRegion: { ...region, y: .58 },
    tags: { subject: "수학", concept: "일차식", skill: "대입" },
};
const today: Question = {
    ...question, id: 21, number: 3, tags: {
        subject: "수학", concept: "일차식", prerequisites: ["분배법칙"], unit: "대수", skill: "대입", mistakeTypes: ["부호"],
    },
};

function sitting(day: number, extra: Partial<Attempt> = {}, questions = [question, other]): Attempt {
    const record: Attempt = {
        id: "a-" + day, examId: "exam-" + day, examTitle: "진단 " + day, organizationId: "org",
        studentProfileId: "profile", studentId: "member", identityType: "registered", studentName: "학생",
        startedAt: new Date(Date.UTC(2026, 1, day)).toISOString(),
        finishedAt: new Date(Date.UTC(2026, 1, day, 1)).toISOString(),
        answers: Object.fromEntries(questions.map(q => [q.id, 3])),
        status: "completed", score: 0, totalScore: 0, handwritingArchived: true, ...extra,
    };
    const exam: Exam = { id: record.examId, title: record.examTitle, questions, createdAt: record.startedAt };
    const questionResults = buildQuestionResults(exam, record);
    const totals = summarizeQuestionResults(questionResults);
    const attempt = { ...record, questionResults, score: totals.earnedScore, totalScore: totals.totalScore };
    return { ...attempt, ...buildCanonicalQuestionResultEvidence(attempt, questionResults) };
}

function request(candidate = sitting(1), attempt = sitting(5, {}, [today])): RelatedWorkRequest {
    return {
        candidate, attempt, row: attempt.questionResults![0], previousRow: candidate.questionResults![0],
        loaded: structuredClone(candidate),
    };
}

describe("on-demand related handwriting from a different exam", () => {
    it("rechecks subject clues before opening an untagged prior crop with a generic unit", () => {
        const current = sitting(5, { examTitle: "국어 단원평가" }, [{ ...today, tags: { subject: "국어", unit: "1단원" } }]);
        const previous = (examTitle: string) => sitting(1, { examTitle }, [{ ...question, tags: { unit: "1단원" } }]);
        expect(verifyRelatedWork(request(previous("영어 단원평가"), current))).toBeNull();
        expect(verifyRelatedWork(request(previous("국어 단원평가"), current))?.questionId).toBe(7);
        expect(verifyRelatedWork(request(previous("기말평가"), current))?.questionId).toBe(7);
    });

    it("accepts a transported canonical teacher list row and returns only the independently reloaded row", () => {
        const prior = sitting(1);
        const record = attemptToSupabaseRow(prior);
        const listRow = {
            ...record, payload: undefined, exam_title: prior.examTitle, answers: prior.answers,
            question_results: prior.questionResults, handwriting_archived: true,
        };
        const candidate = attemptFromSupabaseListRow(structuredClone(listRow), attestCanonicalQuestionResultEvidence);
        const attempt = sitting(5, {}, [today]);
        const row = attempt.questionResults![0];
        // The selected row is NOT the first or highest ranked match.
        const related = relatedMistakes(attempt, row, [candidate]);
        expect(related.matches.map(match => match.row.questionId)).toEqual([8, 7]);
        const selected = related.matches[1];
        expect(selected.reasons).toContain("선수 개념 · 분배법칙");
        const input = JSON.parse(JSON.stringify({ attempt, row, candidate, previousRow: selected.row }));
        const loaded = attemptFromSupabaseRow(structuredClone(record), attestCanonicalQuestionResultEvidence);
        expect(canOpenRelatedWork(input)).toBe(true);
        expect(verifyRelatedWork({ ...input, loaded })).toBe(loaded.questionResults![0]);
        const scalar = teacherAttemptSummaryFromSupabaseListRow(listRow);
        expect(canOpenRelatedWork({ ...input, candidate: scalar })).toBe(false);
        expect(verifyRelatedWork({ ...input, candidate: scalar, loaded })).toBeNull();
    });

    it.each([
        { concept: " 분배법칙 " }, { skill: "대입" }, { concept: "일차식" }, { unit: "대수" }, { mistakeTypes: ["부호"] },
    ])("rechecks the listed related tag %o, including unanswered work", tags => {
        const input = request(sitting(1, { answers: {} }, [{ ...question, tags: { ...tags, subject: "수학" } }]));
        expect(verifyRelatedWork(input)).toBe(input.loaded.questionResults![0]);
    });

    it("accepts explicitly positioned prior retake work and a current question without archived ink", () => {
        const input = request(sitting(2, {
            retake: { sourceAttemptId: "a-1", mode: "wrong", questionIds: [7], createdAt: "2026-02-01T02:00:00Z" },
        }), sitting(5, { handwritingArchived: false }, [today]));
        expect(canOpenRelatedWork(input)).toBe(true);
        expect(verifyRelatedWork(input)).toBe(input.loaded.questionResults![0]);
    });

    it("accepts stable registered student IDs without inferring links across ID namespaces", () => {
        const earlier = sitting(1, { studentProfileId: undefined });
        expect(verifyRelatedWork(request(earlier, sitting(5, { studentProfileId: undefined }, [today])))).not.toBeNull();
        const profileOnly = sitting(5, { studentProfileId: earlier.studentId, studentId: undefined }, [today]);
        expect(canOpenRelatedWork(request(earlier, profileOnly))).toBe(false);
        expect(verifyRelatedWork(request(earlier, profileOnly))).toBeNull();
    });

    it("hides missing submission proofs, malformed retake scope and rows outside that scope", () => {
        for (const field of ["attempt", "candidate"] as const) {
            const input = request();
            input[field].questionResultsDefinitionManifestHash = undefined;
            expect(canOpenRelatedWork(input)).toBe(false);
            expect(verifyRelatedWork(input)).toBeNull();
        }
        const input = request(sitting(2, {
            retake: { sourceAttemptId: "a-1", mode: "wrong", questionIds: [7], createdAt: "2026-02-01T02:00:00Z" },
        }));
        input.candidate.retake!.questionIds = [8];
        expect(canOpenRelatedWork(input)).toBe(false);
        Reflect.deleteProperty(input.candidate.retake!, "questionIds");
        expect(canOpenRelatedWork(input)).toBe(false);
        expect(verifyRelatedWork(input)).toBeNull();
    });

    it.each<Partial<Attempt>>([
        { studentId: "another" }, { studentProfileId: "another" }, { identityType: undefined },
        { identityType: "guest" }, { identityType: "temporary" }, { guestId: "anonymous" },
        { organizationId: "elsewhere" }, { organizationId: " " }, { studentProfileId: "guest:abc" },
        { studentId: "guest:abc" }, { studentProfileId: undefined, studentId: undefined },
        { status: "in_progress" }, { examId: "exam-5" }, { id: "a-5" }, { handwritingArchived: false },
        { questionResultsSource: "legacy_derived_current_exam" }, { finishedAt: "2026-02-05T01:00:00.000Z" },
        { finishedAt: "2026-02-06T01:00:00.000Z" },
    ])("hides and rejects an ineligible listed record %o", extra => {
        const input = request(sitting(1, extra));
        expect(canOpenRelatedWork(input)).toBe(false);
        expect(verifyRelatedWork(input)).toBeNull();
    });

    it("rejects even matching guest IDs, blank organizations and missing identifiers", () => {
        for (const extra of [
            { studentId: "guest:s" }, { studentProfileId: "guest:s" }, { organizationId: " " },
            { studentId: "", studentProfileId: "" }, { guestId: "same" },
        ]) {
            const input = request(sitting(1, extra), sitting(5, extra, [today]));
            expect(canOpenRelatedWork(input)).toBe(false);
            expect(verifyRelatedWork(input)).toBeNull();
        }
    });

    it("declines a different click, an unrelated row, and a tag that appeared only after reload", () => {
        const input = request();
        const changed = { ...question, tags: { subject: "수학", concept: "일차식" } };
        const unrelated = { ...question, tags: { subject: "수학", concept: "기하" } };
        expect(verifyRelatedWork(request(sitting(1, {}, [unrelated, other])))).toBeNull();
        expect(verifyRelatedWork(request(sitting(1, {}, [{ ...question, tags: { subject: "영어", unit: "대수" } }])))).toBeNull();
        expect(verifyRelatedWork({ ...input, loaded: sitting(1, {}, [changed, other]) })).toBeNull();
        expect(verifyRelatedWork({ ...input, previousRow: { ...input.previousRow, concept: "일차식" } })).toBeNull();
        expect(verifyRelatedWork({ ...input, row: { ...input.row, prerequisites: ["기하"] } })).toBeNull();
        input.candidate.questionResults![0] = { ...input.previousRow, ...changed.tags };
        expect(verifyRelatedWork(input)).toBeNull();
    });

    it("does not open the archive after identity, immutable grading or archive status drifts", () => {
        const input = request();
        const changes: Partial<Attempt>[] = [
            { studentId: "different" }, { organizationId: "other" }, { identityType: "temporary" },
            { guestId: "hidden" }, { examId: "other" }, { id: "a-3" }, { handwritingArchived: false },
            { questionResultsFullEvidenceHash: undefined }, { questionResultsSource: "incomplete_or_invalid" },
            { answers: { 7: 4 } }, { questionResults: [] }, { score: 100 },
        ];
        for (const change of changes) {
            expect(verifyRelatedWork({ ...input, loaded: { ...input.loaded, ...change } })).toBeNull();
        }
        for (const patch of [{ number: 19 }, { score: 4 }, { answer: 4 }, { pdfRegion: { ...region, x: .12 } }]) {
            expect(verifyRelatedWork({ ...input, loaded: sitting(1, {}, [{ ...question, ...patch }, other]) })).toBeNull();
        }
    });

    it("requires authoritative current and previous grades even if displayed answers happen to match", () => {
        for (const field of ["attempt", "loaded"] as const) {
            const input = request();
            const record = input[field];
            record.questionResults![0].unit = "위조";
            expect(verifyRelatedWork(input)).toBeNull();
        }
        expect(verifyRelatedWork(request(sitting(1, { answers: { 7: 2 } })))).toBeNull();
        expect(verifyRelatedWork(request(sitting(1), sitting(5, { answers: { 21: 2 } }, [today])))).toBeNull();
    });

    it("rejects ambiguous numbers, absent bounds and overlaps with correct neighbors", () => {
        for (const questions of [
            [{ ...question, pdfRegion: undefined }], [{ ...question, pdfRegion: { ...region, width: .99 } }],
            [question, { ...other, number: question.number }], [question, { ...other, pdfRegion: region }],
        ]) {
            const input = request(sitting(1, { answers: { 7: 3, 8: 1 } }, questions));
            expect(verifyRelatedWork(input)).toBeNull();
        }
    });
});
