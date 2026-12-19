import { questionAnswerMax, type Attempt, type QuestionResult } from "@/types/omr";
import { buildCanonicalQuestionResultEvidence } from "../canonicalQuestionResultManifest";
import { isMiss, relatedMistakes, sameQuestionDefinition } from "../mistakeHistory";
import { getAttemptQuestionResults } from "../premiumAnalytics";
import { canonicalQuestionIdFor } from "../questionBank";
import { isSafeInkRegion, resolveInkRegion } from "./geometry";

export type RelatedWorkRequest = {
    attempt: Attempt;
    row: QuestionResult;
    candidate: Attempt;
    previousRow: QuestionResult;
    loaded: Attempt;
};

function validId(value?: string): value is string {
    return typeof value === "string" && !!value && value.trim() === value;
}

function registeredOwner(record: Attempt) {
    const owner = record.studentProfileId ?? record.studentId;
    if (record.status !== "completed" || record.identityType !== "registered" || record.guestId
        || !validId(record.id) || !validId(record.examId) || !validId(record.organizationId)
        || !validId(owner) || /^guest:/i.test(owner)
        || (record.studentId !== undefined && (!validId(record.studentId) || /^guest:/i.test(record.studentId)))) return null;
    return owner;
}

const digest = /^sha256:[a-f0-9]{64}$/;

function hasSubmission(record: Attempt, row: QuestionResult) {
    return !record.questionResultsSource && Array.isArray(record.questionResults)
        && record.questionResults.length > 0 && record.questionResults.length <= 500
        && record.questionResults.length === record.questionResultsQuestionCount
        && digest.test(record.questionResultsDefinitionManifestHash ?? "")
        && digest.test(record.questionResultsFullEvidenceHash ?? "")
        && Number.isSafeInteger(row.questionId) && row.questionId > 0
        && Number.isSafeInteger(row.questionNumber) && row.questionNumber > 0
        && isMiss(row) && row.attemptId === record.id && row.examId === record.examId
        && row.organizationId === record.organizationId && row.identityType === record.identityType
        && row.studentId === record.studentId && row.studentProfileId === record.studentProfileId
        && row.canonicalQuestionId === canonicalQuestionIdFor(record.examId, row.questionId)
        && row.retakeSourceAttemptId === record.retake?.sourceAttemptId && row.retakeMode === record.retake?.mode
        && (!record.retake || (Array.isArray(record.retake.questionIds) && record.retake.questionIds.includes(row.questionId)));
}

/** Cheap visibility check for an existing history match. Only verifyRelatedWork
 * can authorize locating strokes after the teacher reloads the selected work. */
export function canOpenRelatedWork(input: Omit<RelatedWorkRequest, "loaded">): boolean {
    const { attempt, row, candidate, previousRow } = input;
    const owner = registeredOwner(attempt);
    return !!owner && registeredOwner(candidate) === owner
        && attempt.organizationId === candidate.organizationId
        && (attempt.studentId && candidate.studentId ? attempt.studentId === candidate.studentId
            : attempt.studentProfileId === candidate.studentProfileId)
        && attempt.id !== candidate.id && attempt.examId !== candidate.examId
        && Date.parse(candidate.finishedAt) < Date.parse(attempt.finishedAt)
        && candidate.handwritingArchived === true
        && hasSubmission(attempt, row) && hasSubmission(candidate, previousRow)
        && (previousRow.pdfRegion ? isSafeInkRegion(previousRow.pdfRegion)
            : !candidate.retake && !!previousRow.pdfLocation);
}

// Bind a transported selection to the exact submitted row, including its tags,
// marks and PDF coordinates. Serialized objects need not share references.
function sameResult(attempt: Attempt, verified: QuestionResult, listed: QuestionResult) {
    return verified === listed || (sameQuestionDefinition(verified, listed)
        && buildCanonicalQuestionResultEvidence(attempt, [verified]).questionResultsFullEvidenceHash
        === buildCanonicalQuestionResultEvidence(attempt, [listed]).questionResultsFullEvidenceHash);
}

function canonicalMiss(attempt: Attempt, requested: QuestionResult) {
    if (attempt.questionResultsSource || !attempt.questionResults?.length || !attempt.answers) return null;
    // getAttemptQuestionResults accepts only canonical submissions. An empty
    // question list prevents reconstructing an old submission from today's exam.
    const rows = getAttemptQuestionResults({
        id: attempt.examId, title: attempt.examTitle, createdAt: attempt.startedAt, questions: [],
    }, attempt);
    const row = rows.find(item => item.questionId === requested.questionId);
    if (!row || !isMiss(row) || !sameResult(attempt, row, requested)
        || rows.some(other => other !== row && other.questionNumber === row.questionNumber)
        || row.canonicalQuestionId !== canonicalQuestionIdFor(attempt.examId, row.questionId)
        || !row.correctAnswer || row.correctAnswer > questionAnswerMax(row)
        || (row.selectedAnswer ?? 0) > questionAnswerMax(row)
        || row.selectedAnswer !== attempt.answers[row.questionId]
        || row.retakeSourceAttemptId !== attempt.retake?.sourceAttemptId
        || row.retakeMode !== attempt.retake?.mode) return null;
    return row;
}

/** Check the clicked history entry against fresh detail before reading any
 * archive. Never substitute a different question that happens to match now. */
export function verifyRelatedWork(input: RelatedWorkRequest): QuestionResult | null {
    try {
        const { attempt, row, candidate, previousRow, loaded } = input;
        if (!canOpenRelatedWork(input) || !registeredOwner(loaded)
            || candidate.organizationId !== loaded.organizationId
            || candidate.studentId !== loaded.studentId || candidate.studentProfileId !== loaded.studentProfileId
            || candidate.id !== loaded.id || candidate.examId !== loaded.examId
            || candidate.finishedAt !== loaded.finishedAt || candidate.examTitle !== loaded.examTitle
            || loaded.handwritingArchived !== true
            || candidate.questionResultsQuestionCount !== loaded.questionResultsQuestionCount
            || candidate.questionResultsDefinitionManifestHash !== loaded.questionResultsDefinitionManifestHash
            || candidate.questionResultsFullEvidenceHash !== loaded.questionResultsFullEvidenceHash
            || candidate.questionResults?.length !== loaded.questionResults?.length) return null;

        const current = canonicalMiss(attempt, row);
        const previous = canonicalMiss(loaded, previousRow);
        if (!current || !previous) return null;
        const match = relatedMistakes(attempt, current, [candidate]).matches.find(item =>
            item.row.questionId === previous.questionId);
        if (!match || !sameResult(loaded, previous, match.row)
            || !resolveInkRegion(previous, loaded.questionResults ?? [])) return null;
        return previous;
    } catch {
        // Malformed or stale persisted evidence is never an archive locator.
        return null;
    }
}
