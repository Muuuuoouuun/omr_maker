import {
    loadTeacherCanonicalFeedback,
    returnTeacherCanonicalFeedback,
    saveTeacherCanonicalFeedback,
} from "@/app/actions/feedback";
import { cacheFeedbackEnvelope } from "@/lib/feedbackClientCache";
import {
    loadAttemptFeedback as loadLegacyAttemptFeedback,
    returnAttemptFeedback as returnLegacyAttemptFeedback,
    saveAttemptFeedbackDraft as saveLegacyAttemptFeedbackDraft,
} from "@/lib/feedbackPersistence";
import type { PersistenceResult } from "@/lib/omrPersistence";
import type { Attempt, AttemptFeedback, PdfDrawings } from "@/types/omr";

function feedbackConflictMessage(currentStatus?: string): string {
    if (currentStatus === "returned" || currentStatus === "archived") {
        return "이미 반환된 피드백은 유지되었습니다. 새로고침 후 서버 내용을 비교해 주세요.";
    }
    if (currentStatus === "draft") {
        return "다른 탭에서 더 최신 초안이 저장되었습니다. 새로고침 후 서버 내용을 비교해 주세요.";
    }
    return "서버의 피드백 상태가 변경되었습니다. 새로고침 후 다시 확인해 주세요.";
}

type FeedbackScope = Pick<Attempt, "examId" | "organizationId" | "studentProfileId">;

function belongsTo(feedback: AttemptFeedback, attemptId: string, scope?: FeedbackScope) {
    return feedback.attemptId === attemptId && (!scope || (feedback.examId === scope.examId
        && (!feedback.organizationId || !scope.organizationId || feedback.organizationId === scope.organizationId)
        && (!feedback.studentProfileId || !scope.studentProfileId || feedback.studentProfileId === scope.studentProfileId)));
}

function assertScope(feedback: AttemptFeedback, attemptId: string, scope?: FeedbackScope) {
    if (!belongsTo(feedback, attemptId, scope)) throw new Error("피드백의 응시 정보를 확인할 수 없습니다.");
}

export async function loadTeacherAttemptFeedback(attemptId: string, scope?: FeedbackScope): Promise<AttemptFeedback | null> {
    const result = await loadTeacherCanonicalFeedback(attemptId);
    if (result.status === "loaded") {
        assertScope(result.item.feedback, attemptId, scope);
        return cacheFeedbackEnvelope(result.item);
    }
    if (result.status === "local_only") {
        const legacy = await loadLegacyAttemptFeedback(attemptId);
        if (legacy) assertScope(legacy, attemptId, scope);
        return legacy;
    }
    if (result.status === "not_found") return null;
    // An inaccessible or unreachable record is never an empty draft.
    throw new Error(result.status === "unauthorized" ? "교사 로그인 상태를 확인해 주세요." : "기존 피드백을 불러올 수 없습니다.");
}

export async function saveTeacherAttemptFeedbackDraft(
    feedback: AttemptFeedback,
    markup?: PdfDrawings,
): Promise<PersistenceResult> {
    const result = await saveTeacherCanonicalFeedback(feedback, markup);
    if (result.status === "saved") {
        assertScope(result.item.feedback, feedback.attemptId, feedback);
        const cached = await cacheFeedbackEnvelope(result.item);
        return { localSaved: !!cached, remoteSaved: true };
    }
    if (result.status === "local_only") return saveLegacyAttemptFeedbackDraft(feedback, markup);
    if (result.status === "conflict") {
        return {
            localSaved: false,
            remoteSaved: false,
            remoteError: feedbackConflictMessage(result.currentStatus),
        };
    }
    return {
        localSaved: false,
        remoteSaved: false,
        remoteError: result.status === "unauthorized"
            ? "교사 로그인 상태를 확인해 주세요."
            : result.error || "피드백 서버에 연결하지 못했습니다.",
    };
}

export async function returnTeacherAttemptFeedback(feedback: AttemptFeedback): Promise<PersistenceResult> {
    const result = await returnTeacherCanonicalFeedback(feedback);
    if (result.status === "returned") {
        assertScope(result.item.feedback, feedback.attemptId, feedback);
        const cached = await cacheFeedbackEnvelope(result.item);
        return { localSaved: !!cached, remoteSaved: true };
    }
    if (result.status === "local_only") return returnLegacyAttemptFeedback(feedback.id);
    if (result.status === "conflict") {
        return {
            localSaved: false,
            remoteSaved: false,
            remoteError: feedbackConflictMessage(result.currentStatus),
        };
    }
    return {
        localSaved: false,
        remoteSaved: false,
        remoteError: result.status === "unauthorized"
            ? "교사 로그인 상태를 확인해 주세요."
            : result.error || "피드백 서버에 연결하지 못했습니다.",
    };
}
