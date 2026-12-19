import { describe, expect, it } from "vitest";
import { createAttemptFeedbackDraft, type SupabaseAttemptFeedbackRow } from "@/lib/feedbackPersistence";
import {
    loadStudentFeedbackWithGateway, loadTeacherFeedbackWithGateway, markStudentFeedbackOpenedWithGateway,
    returnTeacherFeedbackWithGateway, saveTeacherFeedbackWithGateway, type FeedbackGatewayClient,
} from "@/lib/feedbackServerGateway";
import { attemptToSupabaseRow, examToSupabaseRow } from "@/lib/omrPersistence";
import { studentTrustedOfficialReviewFromUnknown } from "@/lib/studentAttemptHistoryContract";
import { loadStudentAttemptWithGateway, type StudentAttemptReadGatewayClient } from "@/lib/studentAttemptReadGateway";
import { buildServerAttempt } from "@/lib/studentExamServerGrading";
import { downloadRemoteStudentHandwriting } from "@/lib/studentRemoteHandwritingClient";
import type { StudentServerSession } from "@/lib/studentServerSession";
import type { Attempt, Exam } from "@/types/omr";
import { anchorStep, hasPriorAnchor, inkComment, linkInkComment, priorAnchorStep, updateInkComments } from "./feedback";
import { extractInkEvidence, resolveInkRegion } from "./geometry";

const organizationId = "demo_org_0123456789abcdef01234567";
const studentId = "student-a";
const teacher = {
    organizationId, organizationName: "테스트 학원", actorUserId: "teacher_0123456789abcdef",
    accountId: "teacher_0123456789abcdef", accountSessionGeneration: 1, sessionAuthority: "account" as const,
};
const student: StudentServerSession = {
    studentId, organizationId, name: "학생", studentName: "학생", kind: "student", identityType: "registered",
    schemaVersion: 2, version: 2, audience: "omr-student", issuedAt: 0, expiresAt: Number.MAX_SAFE_INTEGER,
};
const region = { page: 2, x: 0.1, y: 0.1, width: 0.4, height: 0.4 };
const exam: Exam = {
    id: "exam-a", title: "시험", organizationId, createdAt: "2026-09-10T00:00:00Z",
    questions: [
        { id: 13, number: 16, answer: 169, answerType: "numeric", score: 4, pdfRegion: region },
        { id: 26, number: 3, answer: 3, score: 3, pdfRegion: { ...region, x: 0.55 } },
    ],
};
const paths = [0.2, 0.36].map(y => JSON.stringify({
    mode: "pen", color: "#123456", points: [{ x: 0.2, y, p: 0.65 }, { x: 0.35, y, p: 0.45 }],
}));
const drawings = { 2: paths };
const archive = JSON.stringify(drawings);
const earlierDrawings = { 2: [...paths].reverse() };
const earlierArchive = JSON.stringify(earlierDrawings);

/** Only the PostgREST transport, SQL mutation receipts and signed download are simulated.
 * Keep the actual grading, projections, gateway filters and student visibility checks. */
