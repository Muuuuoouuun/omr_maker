import {
    listStudentCanonicalAttempts,
    loadStudentCanonicalAttempt,
} from "@/app/actions/studentAttempts";
import {
    attemptFromStudentAttemptRecord,
    examFromStudentAttemptReviewExam,
    studentTrustedOfficialReviewFromUnknown,
    type StudentTrustedOfficialReview,
    type StudentReviewRecovery,
} from "@/lib/studentAttemptHistoryContract";
import {
    readLocalAttempts,
    readLocalExams,
    saveLocalAttempt,
    withLocalServerConfirmation,
    saveLocalExam,
} from "@/lib/omrPersistence";
import { attemptBelongsToSession, type StudentSession } from "@/utils/storage";
import type { Attempt, Exam, StoredDataRef } from "@/types/omr";
import { INITIAL_CAPACITY_EXCEEDED_ERROR } from "@/lib/initialOperationsPolicy";

type StudentAttemptDetailSource = "server" | "local";

export interface StudentAttemptClientListResult {
    items: Attempt[];
    remoteLoaded: boolean;
    comparableRetakeIds?: string[];
    remoteStatus?: "unauthorized" | "service_unavailable";
    remoteError?: string;
}

export interface StudentAttemptClientDetail {
    attempt: Attempt;
    exam: Exam;
    source: StudentAttemptDetailSource;
    /** Owner-detail only. Keep it separate from the attempt persisted to this device. */
    handwritingRef?: StoredDataRef;
    retakeEligibleQuestionIds?: number[];
    trustedReview?: StudentTrustedOfficialReview;
    recovery?: StudentReviewRecovery;
}

export function safeExamStubFromStudentAttempt(attempt: Attempt): Exam {
    return {
        id: attempt.examId,
        title: attempt.examTitle,
        createdAt: attempt.startedAt,
        questions: (attempt.questionResults || []).map(result => ({
            id: result.questionId,
            number: result.questionNumber,
        })),
    };
}

function localAttemptsForSession(session: StudentSession): Attempt[] {
    return readLocalAttempts().filter(attempt => attemptBelongsToSession(attempt, session));
}

function localAttemptDetail(attemptId: string, session: StudentSession): StudentAttemptClientDetail | null {
    const attempt = localAttemptsForSession(session).find(candidate => candidate.id === attemptId);
    if (!attempt) return null;
    const exam = readLocalExams().find(candidate => candidate.id === attempt.examId);
    return exam ? { attempt, exam, source: "local" } : null;
}

function withLocalStudentArtifacts(attempt: Attempt, session: StudentSession): Attempt {
    const local = localAttemptsForSession(session).find(candidate => candidate.id === attempt.id);
    if (!local) return attempt;
    return {
        ...attempt,
        drawings: local.drawings,
        drawingsRef: local.drawingsRef,
        handwriting: local.handwriting,
        handwritingArchived: local.handwritingArchived,
        handwritingPlan: local.handwritingPlan,
        drawingPageCount: local.drawingPageCount,
        drawingStrokeCount: local.drawingStrokeCount,
        questionDrawings: local.questionDrawings,
    };
}

export async function loadStudentOfficialAttempts(
    session: StudentSession,
): Promise<StudentAttemptClientListResult> {
    if (session.isGuest) {
        return { items: localAttemptsForSession(session), remoteLoaded: false };
    }

    const result = await listStudentCanonicalAttempts();
    if (result.status === "loaded") {
        const attempts = result.attempts.map(record => withLocalServerConfirmation(
            withLocalStudentArtifacts(attemptFromStudentAttemptRecord(record), session),
        ));
        return { items: attempts, remoteLoaded: true, comparableRetakeIds: result.comparableRetakeIds };
    }
    if (result.status === "local_only") {
        return { items: localAttemptsForSession(session), remoteLoaded: false };
    }
    return {
        items: [],
        remoteLoaded: false,
        remoteStatus: result.status,
        remoteError: result.status === "unauthorized"
            ? "Student server session is missing"
            : result.error === INITIAL_CAPACITY_EXCEEDED_ERROR
                ? INITIAL_CAPACITY_EXCEEDED_ERROR
                : result.error || "Official student attempts unavailable",
    };
}

export async function loadStudentOfficialAttempt(
    attemptId: string,
    session: StudentSession,
): Promise<StudentAttemptClientDetail | null> {
    if (session.isGuest) return localAttemptDetail(attemptId, session);

    const result = await loadStudentCanonicalAttempt(attemptId);
    if (result.status === "loaded") {
        // A sign-in change in another tab must not mix this device's artifacts
        // with a different signed owner's submission.
        if (result.detail.attempt.id !== attemptId || result.detail.attempt.studentId !== session.studentId) return null;
        const { handwritingRef } = result.detail;
        const trustedReview = studentTrustedOfficialReviewFromUnknown(result.detail.trustedReview, result.detail.attempt);
        const attempt = withLocalServerConfirmation(withLocalStudentArtifacts(
            attemptFromStudentAttemptRecord(result.detail.attempt),
            session,
        ));
        const exam = examFromStudentAttemptReviewExam(result.detail.exam);
        try {
            await saveLocalAttempt(attempt);
            saveLocalExam(exam);
        } catch {
            // The signed owner detail remains authoritative even when the
            // optional device cache is unavailable.
        }
        return {
            attempt,
            exam,
            source: "server",
            ...(handwritingRef?.store === "remote" && handwritingRef.kind === "attempt_handwriting"
                && handwritingRef.attemptId === attempt.id ? { handwritingRef } : {}),
            ...(result.detail.retakeEligibleQuestionIds
                ? { retakeEligibleQuestionIds: [...result.detail.retakeEligibleQuestionIds] }
                : {}),
            ...(trustedReview
                ? { trustedReview, recovery: result.detail.recovery }
                : {}),
        };
    }
    if (result.status === "local_only") return localAttemptDetail(attemptId, session);
    return null;
}
