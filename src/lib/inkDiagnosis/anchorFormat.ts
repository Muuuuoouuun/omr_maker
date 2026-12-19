import type { QuestionFeedbackComment } from "@/types/omr";

export const PREFIX = "ink:v1:";
const ANCHOR = /^ink:v1:(\d+):(\d+):(\d+):(\d+):([0-9a-f]{64})$/;
const PAIR = /^ink:v2:(.{1,100}):([1-9]\d?):[0-9a-f]{64}$/;
export const MAX_INK_COMMENT = 900;

export function parseAnchor(comment: QuestionFeedbackComment, pairing = false) {
    if (comment?.visibility !== "student_visible" || typeof comment.id !== "string") return null;
    const pair = PAIR.exec(comment.id);
    const currentId = pair ? PREFIX + pair[1] : comment.id;
    const current = ANCHOR.exec(currentId);
    if (!current) return null;
    const [page, stepId, first, last] = current.slice(1, 5).map(Number);
    const priorStepId = pair ? +pair[2] : null;
    // Preserve legacy v1 reads. New pairs must fit the current extractor's limits.
    if ((pair || pairing) && (page < 1 || page > 2000 || stepId < 1 || stepId > 24
        || first < 1 || first > last || last > 4096 || (priorStepId && priorStepId > 24)
        || currentId !== PREFIX + [page, stepId, first, last, current[5]].join(":"))) return null;
    return { currentId, page, stepId, priorStepId };
}

export function isInkComment(comment: QuestionFeedbackComment) {
    return !!parseAnchor(comment);
}
