import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadStudentCanonicalAttempt } from "@/app/actions/studentAttempts";
import { attemptToSupabaseRow, examToSupabaseRow, readLocalAttempts, readLocalExams, saveLocalAttempt, saveLocalExam } from "./omrPersistence";
import { buildServerAttempt } from "./studentExamServerGrading";
import { loadStudentAttemptWithGateway } from "./studentAttemptReadGateway";
import type { StudentServerSession } from "./studentServerSession";
import { loadStudentOfficialAttempt } from "./studentAttemptClient";
import { attemptFromStudentAttemptRecord, type StudentAttemptDetail } from "./studentAttemptHistoryContract";
import type { Exam, StoredDataRef } from "@/types/omr";
import type { StudentSession } from "@/utils/storage";

vi.mock("@/app/actions/studentAttempts", () => ({
    listStudentCanonicalAttempts: vi.fn(),
    loadStudentCanonicalAttempt: vi.fn(),
}));
vi.mock("./omrPersistence", async importOriginal => ({
    ...await importOriginal<typeof import("./omrPersistence")>(),
    readLocalAttempts: vi.fn(),
    readLocalExams: vi.fn(),
    saveLocalAttempt: vi.fn(),
    saveLocalExam: vi.fn(),
}));

const session: StudentSession = { studentId: "student-a", name: "학생", identityType: "registered", isGuest: false };
const remote: StoredDataRef = {
    store: "remote", key: "ink-a", kind: "attempt_handwriting",
    attemptId: "attempt-a", organizationId: "org-a", mimeType: "application/json", size: 120,
};
const detail: StudentAttemptDetail = {
    attempt: {
        id: "attempt-a", studentId: session.studentId, studentName: session.name, identityType: "registered",
        examId: "exam-a", examTitle: "시험", status: "completed", score: 0, totalScore: 1,
        startedAt: "2026-09-08T00:00:00Z", finishedAt: "2026-09-08T01:00:00Z",
        questionResults: [{ questionId: 11, questionNumber: 3, score: 1, earnedScore: 0, status: "wrong", selectedAnswer: 2 }],
    },
    exam: { id: "exam-a", title: "시험", createdAt: "2026-09-07T00:00:00Z", questions: [{ id: 11, number: 3 }] },
    handwritingRef: remote,
};

