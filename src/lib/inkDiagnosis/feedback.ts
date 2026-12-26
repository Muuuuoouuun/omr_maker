import type { QuestionFeedbackComment, QuestionResult, SolutionEvent } from "@/types/omr";
import { sha256HexUtf8 } from "@/lib/sha256";
import { inkEvidenceId, visibleStep } from "./evidenceId";
import { isSafeInkRegion } from "./geometry";
import { validInkFocus } from "./focus";
import { validSolutionEvents } from "@/lib/solutionEvents";
import type { InkEvidence, InkStep } from "./types";
import { isInkComment, MAX_INK_COMMENT, parseAnchor, PREFIX } from "./anchorFormat";

export { isInkComment, MAX_INK_COMMENT };

// This is a display locator, not authorization. An edited archive or different line
// segmentation must leave the teacher's text intact without marking another line.
function locator(questionId: number, evidence: InkEvidence, step: InkStep) {
    const hash = sha256HexUtf8(JSON.stringify([questionId, visibleStep(step)]));
    return PREFIX + [evidence.region.page, step.id, step.firstStroke, step.lastStroke, hash].join(":");
}

export function inkComment(
    row: Pick<QuestionResult, "questionId" | "questionNumber">, evidence: InkEvidence, stepId: number, text: string,
): QuestionFeedbackComment | null {
    const step = evidence.steps.find(s => s.id === stepId);
    const body = text.trim();
    if (!step || evidence.truncated || !body || body.length > MAX_INK_COMMENT) return null;
    return {
        id: locator(row.questionId, evidence, step), questionId: row.questionId,
        questionNumber: row.questionNumber, visibility: "student_visible", body,
    };
}

export function anchorStep(comment: QuestionFeedbackComment, evidence: InkEvidence) {
    const anchor = parseAnchor(comment);
    if (!anchor || !evidence || evidence.truncated) return null;
    const step = evidence.steps.find(s => s.id === anchor.stepId);
    return step && locator(comment.questionId, evidence, step) === anchor.currentId ? step.id : null;
}

export function hasPriorAnchor(comment: QuestionFeedbackComment): boolean {
    return !!parseAnchor(comment)?.priorStepId;
}

export function unlinkInkComment(comment: QuestionFeedbackComment): QuestionFeedbackComment {
    const anchor = parseAnchor(comment);
    return anchor?.priorStepId ? { ...comment, id: anchor.currentId } : comment;
}

function validPrior(evidence: InkEvidence, page: number, stepId: number) {
    if (evidence?.truncated !== false || !isSafeInkRegion(evidence.region) || evidence.region.page !== page
        || !Array.isArray(evidence.steps) || evidence.steps.length > 24
        || !Number.isSafeInteger(stepId) || stepId < 1 || stepId > evidence.steps.length) return false;
    for (const [i, step] of evidence.steps.entries()) {
        if (step?.id !== i + 1 || !Array.isArray(step.fragments) || !step.fragments.length
            || step.firstStroke !== step.fragments[0]?.strokeNumber || step.lastStroke !== step.fragments.at(-1)?.strokeNumber) return false;
        for (const f of step.fragments) {
            if (!Number.isSafeInteger(f?.strokeNumber) || f.strokeNumber <= 0
                || (f.width !== undefined && !Number.isFinite(f.width)) || !Array.isArray(f.points) || !f.points.length) return false;
            for (const p of f.points) if (!Number.isFinite(p?.x) || !Number.isFinite(p?.y)) return false;
        }
    }
    return true;
}

/** The caller separately verifies the current step and the official retake relationship.
 * Bind the entire prior crop so a partial replay cannot silently shift the approved line. */
export function linkInkComment(
    comment: QuestionFeedbackComment, sourceAttemptId: string, evidence: InkEvidence, stepId: number,
): QuestionFeedbackComment | null {
    const anchor = parseAnchor(comment, true);
    if (!anchor || !Number.isSafeInteger(comment.questionId) || comment.questionId <= 0
        || !Number.isSafeInteger(comment.questionNumber) || comment.questionNumber <= 0
        || typeof comment.body !== "string" || !comment.body.trim() || comment.body.length > MAX_INK_COMMENT
        || typeof sourceAttemptId !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(sourceAttemptId)
        || !validPrior(evidence, anchor.page, stepId)) return null;
    const hash = sha256HexUtf8(JSON.stringify([
        "ink-prior:v2", sourceAttemptId, comment.questionId, comment.questionNumber, anchor.currentId, stepId, inkEvidenceId(evidence),
    ]));
    const id = "ink:v2:" + anchor.currentId.slice(PREFIX.length) + ":" + stepId + ":" + hash;
    const { questionId, questionNumber, visibility, body } = comment;
    return { id, questionId, questionNumber, visibility, body,
        ...(validInkFocus(comment.inkFocus) && { inkFocus: comment.inkFocus }) };
}

export function priorAnchorStep(comment: QuestionFeedbackComment, sourceAttemptId: string, evidence: InkEvidence): number | null {
    const stepId = parseAnchor(comment)?.priorStepId;
    return stepId && linkInkComment(comment, sourceAttemptId, evidence, stepId)?.id === comment.id ? stepId : null;
}

export function updateInkComments(
    comments: QuestionFeedbackComment[], questionId: number, next: QuestionFeedbackComment | null,
) {
    if (next && (next.questionId !== questionId || !isInkComment(next))) return comments;
    const retained = comments.filter(c => c.questionId !== questionId || !isInkComment(c));
    return next ? [...retained, next] : retained;
}

/** Device timestamps are observational. Never infer causality or compare partial numeric inputs to the key. */
export function answerChangeObservation(events: SolutionEvent[] | undefined, row: QuestionResult, step: InkStep) {
    if (!validSolutionEvents(events, row.answerType === "numeric" ? 999 : 5)
        || !step.startedAt || !step.endedAt || !Number.isSafeInteger(step.startedAt) || !Number.isSafeInteger(step.endedAt)
        || step.startedAt < 0 || step.endedAt < step.startedAt
        || events.some((ev, i) => i && ev.at < events[i - 1].at)) return;
    const answers = events.filter(event => event.kind !== "visit");
    const before = answers.filter(event => event.at < step.startedAt!).at(-1);
    const after = answers.find(event => event.at > step.endedAt!);
    const final = answers.at(-1);
    if (!after || !final || (final.kind === "answer" ? final.value : undefined) !== row.selectedAnswer) return;
    if (final.kind === "clear") return "이 필기 뒤에 답안을 지우고 미응답으로 제출했습니다.";
    if (row.answerType === "numeric") {
        return "이 필기 뒤에도 단답형 입력 기록이 있습니다. 마지막 계산값과 제출값을 대조해 보세요.";
    }
    if (before?.kind === "answer" && before.value === row.correctAnswer && row.status === "wrong") {
        return "이 단계 전에는 정답을 선택했고 최종 제출값은 달랐습니다. 답을 바꾼 근거를 확인해 보세요.";
    }
    if (after.kind === "clear") return "이 필기 뒤에 답안을 지웠습니다. 답을 다시 고른 근거를 확인해 보세요.";
    if (after.kind === "answer" && before?.kind === "answer" && before.value !== after.value) {
        return `이 필기 전에는 ${before.value}번, 이후에는 ${after.value}번을 선택했습니다. 두 선택지의 근거를 대조해 보세요.`;
    }
}