function inMemoryGateway(attempt: Attempt) {
    let feedback: SupabaseAttemptFeedbackRow | undefined;
    const submission = attemptToSupabaseRow(attempt);
    const paper = examToSupabaseRow(exam);
    return {
        from(table: "omr_attempts" | "omr_exams" | "omr_attempt_feedback" | "omr_attempt_sessions") {
            const filters = new Map<string, string>();
            return { select: () => ({
                eq(key: string, value: string) { filters.set(key, value); return this; },
                async maybeSingle() {
                    if (table === "omr_attempt_sessions") return { data: null, error: null };
                    const row = table === "omr_attempts" ? submission : table === "omr_exams" ? paper : feedback;
                    const matches = row && [...filters].every(([key, value]) => Reflect.get(row, key) === value);
                    return { data: matches ? structuredClone(row) : null, error: null };
                },
                gt(): never { throw new Error("unexpected list query"); },
                order(): never { throw new Error("unexpected list query"); },
                limit(): never { throw new Error("unexpected list query"); },
            }) };
        },
        async rpc(name: string, args: Record<string, unknown>) {
            expect(args.p_organization_id).toBe(organizationId);
            if (name === "omr_mark_feedback_opened_v2") {
                expect(args.p_feedback_id).toBe(feedback?.id);
                expect(args.p_student_profile_id).toBe(studentId);
                expect(feedback?.status).toBe("returned");
                return { data: structuredClone(feedback), error: null };
            }
            const revision = feedback?.revision ?? 0;
            expect(args.p_expected_revision).toBe(revision);
            if (name === "omr_save_feedback_v4") {
                const row = args.p_feedback as SupabaseAttemptFeedbackRow;
                expect(row).toMatchObject({
                    organization_id: organizationId, student_profile_id: studentId,
                    attempt_id: attempt.id, exam_id: exam.id, status: "draft",
                });
                feedback = { ...row, revision: revision + 1 };
            } else if (name === "omr_return_feedback_v4" && feedback?.status === "draft") {
                expect(args.p_feedback_id).toBe(feedback.id);
                feedback = { ...feedback, status: "returned", revision: revision + 1 };
            } else throw new Error("unexpected feedback mutation");
            return { data: { feedback: structuredClone(feedback) }, error: null };
        },
    } satisfies FeedbackGatewayClient & StudentAttemptReadGatewayClient;
}

function originalSubmission() {
    const previous = buildServerAttempt({
        examId: exam.id, submissionId: "previous", answers: { 13: 166, 26: 3 },
        startedAt: "2026-09-10T21:00:00.000Z",
        drawingsRef: { store: "remote", key: "earlier-ink", kind: "attempt_handwriting", organizationId,
            attemptId: "previous", size: earlierArchive.length, mimeType: "application/json" },
    }, exam, student, "previous", "2026-09-10T22:00:00.000Z", { handwritingArchive: true, handwritingPlan: "academy" });
    const rows = previous.questionResults!;
    const target = rows.find(item => item.questionId === 13)!;
    expect(target.status).toBe("wrong");
    const ink = extractInkEvidence(earlierDrawings, resolveInkRegion(target, rows)!);
    return { previous, client: inMemoryGateway(previous), ink };
}

