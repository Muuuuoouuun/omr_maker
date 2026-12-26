import { canonicalUtcTimestampMicrosecondKey as timeKey } from "./canonicalCollectionContract";
import { evidencePosition, questionDefinitionScore } from "./questionResultBuilder";
import {
    studentAttemptRecordFromAttempt,
    studentAttemptReviewExamFromExam,
    type StudentAttemptDetailResult,
    type StudentAttemptListResult,
    type StudentAttemptReviewExam,
    type StudentTrustedOfficialReview,
    type StudentReviewRecovery,
} from "@/lib/studentAttemptHistoryContract";
import type { StudentServerSession } from "@/lib/studentServerSession";
import {
    attemptFromSupabaseRow,
    examFromSupabaseRow,
    type SupabaseAttemptRow,
    type SupabaseExamRow,
} from "@/lib/omrPersistence";
import { SUPABASE_ATTEMPT_LIST_READ_COLUMNS, SUPABASE_ATTEMPT_READ_COLUMNS } from "@/lib/supabaseReadColumns";
import { attemptFromSupabaseListRow } from "@/lib/supabaseListProjection";
import {
    INITIAL_CAPACITY_EXCEEDED_ERROR,
    INITIAL_OPERATIONS_LIMITS,
} from "@/lib/initialOperationsPolicy";
import type { Attempt, Exam, QuestionResult } from "@/types/omr";
import { isRemoteAssetStoredDataRef } from "@/lib/remoteAssetContract.server";
import {
    attestCanonicalQuestionResultEvidence,
    buildCanonicalExamDefinitionManifest,
    hasCanonicalQuestionResultEvidenceAttestation,
} from "@/lib/canonicalQuestionResultManifest";
import {
    buildLearningRecommendations,
    buildStudentWeaknessGroups,
    resolveAttemptGrading,
    summarizeAttemptBehavior,
    summarizeCanonicalQuestionSubset,
} from "@/lib/premiumAnalytics";

import { buildAttemptRetakeRecovery, buildSourceAttemptRecovery } from "./retakeRecovery";

interface StudentAttemptReadResult<T> {
    data: T | null;
    error: { message?: string } | null;
}

interface StudentAttemptReadQuery {
    eq(column: string, value: string): StudentAttemptReadQuery;
    gt(column: string, value: string): StudentAttemptReadQuery;
    order(column: string, options: { ascending: boolean }): StudentAttemptReadQuery;
    limit(value: number): PromiseLike<StudentAttemptReadResult<unknown[]>>;
    maybeSingle(): PromiseLike<StudentAttemptReadResult<unknown>>;
}

export interface StudentAttemptReadGatewayClient {
    from(table: "omr_attempts" | "omr_exams" | "omr_attempt_sessions"): {
        select(columns: string): StudentAttemptReadQuery;
    };
}