describe("student owner detail handwriting", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.mocked(readLocalAttempts).mockReturnValue([]);
        vi.mocked(loadStudentCanonicalAttempt).mockResolvedValue({ status: "loaded", detail });
    });

    it("restores the server pointer on a new device without storing it in local review data", async () => {
        const found = await loadStudentOfficialAttempt(detail.attempt.id, session);
        expect(found?.handwritingRef).toEqual(remote);
        expect(found?.attempt.drawingsRef).toBeUndefined();
        expect(saveLocalAttempt).toHaveBeenCalledWith(found?.attempt);
        expect(saveLocalExam).toHaveBeenCalledWith(found?.exam);
        expect(JSON.stringify([found?.attempt, found?.exam])).not.toContain(remote.key);
    });

    it.each([
        ["weekly", 3, 100, 33.33],
        ["official", 45, 100, 2.22],
        ["retake", 3, 66.67, 33.33],
        ["fractional", 3, 5.67, 2.33],
        ["historical retake", 4, 100, 50],
    ] as const)("keeps the server's exact %s grade through the owner gateway and client cache", async (kind, count, total, score) => {
        const owner: StudentServerSession = {
            ...session, organizationId: "org-a", identityType: "registered", studentName: session.name,
            audience: "omr-student", schemaVersion: 2, version: 2, kind: "student", issuedAt: 0, expiresAt: Number.MAX_SAFE_INTEGER,
        };
        const exam: Exam = {
            ...detail.exam, organizationId: owner.organizationId, questions: Array.from({ length: count }, (_, i) => ({
                id: i + 1, number: i + 1, answer: 3, ...(kind === "fractional" ? { score: [2.334, 2.334, 1][i] } : {}),
            })),
        };
        const retry = kind.endsWith("retake");
        // Old equal-share retakes used only the submitted subset as their grading snapshot.
        const snapshot = kind === "historical retake" ? { ...exam, questions: exam.questions.slice(1, 3) } : exam;
        const submitted = buildServerAttempt({
            examId: exam.id, submissionId: "submit", answers: { [retry ? 2 : 1]: 3 }, startedAt: detail.attempt.startedAt,
            retake: retry ? { mode: "wrong", questionIds: [2, 3], sourceAttemptId: "original", createdAt: detail.attempt.startedAt } : undefined,
        }, snapshot, owner, detail.attempt.id, detail.attempt.finishedAt);
        const result = await loadStudentAttemptWithGateway({
            from: table => ({ select: () => ({
                eq() { return this; }, gt() { return this; }, order() { return this; },
                async limit() { return { data: [], error: null }; },
                async maybeSingle() {
                    const row = table === "omr_attempts" ? attemptToSupabaseRow(submitted) : examToSupabaseRow(exam);
                    return { data: JSON.parse(JSON.stringify(row)), error: null };
                },
            }) }),
        }, submitted.id, owner);
        if (result.status !== "loaded") throw Error(result.status);
        const recovery = retry ? { retake: { targetCount: 2, recoveredCount: 1, regressedCount: 0 } } : undefined;
        vi.mocked(loadStudentCanonicalAttempt).mockResolvedValueOnce({ status: "loaded", detail: { ...result.detail, recovery } });
        const found = await loadStudentOfficialAttempt(submitted.id, session);
        expect(found?.trustedReview?.scoreSummary).toMatchObject({ totalScore: total, earnedScore: score });
        expect(found?.recovery).toEqual(recovery);
        expect(saveLocalAttempt).toHaveBeenCalledWith(expect.objectContaining({ totalScore: total, score }));
    });

    it("keeps device ink distinct from the signed owner's archive even if caching fails", async () => {
        const drawingsRef = { store: "indexeddb", key: "local-ink" } as const;
        vi.mocked(readLocalAttempts).mockReturnValue([{ ...attemptFromStudentAttemptRecord(detail.attempt), drawingsRef }]);
        vi.mocked(saveLocalAttempt).mockRejectedValueOnce(new Error("cache unavailable"));
        const found = await loadStudentOfficialAttempt(detail.attempt.id, session);
        expect(found?.attempt.drawingsRef).toEqual(drawingsRef);
        expect(found?.handwritingRef).toEqual(remote);
    });

    it("does not promote local pointers, other asset kinds or mismatched submissions into owner refs", async () => {
        for (const handwritingRef of [
            undefined, { ...remote, store: "indexeddb" as const }, { ...remote, attemptId: "other" },
            { ...remote, kind: "problem_pdf" as const },
        ]) {
            vi.mocked(loadStudentCanonicalAttempt).mockResolvedValueOnce({ status: "loaded", detail: { ...detail, handwritingRef } });
            const found = await loadStudentOfficialAttempt(detail.attempt.id, session);
            expect(found?.source).toBe("server");
            expect(found).not.toHaveProperty("handwritingRef");
        }
    });

    it("does not merge device artifacts or cache another attempt or signed-in student's detail", async () => {
        expect(await loadStudentOfficialAttempt("another-attempt", session)).toBeNull();
        expect(await loadStudentOfficialAttempt(detail.attempt.id, { ...session, studentId: "student-b" })).toBeNull();
        expect(readLocalAttempts).not.toHaveBeenCalled();
        expect(saveLocalAttempt).not.toHaveBeenCalled();
        expect(saveLocalExam).not.toHaveBeenCalled();
    });

    it("preserves the local-only review flow without presenting device data as an owner ref", async () => {
        vi.mocked(loadStudentCanonicalAttempt).mockResolvedValueOnce({ status: "local_only" });
        const drawings = { 1: ["local"] };
        vi.mocked(readLocalAttempts).mockReturnValue([{ ...attemptFromStudentAttemptRecord(detail.attempt), drawings }]);
        vi.mocked(readLocalExams).mockReturnValue([detail.exam]);
        const found = await loadStudentOfficialAttempt(detail.attempt.id, session);
        expect(found?.source).toBe("local");
        expect(found?.attempt.drawings).toBe(drawings);
        expect(found).not.toHaveProperty("handwritingRef");
    });
});