describe("teacher ink feedback in an official student review", () => {
    it.each([
        ["original", 168, "wrong", false],
        ["original", undefined, "unanswered", false],
        ["retake", 168, "wrong", false],
        ["retake", 169, "correct", false],
        ["retake", 168, "wrong", true],
        ["retake", 169, "correct", true],
    ] as const)("restores %s answer %s (%s) with prior link %s", async (sitting, answer, status, paired) => {
        const attemptId = "attempt_" + sitting + "_" + status;
        const attempt = buildServerAttempt({
            examId: exam.id, submissionId: "demo", answers: answer ? { 13: answer } : {},
            startedAt: "2026-09-11T00:00:00.000Z",
            drawingsRef: { store: "remote", key: "ink", kind: "attempt_handwriting", organizationId,
                attemptId, size: archive.length, mimeType: "application/json" },
            retake: sitting === "retake" ? {
                questionIds: [13], mode: "wrong", sourceAttemptId: "previous", createdAt: "2026-09-10T23:00:00.000Z",
            } : undefined,
        }, exam, student, attemptId, "2026-09-11T01:00:00.000Z", { handwritingArchive: true, handwritingPlan: "academy" });
        const client = inMemoryGateway(attempt);
        const rows = attempt.questionResults!;
        const row = rows.find(item => item.questionId === 13)!;
        expect(row.status).toBe(status);
        const evidence = extractInkEvidence(drawings, resolveInkRegion(row, rows)!);
        expect(evidence.steps).toHaveLength(2);
        const current = inkComment(row, evidence, 2, "이 단계의 계산 근거를 설명해 보세요.")!;
        const original = paired ? originalSubmission() : null;
        const anchor = original ? linkInkComment(current, attempt.retake!.sourceAttemptId, original.ink, 1)! : current;
        const draft = createAttemptFeedbackDraft(attempt);
        draft.questionComments = updateInkComments([
            { ...anchor, id: "private-note", visibility: "teacher_only", body: "private" },
        ], row.questionId, anchor);
        const saved = await saveTeacherFeedbackWithGateway(client, draft, teacher);
        expect(saved).toMatchObject({ status: "saved", item: { feedback: { status: "draft", revision: 1 } } });
        const latest = await loadTeacherFeedbackWithGateway(client, attemptId, teacher);
        if (latest.status !== "loaded") throw new Error("missing teacher draft");
        expect(latest.item.feedback.questionComments).toEqual(draft.questionComments);
        expect((await loadStudentFeedbackWithGateway(client, attemptId, organizationId, studentId)).status).toBe("not_found");
        const returned = await returnTeacherFeedbackWithGateway(client, latest.item.feedback, teacher);
        expect(returned).toMatchObject({ status: "returned", item: { feedback: { id: draft.id, revision: 2 } } });

        const owner = await loadStudentAttemptWithGateway(client, attemptId, student);
        if (owner.status !== "loaded") throw new Error("missing student submission");
        expect(owner.detail.handwritingRef).toEqual(attempt.drawingsRef);
        const review = studentTrustedOfficialReviewFromUnknown(owner.detail.trustedReview);
        if (!review) throw new Error("missing trusted student review");
        const results = review.questionResults.map(result => ({
            ...result, retakeSourceAttemptId: owner.detail.attempt.retake?.sourceAttemptId,
        }));
        const target = results.find(item => item.questionId === anchor.questionId && item.questionNumber === anchor.questionNumber)!;
        expect(target.status).toBe(status);
        const restored = await downloadRemoteStudentHandwriting("https://example.invalid/ink", async () =>
            new Response(archive, { headers: { "Content-Type": "application/json" } }));
        const studentInk = extractInkEvidence(restored!, resolveInkRegion(target, results)!);
        const sourceId = owner.detail.attempt.retake?.sourceAttemptId;
        let priorInk;
        if (original && sourceId) {
            expect(sourceId).toBe(original.previous.id);
            const denied = await loadStudentAttemptWithGateway(original.client, sourceId, { ...student, studentId: "other-student" });
            expect(denied.status).toBe("not_found");
            const prior = await loadStudentAttemptWithGateway(original.client, sourceId, student);
            if (prior.status !== "loaded") throw new Error("missing student original");
            expect(prior.detail.handwritingRef).toEqual(original.previous.drawingsRef);
            const earlier = studentTrustedOfficialReviewFromUnknown(prior.detail.trustedReview);
            if (!earlier) throw new Error("missing original review");
            const question = earlier.questionResults.find(item => item.questionId === target.questionId)!;
            const restoredPrior = await downloadRemoteStudentHandwriting("https://example.invalid/earlier-ink", async () =>
                new Response(earlierArchive, { headers: { "Content-Type": "application/json" } }));
            priorInk = extractInkEvidence(restoredPrior!, resolveInkRegion(question, earlier.questionResults)!);
        }
        const visible = await loadStudentFeedbackWithGateway(client, attemptId, organizationId, studentId);
        const opened = await markStudentFeedbackOpenedWithGateway(client, draft.id, organizationId, studentId);
        for (const result of [visible, opened]) {
            if (result.status !== "loaded" && result.status !== "opened") throw new Error("missing returned feedback");
            const { questionComments } = result.item.feedback;
            expect(questionComments).toEqual([anchor]);
            expect(anchorStep(questionComments[0], studentInk)).toBe(2);
            expect(hasPriorAnchor(questionComments[0])).toBe(paired);
            if (paired) {
                expect(priorAnchorStep(questionComments[0], sourceId!, priorInk!)).toBe(1);
                expect(priorAnchorStep(questionComments[0], attemptId, priorInk!)).toBeNull();
                expect(priorAnchorStep(questionComments[0], sourceId!, studentInk)).toBeNull();
            }
        }
        for (const [id, org, profile] of [
            [attemptId, "other-org", studentId], [attemptId, organizationId, "other-student"], ["other", organizationId, studentId],
        ]) expect((await loadStudentFeedbackWithGateway(client, id, org, profile)).status).toBe("not_found");
    });
});