function clean(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

function attemptMatchesSession(attempt: Attempt, session: StudentServerSession): boolean {
    if (
        clean(attempt.organizationId) !== clean(session.organizationId)
        || clean(attempt.studentProfileId) !== clean(session.studentId)
        || clean(attempt.studentId) !== clean(session.studentId)
        || attempt.status !== "completed"
    ) {
        return false;
    }
    const questionIds = new Set<number>();
    return Array.isArray(attempt.questionResults) && attempt.questionResults.every(result => {
        if (
            clean(result.attemptId) !== clean(attempt.id)
            || clean(result.examId) !== clean(attempt.examId)
            || clean(result.studentId) !== clean(session.studentId)
            || questionIds.has(result.questionId)
        ) {
            return false;
        }
        questionIds.add(result.questionId);
        return true;
    });
}

function parseScopedAttempt(row: unknown, session: StudentServerSession, listProjection = false): Attempt | null {
    try {
        const attempt = listProjection
            ? attemptFromSupabaseListRow(row, attestCanonicalQuestionResultEvidence)
            : attemptFromSupabaseRow(row as SupabaseAttemptRow, attestCanonicalQuestionResultEvidence);
        return attemptMatchesSession(attempt, session) ? attempt : null;
    } catch {
        return null;
    }
}

function minimumChoices(result: QuestionResult): 4 | 5 {
    return Math.max(result.selectedAnswer || 0, result.correctAnswer || 0) > 4 ? 5 : 4;
}

function fallbackReviewExam(attempt: Attempt): StudentAttemptReviewExam {
    return {
        id: attempt.examId,
        title: attempt.examTitle,
        createdAt: attempt.startedAt,
        questions: (attempt.questionResults || []).map(result => ({
            id: result.questionId,
            number: result.questionNumber,
            ...(result.answerType ? { answerType: result.answerType } : {}),
            choices: minimumChoices(result),
            ...(typeof result.correctAnswer === "number" ? { answer: result.correctAnswer } : {}),
            score: result.score,
            ...(result.label ? { label: result.label } : {}),
            ...((result.subject || result.unit || result.concept || result.skill || result.source
                || result.difficulty || result.cognitiveLevel || result.mistakeTypes || result.prerequisites
                || typeof result.expectedTimeSec === "number") ? {
                    tags: {
                        ...(result.subject ? { subject: result.subject } : {}),
                        ...(result.unit ? { unit: result.unit } : {}),
                        ...(result.concept ? { concept: result.concept } : {}),
                        ...(result.skill ? { skill: result.skill } : {}),
                        ...(result.source ? { source: result.source } : {}),
                        ...(result.difficulty ? { difficulty: result.difficulty } : {}),
                        ...(result.cognitiveLevel ? { cognitiveLevel: result.cognitiveLevel } : {}),
                        ...(result.mistakeTypes ? { mistakeTypes: [...result.mistakeTypes] } : {}),
                        ...(result.prerequisites ? { prerequisites: [...result.prerequisites] } : {}),
                        ...(typeof result.expectedTimeSec === "number" ? { expectedTimeSec: result.expectedTimeSec } : {}),
                    },
                } : {}),
            ...(result.pdfLocation ? { pdfLocation: result.pdfLocation } : {}),
            ...(result.pdfRegion ? { pdfRegion: result.pdfRegion } : {}),
            ...(result.passagePdfRegions ? { passagePdfRegions: result.passagePdfRegions } : {}),
        })),
    };
}

function sameOptionalString(left: unknown, right: unknown): boolean {
    return (typeof left === "string" && left.trim() ? left : undefined)
        === (typeof right === "string" && right.trim() ? right : undefined);
}

function samePdfLocation(
    left: Exam["questions"][number]["pdfLocation"],
    right: QuestionResult["pdfLocation"],
): boolean {
    if (!left || !right) return left === right;
    const rounded = evidencePosition(left);
    return left.page === right.page && rounded.x === right.x && rounded.y === right.y;
}

function samePdfRegion(
    left: Exam["questions"][number]["pdfRegion"],
    right: QuestionResult["pdfRegion"],
): boolean {
    if (!left || !right) return left === right;
    const rounded = evidencePosition(left);
    return left.page === right.page && rounded.x === right.x && rounded.y === right.y
        && rounded.width === right.width && rounded.height === right.height;
}

function samePassagePdfRegions(
    left: Exam["questions"][number]["passagePdfRegions"],
    right: QuestionResult["passagePdfRegions"],
): boolean {
    const leftRegions = left || [];
    const rightRegions = right || [];
    return leftRegions.length === rightRegions.length
        && leftRegions.every((region, index) => samePdfRegion(region, rightRegions[index]));
}

function exactCurrentQuestionMatchesSubmitted(
    current: Exam["questions"][number],
    result: QuestionResult,
    totalQuestions: number,
    submittedChoiceCount = minimumChoices(result),
): boolean {
    return current.id === result.questionId
        && current.number === result.questionNumber
        && current.answerType === result.answerType
        && (current.answerType === "numeric" || (current.choices ?? submittedChoiceCount) === submittedChoiceCount)
        && current.answer === result.correctAnswer
        && questionDefinitionScore(current, totalQuestions) === result.score
        && sameOptionalString(current.label, result.label)
        && sameOptionalString(current.tags?.subject, result.subject)
        && sameOptionalString(current.tags?.unit, result.unit)
        && sameOptionalString(current.tags?.concept, result.concept)
        && sameOptionalString(current.tags?.skill, result.skill)
        && sameOptionalString(current.tags?.source, result.source)
        && sameOptionalString(current.tags?.difficulty, result.difficulty)
        && sameOptionalString(current.tags?.cognitiveLevel, result.cognitiveLevel)
        && JSON.stringify(current.tags?.mistakeTypes || []) === JSON.stringify(result.mistakeTypes || [])
        && JSON.stringify(current.tags?.prerequisites || []) === JSON.stringify(result.prerequisites || [])
        && (current.tags?.expectedTimeSec ?? undefined) === (result.expectedTimeSec ?? undefined)
        && samePdfLocation(current.pdfLocation, result.pdfLocation)
        && samePdfRegion(current.pdfRegion, result.pdfRegion)
        && samePassagePdfRegions(current.passagePdfRegions, result.passagePdfRegions);
}

// Finished sessions are short-lived. Fetch the grading questions only, never
// checkpoint data, answer drafts, access settings, lease secrets or raw PDFs.
const SESSION_REVIEW_COLUMNS = [
    "organization_id", "owner_student_id", "identity_type", "status", "exam_id",
    "attempt_id", "submitted_attempt_id", "started_at", "submitted_at", "exam_updated_at",
    "assignment_id", "assignment_revision", "retake_source_attempt_id", "retake_mode", "allowed_question_ids",
    "snapshot_exam:grading_snapshot->>id", "snapshot_org:grading_snapshot->>organizationId",
    "snapshot_version:grading_snapshot->>updatedAt", "snapshot_questions:grading_snapshot->questions",
].join(",");

type SubmittedChoices = Map<number, { choices: 4 | 5 | undefined; matchesCurrent: boolean }>;

async function readSubmittedChoices(
    client: StudentAttemptReadGatewayClient, session: StudentServerSession, attempt: Attempt,
    currentById: ReadonlyMap<number, Exam["questions"][number]>, currentVersion: string,
): Promise<SubmittedChoices | null | undefined> {
    const { data, error } = await client.from("omr_attempt_sessions").select(SESSION_REVIEW_COLUMNS)
        .eq("organization_id", session.organizationId).eq("owner_student_id", session.studentId)
        .eq("identity_type", session.identityType).eq("status", "submitted").eq("exam_id", attempt.examId)
        .eq("attempt_id", attempt.id).eq("submitted_attempt_id", attempt.id).maybeSingle();
    // No retained session keeps the existing review. A contradictory record
    // must never authorize a merge from a potentially edited current paper.
    if (error) return null;
    if (data === null) return undefined;
    const record = data as Record<string, unknown>;
    const version = timeKey(record.exam_updated_at);
    const started = timeKey(record.started_at);
    const finished = timeKey(attempt.finishedAt);
    const rows = attempt.questionResults!;
    const ids = rows.map(row => row.questionId).sort((a, b) => a - b);
    const retake = attempt.retake;
    if (record.status !== "submitted" || record.organization_id !== session.organizationId
        || record.owner_student_id !== session.studentId || record.identity_type !== session.identityType
        || record.exam_id !== attempt.examId || record.attempt_id !== attempt.id || record.submitted_attempt_id !== attempt.id
        || record.assignment_id !== (attempt.assignmentId ?? null)
        || record.assignment_revision !== (attempt.assignmentRevision ?? null)
        || record.retake_source_attempt_id !== (retake?.sourceAttemptId ?? null) || record.retake_mode !== (retake?.mode ?? null)
        || !version || !started || version > started || started !== timeKey(attempt.startedAt)
        || finished < started || timeKey(record.submitted_at) < finished
        || record.snapshot_exam !== attempt.examId || record.snapshot_org !== session.organizationId
        || timeKey(record.snapshot_version) !== version
        || !Array.isArray(record.allowed_question_ids) || record.allowed_question_ids.length !== ids.length
        || record.allowed_question_ids.some((id, index) => id !== ids[index])
        || (retake && (retake.questionIds.length !== ids.length || retake.questionIds.some((id, index) => id !== ids[index])))) {
        return null;
    }

    const questions = record.snapshot_questions;
    if (!Array.isArray(questions) || questions.length > 500 || (!retake && questions.length !== rows.length)) return null;
    const byId = new Map<number, Exam["questions"][number]>();
    for (const question of questions) {
        if (!Number.isSafeInteger(question?.id) || question.id < 1 || byId.has(question.id)) return null;
        byId.set(question.id, question);
    }
    const submitted: SubmittedChoices = new Map();
    for (const row of rows) {
        const original = byId.get(row.questionId);
        if (!original || row.attemptId !== attempt.id || row.examId !== attempt.examId
            || row.organizationId !== session.organizationId || row.studentId !== session.studentId
            || row.studentProfileId !== session.studentId || row.identityType !== session.identityType
            || timeKey(row.finishedAt) !== finished
            || row.assignmentId !== attempt.assignmentId || row.assignmentRevision !== attempt.assignmentRevision
            || row.retakeSourceAttemptId !== retake?.sourceAttemptId || row.retakeMode !== retake?.mode
            || (original.choices !== undefined && original.choices !== 4 && original.choices !== 5)
            || (original.answerType !== "numeric" && original.choices === 4 && minimumChoices(row) === 5)
            || !exactCurrentQuestionMatchesSubmitted(original, row, questions.length, original.choices)) return null;
        const current = currentById.get(row.questionId);
        submitted.set(row.questionId, {
            choices: row.answerType ? undefined : original.choices,
            matchesCurrent: version === currentVersion && !!current
                && (row.answerType === "numeric" || current.choices === original.choices)
                && current.explanation === original.explanation,
        });
    }
    return submitted;
}

function ownedRemoteHandwritingRef(attempt: Attempt, session: StudentServerSession) {
    const candidate = attempt.handwriting?.strokesRef || attempt.drawingsRef;
    if (
        !isRemoteAssetStoredDataRef(candidate)
        || candidate.kind !== "attempt_handwriting"
        || candidate.organizationId !== session.organizationId
        || candidate.attemptId !== attempt.id
    ) return undefined;
    return candidate;
}

export async function listStudentAttemptsWithGateway(
    client: StudentAttemptReadGatewayClient,
    session: StudentServerSession,
    includeNotebook = false,
): Promise<StudentAttemptListResult> {
    const rows: unknown[] = [];
    const ceiling = INITIAL_OPERATIONS_LIMITS.studentAttempts;
    const pageSize = INITIAL_OPERATIONS_LIMITS.listPageSize;
    let cursorId = "";
    while (rows.length <= ceiling) {
        const requestSize = Math.min(pageSize, (ceiling + 1) - rows.length);
        let query = client
            .from("omr_attempts")
            .select(SUPABASE_ATTEMPT_LIST_READ_COLUMNS)
            .eq("organization_id", session.organizationId)
            .eq("student_profile_id", session.studentId)
            .eq("student_id", session.studentId)
            .eq("status", "completed");
        if (cursorId) query = query.gt("id", cursorId);
        const result = await query
            .order("id", { ascending: true })
            .limit(requestSize);
        if (result.error) return { status: "service_unavailable", error: result.error.message };
        const page = result.data || [];
        if (page.length === 0) break;
        const pageIds = page.map(row => {
            const record = row as { id?: unknown; payload?: { id?: unknown } };
            return clean(record.id) || clean(record.payload?.id);
        });
        if (
            pageIds.some(id => !id || (cursorId && id <= cursorId))
            || pageIds.some((id, index) => index > 0 && id <= pageIds[index - 1])
        ) {
            return { status: "service_unavailable", error: "Invalid canonical attempt pagination" };
        }
        rows.push(...page);
        if (rows.length > ceiling) {
            return { status: "service_unavailable", error: INITIAL_CAPACITY_EXCEEDED_ERROR };
        }
        cursorId = pageIds[pageIds.length - 1];
        if (page.length < requestSize) break;
    }

    const attempts = [];
    const originals = new Map<string, Attempt>();
    for (const row of rows) {
        const attempt = parseScopedAttempt(row, session, true);
        const safeAttempt = attempt ? studentAttemptRecordFromAttempt(attempt) : null;
        if (!safeAttempt) {
            return { status: "service_unavailable", error: "Invalid scoped student attempt" };
        }
        if (includeNotebook && attempt && !attempt.questionResultsSource) originals.set(attempt.id, attempt);
        attempts.push(safeAttempt);
    }
    attempts.sort((left, right) => {
        const byFinishedAt = Date.parse(right.finishedAt) - Date.parse(left.finishedAt);
        return byFinishedAt || left.id.localeCompare(right.id);
    });
    if (!includeNotebook) return { status: "loaded", attempts };
    // Compare before stripping answer keys. Only the IDs of verified links leave the server.
    const comparableRetakeIds: string[] = [];
    for (const attempt of originals.values()) {
        if (!attempt.retake) continue;
        const source = originals.get(attempt.retake.sourceAttemptId);
        if (source && source.id !== attempt.id && buildAttemptRetakeRecovery(fallbackReviewExam(source), attempt, source)) {
            comparableRetakeIds.push(attempt.id);
        }
    }
    return { status: "loaded", attempts, comparableRetakeIds };
}

async function readRelatedRecovery(
    client: StudentAttemptReadGatewayClient, session: StudentServerSession, exam: Exam, attempt: Attempt,
): Promise<StudentReviewRecovery | undefined> {
    const retake = attempt.retake;
    const limit = retake ? 1 : INITIAL_OPERATIONS_LIMITS.studentAttempts + 1;
    const result = await client.from("omr_attempts").select(SUPABASE_ATTEMPT_LIST_READ_COLUMNS)
        .eq("organization_id", session.organizationId).eq("student_profile_id", session.studentId)
        .eq("student_id", session.studentId).eq("status", "completed").eq("exam_id", exam.id)
        .eq(retake ? "id" : "retake_source_attempt_id", retake?.sourceAttemptId ?? attempt.id)
        .limit(limit);
    if (result.error || !result.data?.length || result.data.length > INITIAL_OPERATIONS_LIMITS.studentAttempts) return;
    const related = result.data.map(row => parseScopedAttempt(row, session, true));
    if (related.some(row => !row)) return;
    if (retake) {
        const source = related[0];
        if (!source || source.id === attempt.id) return;
        const insight = buildAttemptRetakeRecovery(exam, attempt, source);
        if (!insight) return;
        const { targetCount, recoveredCount, regressedCount, recoveryRate } = insight;
        return {
            retake: { targetCount, recoveredCount, regressedCount, recoveryRate },
            sourceScorePercent: summarizeCanonicalQuestionSubset(exam, source, retake.questionIds)?.scorePercent,
        };
    }
    const summary = buildSourceAttemptRecovery(exam, attempt, related.filter((row): row is Attempt => row !== null));
    if (summary?.retakeCount) return { source: {
        recoveredQuestionIds: summary.recoveredQuestionIds,
        unrecoveredQuestionIds: summary.unrecoveredQuestionIds,
    } };
}

export async function loadStudentAttemptWithGateway(
    client: StudentAttemptReadGatewayClient,
    attemptId: string,
    session: StudentServerSession,
    mayReadRecovery?: () => Promise<boolean>,
    purpose: "detail" | "notebook" | "save_note" = "detail",
): Promise<StudentAttemptDetailResult> {
    const normalizedAttemptId = clean(attemptId);
    if (!normalizedAttemptId) return { status: "not_found" };
    const attemptResult = await client
        .from("omr_attempts")
        .select(SUPABASE_ATTEMPT_READ_COLUMNS)
        .eq("organization_id", session.organizationId)
        .eq("student_profile_id", session.studentId)
        .eq("student_id", session.studentId)
        .eq("status", "completed")
        .eq("id", normalizedAttemptId)
        .maybeSingle();
    if (attemptResult.error) return { status: "service_unavailable", error: attemptResult.error.message };
    if (!attemptResult.data) return { status: "not_found" };

    const attempt = parseScopedAttempt(attemptResult.data, session);
    const safeAttempt = attempt ? studentAttemptRecordFromAttempt(attempt, {
        includeCanonicalEvidence: true,
    }) : null;
    if (!attempt || attempt.id !== normalizedAttemptId || !safeAttempt) {
        return { status: "service_unavailable", error: "Invalid scoped student attempt" };
    }

    const examResult = await client
        .from("omr_exams")
        .select("id, organization_id, updated_at, payload")
        .eq("organization_id", session.organizationId)
        .eq("id", attempt.examId)
        .maybeSingle();
    if (examResult.error) return { status: "service_unavailable", error: examResult.error.message };

    let reviewExam = fallbackReviewExam(attempt);
    let trustedReview: StudentTrustedOfficialReview | undefined;
    let retakeEligibleQuestionIds: number[] | undefined;
    if (examResult.data) {
        try {
            const exam = examFromSupabaseRow(examResult.data as SupabaseExamRow);
            if (clean(exam.organizationId) !== clean(session.organizationId) || clean(exam.id) !== clean(attempt.examId)) {
                return { status: "service_unavailable", error: "Invalid scoped review exam" };
            }
            const currentReviewExam = studentAttemptReviewExamFromExam(exam);
            const currentDefinition = buildCanonicalExamDefinitionManifest(exam).questionResultsDefinitionManifestHash;
            if (attempt.questionResultsDefinitionManifestHash === currentDefinition) {
                retakeEligibleQuestionIds = safeAttempt.questionResults
                    .filter(result => result.status === "wrong" || result.status === "unanswered")
                    .map(result => result.questionId)
                    .sort((left, right) => left - right);
            }
            const currentQuestionById = new Map(currentReviewExam.questions.map(question => [question.id, question]));
            const currentRawQuestionById = new Map(exam.questions.map(question => [question.id, question]));
            const rows = attempt.questionResults!;
            const submittedById = new Map(rows.map(row => [row.questionId, row]));
            const needChoices = purpose !== "save_note" && session.kind === "student" && session.identityType === "registered"
                && attempt.identityType === session.identityType && !attempt.questionResultsSource
                && hasCanonicalQuestionResultEvidenceAttestation(attempt, rows)
                && rows.some(row => !row.answerType && minimumChoices(row) === 4 && (purpose === "detail"
                    || ((row.isWrong || row.isUnanswered) && currentQuestionById.get(row.questionId)?.explanation)));
            const currentVersion = timeKey((examResult.data as SupabaseExamRow).updated_at);
            const original = needChoices ? await readSubmittedChoices(
                client, session, attempt, currentRawQuestionById, currentVersion,
            ).catch(() => null) : undefined;
            // Once a session is purged, a four-choice lower bound cannot
            // distinguish an original four from an edited five. Never attach
            // later explanations to those ambiguous rows.
            const changedSinceStart = currentVersion > timeKey(attempt.startedAt);
            const submittedQuestionById = new Map(reviewExam.questions.map(question => [question.id, question]));
            reviewExam = {
                ...currentReviewExam,
                questions: safeAttempt.questionResults.map(result => {
                    const current = currentQuestionById.get(result.questionId);
                    const currentRaw = currentRawQuestionById.get(result.questionId);
                    const submitted = submittedQuestionById.get(result.questionId)!;
                    const row = submittedById.get(result.questionId)!;
                    const proof = original?.get(row.questionId);
                    const allowExplanation = original === undefined
                        ? !(changedSinceStart && !row.answerType && minimumChoices(row) === 4)
                        : proof?.matchesCurrent;
                    return {
                        ...submitted,
                        ...(proof?.choices ? { choices: proof.choices } : {}),
                        ...(allowExplanation && current?.explanation && currentRaw
                            && exactCurrentQuestionMatchesSubmitted(currentRaw, row, exam.questions.length, proof?.choices)
                            ? { explanation: current.explanation } : {}),
                        ...(typeof result.correctAnswer === "number"
                            ? { answer: result.correctAnswer }
                            : {}),
                    };
                }),
            };
        } catch {
            return { status: "service_unavailable", error: "Invalid canonical review exam" };
        }
    }

    const reviewAnalyticsExam: Exam = {
        id: reviewExam.id,
        title: reviewExam.title,
        createdAt: reviewExam.createdAt,
        questions: reviewExam.questions.map(question => ({ ...question })),
    };
    const gradingResolution = resolveAttemptGrading(reviewAnalyticsExam, attempt);
    if (gradingResolution.source === "canonical_submission") {
        trustedReview = {
            gradingSource: "canonical_submission",
            questions: reviewExam.questions.map(question => ({ ...question })),
            questionResults: safeAttempt.questionResults.map(result => ({ ...result })),
            scoreSummary: { ...gradingResolution.scoreSummary },
            weaknessGroups: buildStudentWeaknessGroups(reviewAnalyticsExam, attempt).slice(0, 3),
            recommendations: buildLearningRecommendations(reviewAnalyticsExam, [attempt], {
                scope: "attempt",
                attempt,
                includeSlowCorrect: true,
                limit: 5,
            }),
            behavior: summarizeAttemptBehavior(attempt),
        };
    }

    const needsComparison = attempt.retake || trustedReview?.questionResults.some(row => row.status === "wrong" || row.status === "unanswered");
    const recovery = trustedReview && needsComparison && await mayReadRecovery?.().catch(() => false)
        ? await readRelatedRecovery(client, session, reviewAnalyticsExam, attempt).catch(() => undefined)
        : undefined;
    const handwritingRef = ownedRemoteHandwritingRef(attempt, session);
    return {
        status: "loaded",
        detail: {
            attempt: safeAttempt,
            exam: reviewExam,
            ...(handwritingRef ? { handwritingRef } : {}),
            ...(retakeEligibleQuestionIds?.length ? { retakeEligibleQuestionIds } : {}),
            ...(trustedReview ? { trustedReview } : {}),
            ...(recovery ? { recovery } : {}),
        },
    };
}
