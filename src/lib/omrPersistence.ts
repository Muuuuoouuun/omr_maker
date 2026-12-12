import { normalizeExamAuthoringSettings } from "@/lib/examAuthoringSettings";
import { deleteStoredData } from "@/utils/blobStore";
import { canonicalQuestionIdFor } from "@/lib/questionBank";
import {
    DEFAULT_WORKSPACE_ORGANIZATION_NAME,
    readActiveWorkspaceContext,
    workspaceBootstrapRows,
    type WorkspaceContext,
} from "@/lib/workspaceContext";
import { questionChoiceCount, type Attempt, type Exam, type QuestionResult, type QuestionResultStatus, type StoredDataRef } from "@/types/omr";
import { MAX_SUB_QUESTION_LENGTH, normalizeQuestionSubQuestions } from "@/lib/subQuestions";
import { normalizeQuestionContentAnalysis } from "@/lib/examContentAnalysis";
import {
    SUPABASE_ATTEMPT_LIST_READ_COLUMNS,
    SUPABASE_ATTEMPT_READ_COLUMNS,
    SUPABASE_EXAM_LIST_READ_COLUMNS,
    SUPABASE_EXAM_READ_COLUMNS,
} from "@/lib/supabaseReadColumns";
import {
    attemptFromSupabaseListRow,
    examFromSupabaseListRow,
} from "@/lib/supabaseListProjection";
import { withBrowserStorageLock } from "@/lib/browserStorageLock";
import { canUseCanonicalBrowserDataPlane } from "@/lib/productionBrowserBoundary";
import { readTeacherSession } from "@/lib/teacherSession";
import {
    INITIAL_CAPACITY_EXCEEDED_ERROR,
    INITIAL_OPERATIONS_LIMITS,
} from "@/lib/initialOperationsPolicy";
type Env = Record<string, string | undefined>;

export type CanonicalQuestionResultEvidenceAttester = (
    scope: Attempt & Required<Pick<Attempt,
        | "questionResultsQuestionCount"
        | "questionResultsDefinitionManifestHash"
        | "questionResultsFullEvidenceHash"
    >>,
    questionResults: readonly QuestionResult[],
) => unknown;

export interface SupabaseConfig {
    url: string;
    publishableKey: string;
}

export interface StudentAttemptScope {
    organizationId?: string;
    studentId: string;
    name?: string;
    groupId?: string;
    groupName?: string;
    guestId?: string;
    isGuest?: boolean;
    identityType?: string;
    loginId?: string;
}

export interface SupabaseExamRow {
    id: string;
    organization_id?: string | null;
    class_id?: string | null;
    title: string;
    payload: Exam;
    created_by_user_id?: string | null;
    created_at: string;
    updated_at: string;
    archived: boolean;
}

export interface SupabaseExamQuestionRow {
    id: string;
    organization_id?: string | null;
    class_id?: string | null;
    exam_id: string;
    question_id: number;
    question_number: number;
    canonical_question_id: string;
    label: string | null;
    subject: string | null;
    unit: string | null;
    concept: string | null;
    skill: string | null;
    source: string | null;
    difficulty: string | null;
    cognitive_level: string | null;
    mistake_types: string[];
    prerequisites: string[];
    expected_time_sec: number | null;
    choices: 4 | 5;
    correct_answer: number | null;
    score: number;
    pdf_page: number | null;
    pdf_location: Exam["questions"][number]["pdfLocation"] | null;
    pdf_region: Exam["questions"][number]["pdfRegion"] | null;
    has_pdf_region: boolean;
    asset_status: "metadata_only" | "pdf_region_ready" | "image_asset_ready";
    image_asset_ref: StoredDataRef | null;
    payload: Exam["questions"][number];
    updated_at: string;
}

export interface SupabaseAttemptRow {
    id: string;
    organization_id?: string | null;
    class_id?: string | null;
    assignment_id?: string | null;
    assignment_revision?: number | null;
    question_results_question_count?: number | null;
    question_results_definition_manifest_hash?: string | null;
    question_results_full_evidence_hash?: string | null;
    student_profile_id?: string | null;
    exam_id: string;
    student_name: string;
    student_id: string | null;
    group_id: string | null;
    group_name: string | null;
    region_id: string | null;
    region_name: string | null;
    identity_type: "guest" | "temporary" | "registered" | null;
    status: Attempt["status"];
    score: number;
    total_score: number;
    score_percent: number;
    retake_source_attempt_id: string | null;
    retake_mode: "wrong" | "similar" | "custom" | null;
    retake_question_ids: number[];
    merged_from_guest_id: string | null;
    merged_at: string | null;
    payload: Attempt;
    started_at: string;
    finished_at: string;
}

export interface SupabaseQuestionResultRow {
    id: string;
    organization_id?: string | null;
    class_id?: string | null;
    assignment_id?: string | null;
    assignment_revision?: number | null;
    student_profile_id?: string | null;
    attempt_id: string;
    exam_id: string;
    student_name: string;
    student_id: string | null;
    group_id: string | null;
    group_name: string | null;
    region_id: string | null;
    region_name: string | null;
    identity_type: "guest" | "temporary" | "registered" | null;
    question_id: number;
    question_number: number;
    canonical_question_id: string | null;
    label: string | null;
    subject: string | null;
    unit: string | null;
    concept: string | null;
    skill: string | null;
    source: string | null;
    difficulty: string | null;
    cognitive_level: string | null;
    mistake_types: string[];
    prerequisites: string[];
    expected_time_sec: number | null;
    selected_answer: number | null;
    correct_answer: number | null;
    status: QuestionResultStatus;
    is_correct: boolean;
    is_wrong: boolean;
    is_unanswered: boolean;
    score: number;
    earned_score: number;
    pdf_page: number | null;
    pdf_location: QuestionResult["pdfLocation"] | null;
    pdf_region: QuestionResult["pdfRegion"] | null;
    time_sec: number | null;
    visit_count: number | null;
    revisit_count: number | null;
    answer_change_count: number | null;
    handwriting_stroke_count: number | null;
    handwriting_page: number | null;
    retake_source_attempt_id: string | null;
    retake_mode: "wrong" | "similar" | "custom" | null;
    answered_at: string | null;
    finished_at: string;
    payload: QuestionResult;
    created_at: string;
    updated_at: string;
}

export interface PersistenceResult {
    localSaved: boolean;
    remoteSaved: boolean;
    remoteError?: string;
}

interface LoadResult<T> {
    items: T[];
    remoteLoaded: boolean;
    remoteError?: string;
    remoteSynced?: boolean;
    pendingSyncCount?: number;
}

interface SupabaseQueryResult<T> {
    data: T | null;
    error: { message?: string } | null;
}

type SupabaseSelectQuery = {
    eq(column: string, value: string): SupabaseSelectQuery;
    maybeSingle(): Promise<SupabaseQueryResult<unknown>>;
    order(column: string, options?: { ascending?: boolean }): SupabaseSelectQuery;
    limit(value: number): Promise<SupabaseQueryResult<unknown[]>>;
};

type SupabaseDeleteQuery = PromiseLike<SupabaseQueryResult<unknown>> & {
    eq(column: string, value: string): SupabaseDeleteQuery;
};

type SupabaseClientLike = {
    from(table: string): {
        select(columns?: string): SupabaseSelectQuery;
        upsert(row: unknown): Promise<SupabaseQueryResult<unknown>>;
        delete(): SupabaseDeleteQuery;
    };
};

// Exported so cross-tab listeners (dashboard revalidation) can recognize which
// localStorage keys carry exam/attempt data without duplicating the literals.
export const EXAM_STORAGE_KEY_PREFIX = "omr_exam_";
export const ATTEMPTS_STORAGE_KEY = "omr_attempts";
export const DELETED_EXAMS_STORAGE_KEY = "omr_deleted_exam_ids";
export const SOLVE_DRAFT_STORAGE_KEY_PREFIX = "omr_draft_";

const EXAM_PREFIX = EXAM_STORAGE_KEY_PREFIX;
const ATTEMPTS_KEY = ATTEMPTS_STORAGE_KEY;
const DELETED_EXAMS_KEY = DELETED_EXAMS_STORAGE_KEY;
const SOLVE_DRAFT_PREFIX = SOLVE_DRAFT_STORAGE_KEY_PREFIX;
const REMOTE_SYNC_CONCURRENCY = 4;

let supabaseClientPromise: Promise<SupabaseClientLike | null> | null = null;

function clean(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

function scopedValue(value: unknown): string | null {
    return clean(value) || null;
}

function contextOrganizationId(context?: WorkspaceContext | null): string | null {
    return scopedValue(context?.organizationId);
}

function contextActorUserId(context?: WorkspaceContext | null): string | null {
    return scopedValue(context?.actorUserId);
}

function storedScopeContext(scope: {
    organizationId?: string;
    createdByUserId?: string;
} | null | undefined): WorkspaceContext | null {
    const organizationId = scopedValue(scope?.organizationId);
    if (!organizationId) return null;
    return {
        organizationId,
        organizationName: DEFAULT_WORKSPACE_ORGANIZATION_NAME,
        actorUserId: scopedValue(scope?.createdByUserId) || undefined,
    };
}

function activePersistenceContext(): WorkspaceContext {
    return readActiveWorkspaceContext();
}

function activeTeacherOrganizationId(): string | null {
    if (!readTeacherSession()) return null;
    return contextOrganizationId(activePersistenceContext());
}

function matchesActiveTeacherOrganization(
    item: { organizationId?: string } | null | undefined,
    activeOrganizationId: string | null,
): boolean {
    if (!activeOrganizationId) return true;
    return scopedValue(item?.organizationId) === activeOrganizationId;
}

function examWithPersistenceContext(exam: Exam, context = activePersistenceContext()): Exam {
    const organizationId = scopedValue(exam.organizationId) || contextOrganizationId(context);
    const createdByUserId = scopedValue(exam.createdByUserId) || contextActorUserId(context);
    return {
        ...exam,
        ...(organizationId ? { organizationId } : {}),
        ...(createdByUserId ? { createdByUserId } : {}),
    };
}

function contextForAttempt(attempt: Attempt): WorkspaceContext {
    const attemptContext = storedScopeContext(attempt);
    if (attemptContext) return attemptContext;

    const examContext = storedScopeContext(readLocalExam(attempt.examId));
    if (examContext) return examContext;

    return activePersistenceContext();
}

function isGuestIdentitySnapshot(
    identityType: unknown,
    studentId: unknown,
    guestId?: unknown,
): boolean {
    const explicitIdentityType = identityTypeValue(identityType);
    if (explicitIdentityType) return explicitIdentityType === "guest";
    return !!scopedValue(guestId) || (scopedValue(studentId) || "").startsWith("guest:");
}

function withoutGuestProfileLinks(attempt: Attempt, forceGuest = false): Attempt {
    if (!forceGuest && !isGuestIdentitySnapshot(attempt.identityType, attempt.studentId, attempt.guestId)) {
        return attempt;
    }

    const { studentProfileId: _ignoredGuestProfile, ...guestAttempt } = attempt;
    void _ignoredGuestProfile;
    const questionResults = guestAttempt.questionResults?.map(result => {
        const { studentProfileId: _ignoredQuestionProfile, ...guestResult } = result;
        void _ignoredQuestionProfile;
        return { ...guestResult, identityType: "guest" as const };
    });
    return {
        ...guestAttempt,
        identityType: "guest",
        ...(questionResults ? { questionResults } : {}),
    };
}

function attemptWithPersistenceContext(attempt: Attempt, context = contextForAttempt(attempt)): Attempt {
    const normalizedAttempt = withoutGuestProfileLinks(attempt);
    const organizationId = scopedValue(normalizedAttempt.organizationId) || contextOrganizationId(context);
    const classId = scopedValue(normalizedAttempt.classId) || scopedValue(normalizedAttempt.groupId);
    const assignmentId = scopedValue(normalizedAttempt.assignmentId);
    const studentProfileId = isGuestIdentitySnapshot(
        normalizedAttempt.identityType,
        normalizedAttempt.studentId,
        normalizedAttempt.guestId,
    )
        ? null
        : scopedValue(normalizedAttempt.studentProfileId) || scopedValue(normalizedAttempt.studentId);
    return {
        ...normalizedAttempt,
        ...(organizationId ? { organizationId } : {}),
        ...(classId ? { classId } : {}),
        ...(assignmentId ? { assignmentId } : {}),
        ...(studentProfileId ? { studentProfileId } : {}),
    };
}

function normalizeScopeText(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

export function attemptMatchesStudentScope(attempt: Attempt, scope: StudentAttemptScope): boolean {
    if (scope.isGuest || scope.identityType === "guest") {
        return !!scope.guestId && attempt.guestId === scope.guestId;
    }

    const scopeStudentId = normalizeScopeText(scope.studentId);
    if (attempt.studentProfileId && attempt.studentProfileId === scopeStudentId) return true;
    if (attempt.studentId && attempt.studentId === scopeStudentId) return true;
    if (scope.loginId && attempt.studentId === scope.loginId) return true;

    if (!attempt.studentId && attempt.studentName === scope.name) {
        const scopeHasGroup = !!(scope.groupId || scope.groupName);
        const attemptHasGroup = !!(attempt.groupId || attempt.groupName);
        if (!scopeHasGroup && !attemptHasGroup) return true;
        if (!scopeHasGroup || !attemptHasGroup) return false;
        return attempt.groupId === scope.groupId || attempt.groupName === scope.groupName;
    }

    return false;
}

export function getSupabaseConfigFromEnv(env: Env): SupabaseConfig | null {
    const url = env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    const publishableKey = (
        env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
        env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    )?.trim();

    if (!url || !publishableKey) return null;
    if (!canUseCanonicalBrowserDataPlane({
        nodeEnv: clean(env.NODE_ENV).toLowerCase() || undefined,
        hasPublicSupabase: true,
    })) return null;
    return { url, publishableKey };
}

export function getSupabaseConfig(): SupabaseConfig | null {
    return getSupabaseConfigFromEnv(process.env);
}

export function isSupabaseConfigured(): boolean {
    return !!getSupabaseConfig();
}

export function examToSupabaseRow(exam: Exam, context?: WorkspaceContext | null): SupabaseExamRow {
    const createdAt = exam.createdAt || new Date().toISOString();
    return {
        id: exam.id,
        organization_id: scopedValue(exam.organizationId) || contextOrganizationId(context),
        class_id: scopedValue(exam.classId),
        title: exam.title,
        payload: exam,
        created_by_user_id: scopedValue(exam.createdByUserId) || contextActorUserId(context),
        created_at: createdAt,
        updated_at: exam.updatedAt || createdAt,
        archived: !!exam.archived,
    };
}

export function examFromSupabaseRow(row: SupabaseExamRow | { payload: Exam }): Exam {
    const exam = sanitizeExamPayload(row.payload);
    if (!exam) throw new Error("Invalid exam payload");
    // The durable attempt gateway compares the exact PostgreSQL timestamp.
    // payload.updatedAt is serialized to milliseconds by the save RPC, while
    // updated_at retains microseconds. Do not round it through Date/toISOString.
    if ("updated_at" in row && (typeof row.updated_at !== "string" || !Number.isFinite(Date.parse(row.updated_at)))) {
        throw new Error("Invalid canonical exam timestamp");
    }
    if ("organization_id" in row || "class_id" in row || "created_by_user_id" in row || "updated_at" in row) {
        return {
            ...exam,
            updatedAt: "updated_at" in row ? row.updated_at : exam.updatedAt,
            organizationId: scopedValue(row.organization_id) || exam.organizationId,
            classId: scopedValue(row.class_id) || exam.classId,
            createdByUserId: scopedValue(row.created_by_user_id) || exam.createdByUserId,
        };
    }
    return exam;
}

export function examQuestionToSupabaseRow(
    exam: Exam,
    question: Exam["questions"][number],
    updatedAt = new Date().toISOString(),
    context?: WorkspaceContext | null,
): SupabaseExamQuestionRow {
    const questionId = numberValue(question.id);
    if (questionId === undefined) {
        throw new Error("Invalid exam question payload");
    }

    const questionNumber = numberValue(question.number) || questionId;
    const tags = question.tags || {};
    const canonicalQuestionId = canonicalQuestionIdFor(exam.id, questionId);
    const pdfPage = question.pdfRegion?.page || question.pdfLocation?.page || null;
    const imageAssetRef = question.imageAssetRef || null;
    const assetStatus = imageAssetRef
        ? "image_asset_ready"
        : question.pdfRegion
            ? "pdf_region_ready"
            : "metadata_only";

    return {
        id: canonicalQuestionId,
        organization_id: scopedValue(exam.organizationId) || contextOrganizationId(context),
        class_id: scopedValue(exam.classId),
        exam_id: exam.id,
        question_id: questionId,
        question_number: questionNumber,
        canonical_question_id: canonicalQuestionId,
        label: nullableString(question.label),
        subject: nullableString(tags.subject),
        unit: nullableString(tags.unit),
        concept: nullableString(tags.concept),
        skill: nullableString(tags.skill),
        source: nullableString(tags.source),
        difficulty: nullableString(tags.difficulty),
        cognitive_level: nullableString(tags.cognitiveLevel),
        mistake_types: stringArray(tags.mistakeTypes),
        prerequisites: stringArray(tags.prerequisites),
        expected_time_sec: nullableNumber(tags.expectedTimeSec),
        choices: questionChoiceCount(question),
        correct_answer: nullableNumber(question.answer),
        score: numberValue(question.score) || 0,
        pdf_page: pdfPage,
        pdf_location: question.pdfLocation || null,
        pdf_region: question.pdfRegion || null,
        has_pdf_region: !!question.pdfRegion,
        asset_status: assetStatus,
        image_asset_ref: imageAssetRef,
        payload: question,
        updated_at: updatedAt,
    };
}

export function examQuestionRowsForExam(
    exam: Exam,
    updatedAt = new Date().toISOString(),
    context?: WorkspaceContext | null,
): SupabaseExamQuestionRow[] {
    return exam.questions.flatMap(question => {
        try {
            return [examQuestionToSupabaseRow(exam, question, updatedAt, context)];
        } catch {
            return [];
        }
    });
}

export function stripHeavyAttemptPayload(attempt: Attempt): Attempt {
    let stripped: Attempt = attempt.drawings ? { ...attempt, drawings: undefined } : attempt;
    // If handwriting was not successfully archived, clear the IndexedDB strokesRef
    // so localStorage never holds a pointer to data that may not exist.
    if (stripped.handwriting && stripped.handwriting.status !== 'saved' && stripped.handwriting.strokesRef) {
        stripped = { ...stripped, handwriting: { ...stripped.handwriting, strokesRef: undefined } };
    }
    return stripped;
}

function attemptPayloadForServer(attempt: Attempt): Attempt {
    const payload = withoutGuestProfileLinks({ ...stripHeavyAttemptPayload(attempt) });
    delete payload.localSubmissionProvenance;
    return payload;
}

export function attemptToSupabaseRow(attempt: Attempt, context?: WorkspaceContext | null): SupabaseAttemptRow {
    const score = numberValue(attempt.score) || 0;
    const totalScore = numberValue(attempt.totalScore) || 0;
    const scorePercent = totalScore > 0 ? Math.round((score / totalScore) * 100) : 0;
    const classId = scopedValue(attempt.classId) || scopedValue(attempt.groupId);
    const guestIdentity = isGuestIdentitySnapshot(attempt.identityType, attempt.studentId, attempt.guestId);
    const identityType = guestIdentity ? "guest" : identityTypeValue(attempt.identityType);
    const studentProfileId = guestIdentity
        ? null
        : scopedValue(attempt.studentProfileId) || scopedValue(attempt.studentId);

    return {
        id: attempt.id,
        organization_id: scopedValue(attempt.organizationId) || contextOrganizationId(context),
        class_id: classId,
        assignment_id: scopedValue(attempt.assignmentId),
        assignment_revision: Number.isSafeInteger(attempt.assignmentRevision) && Number(attempt.assignmentRevision) > 0
            ? Number(attempt.assignmentRevision)
            : null,
        question_results_question_count: Number.isSafeInteger(attempt.questionResultsQuestionCount)
            && Number(attempt.questionResultsQuestionCount) > 0
            ? Number(attempt.questionResultsQuestionCount)
            : null,
        question_results_definition_manifest_hash: typeof attempt.questionResultsDefinitionManifestHash === "string"
            ? attempt.questionResultsDefinitionManifestHash
            : null,
        question_results_full_evidence_hash: typeof attempt.questionResultsFullEvidenceHash === "string"
            ? attempt.questionResultsFullEvidenceHash
            : null,
        student_profile_id: studentProfileId,
        exam_id: attempt.examId,
        student_name: attempt.studentName,
        student_id: attempt.studentId || null,
        group_id: attempt.groupId || null,
        group_name: attempt.groupName || null,
        region_id: attempt.regionId || null,
        region_name: attempt.regionName || null,
        identity_type: identityType,
        status: attempt.status,
        score,
        total_score: totalScore,
        score_percent: scorePercent,
        retake_source_attempt_id: attempt.retake?.sourceAttemptId || null,
        retake_mode: retakeModeValue(attempt.retake?.mode),
        retake_question_ids: numberArray(attempt.retake?.questionIds),
        merged_from_guest_id: attempt.mergedFromGuestId || null,
        merged_at: attempt.mergedAt || null,
        payload: attemptPayloadForServer(attempt),
        started_at: attempt.startedAt,
        finished_at: attempt.finishedAt,
    };
}

export function attemptFromSupabaseRow(
    row: SupabaseAttemptRow | { payload: Attempt },
    attestEvidence?: CanonicalQuestionResultEvidenceAttester,
): Attempt {
    const attempt = sanitizeAttemptPayload(row.payload);
    if (!attempt) throw new Error("Invalid attempt payload");
    if ("organization_id" in row || "class_id" in row || "assignment_id" in row || "student_profile_id" in row) {
        const organizationId = scopedValue(row.organization_id);
        const classId = scopedValue(row.class_id);
        const assignmentId = scopedValue(row.assignment_id);
        const assignmentRevision = Number.isSafeInteger(row.assignment_revision) && Number(row.assignment_revision) > 0
            ? Number(row.assignment_revision)
            : null;
        const questionResultsQuestionCount = Number.isSafeInteger(row.question_results_question_count)
            && Number(row.question_results_question_count) > 0
            ? Number(row.question_results_question_count)
            : null;
        const definitionHash = typeof row.question_results_definition_manifest_hash === "string"
            && /^sha256:[a-f0-9]{64}$/.test(row.question_results_definition_manifest_hash)
            ? row.question_results_definition_manifest_hash
            : null;
        const evidenceHash = typeof row.question_results_full_evidence_hash === "string"
            && /^sha256:[a-f0-9]{64}$/.test(row.question_results_full_evidence_hash)
            ? row.question_results_full_evidence_hash
            : null;
        const scalarEvidencePresent = questionResultsQuestionCount !== null
            || definitionHash !== null
            || evidenceHash !== null;
        const scalarEvidenceComplete = questionResultsQuestionCount !== null
            && definitionHash !== null
            && evidenceHash !== null;
        if (scalarEvidencePresent !== scalarEvidenceComplete) {
            throw new Error("Attempt grading evidence columns are incomplete");
        }
        const payloadEvidencePresent = attempt.questionResultsQuestionCount !== undefined
            || attempt.questionResultsDefinitionManifestHash !== undefined
            || attempt.questionResultsFullEvidenceHash !== undefined;
        if (payloadEvidencePresent && (
            questionResultsQuestionCount !== attempt.questionResultsQuestionCount
            || definitionHash !== attempt.questionResultsDefinitionManifestHash
            || evidenceHash !== attempt.questionResultsFullEvidenceHash
        )) throw new Error("Attempt grading evidence columns do not match payload");
        const rowIdentityType = identityTypeValue(row.identity_type);
        const guestIdentity = rowIdentityType === "guest" || (
            !rowIdentityType
            && isGuestIdentitySnapshot(attempt.identityType, row.student_id || attempt.studentId, attempt.guestId)
        );
        const identityType = guestIdentity
            ? "guest"
            : rowIdentityType || identityTypeValue(attempt.identityType);
        // Guests deliberately have no roster profile row. Other identities keep
        // the legacy student-id fallback so class-issued students retain joins.
        const studentProfileId = identityType === "guest"
            ? ""
            : scopedValue(row.student_profile_id)
                || scopedValue(attempt.studentProfileId)
                || scopedValue(attempt.studentId);
        const normalizedAttempt = guestIdentity
            ? withoutGuestProfileLinks(attempt, true)
            : attempt;
        const canonicalAttempt = identityType && identityType !== "guest"
            ? {
                ...normalizedAttempt,
                identityType,
                ...(normalizedAttempt.questionResults
                    ? {
                        questionResults: normalizedAttempt.questionResults.map(result => {
                            const { studentProfileId: _staleQuestionProfile, ...canonicalResult } = result;
                            void _staleQuestionProfile;
                            return {
                                ...canonicalResult,
                                identityType,
                                ...(studentProfileId ? { studentProfileId } : {}),
                            };
                        }),
                    }
                    : {}),
            }
            : normalizedAttempt;
        const hydratedAttempt: Attempt = {
            ...canonicalAttempt,
            ...(identityType ? { identityType } : {}),
            ...(organizationId ? { organizationId } : {}),
            ...(classId && classId !== attempt.groupId ? { classId } : {}),
            ...(assignmentId ? { assignmentId } : {}),
            ...(assignmentId && assignmentRevision ? { assignmentRevision } : {}),
            ...(scalarEvidenceComplete ? {
                questionResultsQuestionCount,
                questionResultsDefinitionManifestHash: definitionHash,
                questionResultsFullEvidenceHash: evidenceHash,
            } : {}),
            ...(studentProfileId ? { studentProfileId } : {}),
        };
        if (scalarEvidenceComplete) {
            if (!hydratedAttempt.questionResults) {
                throw new Error("Attempt grading evidence rows are missing");
            }
            if (!attestEvidence) {
                throw new Error("Attempt grading evidence verifier is required");
            }
            attestEvidence(
                hydratedAttempt as Attempt & {
                    questionResultsQuestionCount: number;
                    questionResultsDefinitionManifestHash: string;
                    questionResultsFullEvidenceHash: string;
                },
                hydratedAttempt.questionResults,
            );
        }
        return hydratedAttempt;
    }
    return attempt;
}

function isQuestionResultStatus(value: unknown): value is QuestionResultStatus {
    return value === "correct" || value === "wrong" || value === "unanswered" || value === "ungraded";
}

function nullableString(value: unknown): string | null {
    return stringValue(value) || null;
}

function nullableNumber(value: unknown): number | null {
    return numberValue(value) ?? null;
}

function stringArray(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function numberArray(value: unknown): number[] {
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is number => typeof item === "number" && Number.isFinite(item));
}

function identityTypeValue(value: unknown): "guest" | "temporary" | "registered" | null {
    return value === "guest" || value === "temporary" || value === "registered" ? value : null;
}

function retakeModeValue(value: unknown): "wrong" | "similar" | "custom" | null {
    return value === "wrong" || value === "similar" || value === "custom" ? value : null;
}

export function questionResultToSupabaseRow(
    result: QuestionResult,
    attempt?: Attempt,
    updatedAt = new Date().toISOString(),
    context?: WorkspaceContext | null,
): SupabaseQuestionResultRow {
    const attemptId = stringValue(result.attemptId) || attempt?.id;
    const examId = stringValue(result.examId) || attempt?.examId;
    const questionId = numberValue(result.questionId);
    if (!attemptId || !examId || questionId === undefined) {
        throw new Error("Invalid question result payload");
    }

    const questionNumber = numberValue(result.questionNumber) || questionId;
    const status = isQuestionResultStatus(result.status) ? result.status : "ungraded";
    const studentName = stringValue(result.studentName) || attempt?.studentName || "Student";
    const finishedAt = stringValue(result.finishedAt) || attempt?.finishedAt || new Date(0).toISOString();
    const studentId = nullableString(result.studentId) || nullableString(attempt?.studentId);
    const groupId = nullableString(result.groupId) || nullableString(attempt?.groupId);
    const groupName = nullableString(result.groupName) || nullableString(attempt?.groupName);
    const classId = scopedValue(result.classId) || scopedValue(attempt?.classId) || groupId;
    const assignmentId = scopedValue(result.assignmentId) || scopedValue(attempt?.assignmentId);
    const assignmentRevision = Number.isSafeInteger(result.assignmentRevision) && Number(result.assignmentRevision) > 0
        ? Number(result.assignmentRevision)
        : Number.isSafeInteger(attempt?.assignmentRevision) && Number(attempt?.assignmentRevision) > 0
            ? Number(attempt?.assignmentRevision)
            : null;
    const explicitIdentityType = identityTypeValue(result.identityType) || identityTypeValue(attempt?.identityType);
    const guestIdentity = isGuestIdentitySnapshot(
        explicitIdentityType,
        studentId,
        attempt?.guestId,
    );
    const identityType = guestIdentity ? "guest" : explicitIdentityType;
    const studentProfileId = guestIdentity
        ? null
        : scopedValue(result.studentProfileId) || scopedValue(attempt?.studentProfileId) || studentId;
    const organizationId = scopedValue(result.organizationId)
        || scopedValue(attempt?.organizationId)
        || contextOrganizationId(context);
    const regionId = nullableString(result.regionId) || nullableString(attempt?.regionId);
    const regionName = nullableString(result.regionName) || nullableString(attempt?.regionName);
    const canonicalQuestionId = nullableString(result.canonicalQuestionId) || canonicalQuestionIdFor(examId, questionId);
    const retakeSourceAttemptId = nullableString(result.retakeSourceAttemptId)
        || nullableString(attempt?.retake?.sourceAttemptId);
    const retakeMode = retakeModeValue(result.retakeMode) || retakeModeValue(attempt?.retake?.mode);
    const payload: QuestionResult = {
        ...result,
        attemptId,
        examId,
        organizationId: organizationId || undefined,
        classId: classId || undefined,
        assignmentId: assignmentId || undefined,
        assignmentRevision: assignmentId && assignmentRevision ? assignmentRevision : undefined,
        studentProfileId: studentProfileId || undefined,
        studentName,
        studentId: studentId || undefined,
        groupId: groupId || undefined,
        groupName: groupName || undefined,
        regionId: regionId || undefined,
        regionName: regionName || undefined,
        identityType: identityType || undefined,
        questionId,
        questionNumber,
        canonicalQuestionId,
        status,
        isCorrect: status === "correct",
        isWrong: status === "wrong",
        isUnanswered: status === "unanswered",
        retakeSourceAttemptId: retakeSourceAttemptId || undefined,
        retakeMode: retakeMode || undefined,
        finishedAt,
    };
    if (guestIdentity) delete payload.studentProfileId;

    return {
        id: `${attemptId}:${questionId}`,
        organization_id: organizationId,
        class_id: classId,
        assignment_id: assignmentId,
        assignment_revision: assignmentId ? assignmentRevision : null,
        student_profile_id: studentProfileId,
        attempt_id: attemptId,
        exam_id: examId,
        student_name: studentName,
        student_id: studentId,
        group_id: groupId,
        group_name: groupName,
        region_id: regionId,
        region_name: regionName,
        identity_type: identityType,
        question_id: questionId,
        question_number: questionNumber,
        canonical_question_id: canonicalQuestionId,
        label: nullableString(result.label),
        subject: nullableString(result.subject),
        unit: nullableString(result.unit),
        concept: nullableString(result.concept),
        skill: nullableString(result.skill),
        source: nullableString(result.source),
        difficulty: nullableString(result.difficulty),
        cognitive_level: nullableString(result.cognitiveLevel),
        mistake_types: stringArray(result.mistakeTypes),
        prerequisites: stringArray(result.prerequisites),
        expected_time_sec: nullableNumber(result.expectedTimeSec),
        selected_answer: nullableNumber(result.selectedAnswer),
        correct_answer: nullableNumber(result.correctAnswer),
        status,
        is_correct: status === "correct",
        is_wrong: status === "wrong",
        is_unanswered: status === "unanswered",
        score: numberValue(result.score) || 0,
        earned_score: numberValue(result.earnedScore) || 0,
        pdf_page: nullableNumber(result.pdfPage),
        pdf_location: result.pdfLocation || null,
        pdf_region: result.pdfRegion || null,
        time_sec: nullableNumber(result.timeSec),
        visit_count: nullableNumber(result.visitCount),
        revisit_count: nullableNumber(result.revisitCount),
        answer_change_count: nullableNumber(result.answerChangeCount),
        handwriting_stroke_count: nullableNumber(result.handwritingStrokeCount),
        handwriting_page: nullableNumber(result.handwritingPage),
        retake_source_attempt_id: retakeSourceAttemptId,
        retake_mode: retakeMode,
        answered_at: nullableString(result.answeredAt),
        finished_at: finishedAt,
        payload,
        created_at: finishedAt,
        updated_at: updatedAt,
    };
}

export function questionResultRowsForAttempt(
    attempt: Attempt,
    updatedAt = new Date().toISOString(),
    context?: WorkspaceContext | null,
): SupabaseQuestionResultRow[] {
    return (attempt.questionResults || []).flatMap(result => {
        try {
            return [questionResultToSupabaseRow(result, attempt, updatedAt, context)];
        } catch {
            return [];
        }
    });
}

export function attemptsWithQuestionResults(attempts: Attempt[]): Attempt[] {
    return attempts.filter(attempt => questionResultRowsForAttempt(attempt).length > 0);
}

function getActivityTime(item: Exam | Attempt): number {
    if ("finishedAt" in item) {
        return Date.parse(item.finishedAt || item.startedAt || "") || 0;
    }
    return Date.parse(item.updatedAt || item.createdAt || "") || 0;
}

export function sortByNewestActivity<T extends Exam | Attempt>(items: T[]): T[] {
    return [...items].sort((a, b) => getActivityTime(b) - getActivityTime(a));
}

function isAttemptItem(item: Exam | Attempt): item is Attempt {
    return "examId" in item && "answers" in item;
}

function arrayLength(value: unknown): number {
    return Array.isArray(value) ? value.length : 0;
}

function recordLength(value: unknown): number {
    return isRecord(value) ? Object.keys(value).length : 0;
}

function preserveAttemptAnalytics(candidate: Attempt, current: Attempt): Attempt {
    return {
        ...candidate,
        questionResults: arrayLength(candidate.questionResults) > 0 ? candidate.questionResults : current.questionResults,
        questionTimings: arrayLength(candidate.questionTimings) > 0 ? candidate.questionTimings : current.questionTimings,
        questionDrawings: arrayLength(candidate.questionDrawings) > 0 ? candidate.questionDrawings : current.questionDrawings,
        handwriting: candidate.handwriting || current.handwriting,
        handwritingArchived: candidate.handwritingArchived ?? current.handwritingArchived,
        handwritingPlan: candidate.handwritingPlan || current.handwritingPlan,
        drawingPageCount: candidate.drawingPageCount ?? current.drawingPageCount,
        drawingStrokeCount: candidate.drawingStrokeCount ?? current.drawingStrokeCount,
        drawingsRef: candidate.drawingsRef || current.drawingsRef,
        subQuestionAnswers: recordLength(candidate.subQuestionAnswers) > 0
            ? candidate.subQuestionAnswers
            : current.subQuestionAnswers,
        missingRequiredSubQuestions: arrayLength(candidate.missingRequiredSubQuestions) > 0
            ? candidate.missingRequiredSubQuestions
            : current.missingRequiredSubQuestions,
    };
}

function mergeItemPayload<T extends { id: string } & (Exam | Attempt)>(candidate: T, current?: T): T {
    if (!current || !isAttemptItem(candidate) || !isAttemptItem(current)) return candidate;
    return preserveAttemptAnalytics(candidate, current) as T;
}

function shouldReplaceMergedItem<T extends { id: string } & (Exam | Attempt)>(candidate: T, current: T): boolean {
    const candidateTime = getActivityTime(candidate);
    const currentTime = getActivityTime(current);
    if (candidateTime !== currentTime) return candidateTime > currentTime;

    if (isAttemptItem(candidate) && isAttemptItem(current)) {
        const candidateResultCount = arrayLength(candidate.questionResults);
        const currentResultCount = arrayLength(current.questionResults);
        if (candidateResultCount !== currentResultCount) return candidateResultCount > currentResultCount;
    }

    return true;
}

function mergeById<T extends { id: string } & (Exam | Attempt)>(localItems: T[], remoteItems: T[]): T[] {
    const merged = new Map<string, T>();

    for (const item of [...localItems, ...remoteItems]) {
        const current = merged.get(item.id);
        if (!current) {
            merged.set(item.id, item);
        } else if (shouldReplaceMergedItem(item, current)) {
            merged.set(item.id, mergeItemPayload(item, current));
        } else {
            merged.set(item.id, mergeItemPayload(current, item));
        }
    }

    return sortByNewestActivity([...merged.values()]);
}

export function mergeAttemptsForPersistence(localItems: Attempt[], remoteItems: Attempt[]): Attempt[] {
    return mergeById(localItems, remoteItems);
}

function hasBrowserStorage(): boolean {
    return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

function readJson<T>(value: string | null, fallback: T): T {
    if (!value) return fallback;
    try {
        return JSON.parse(value) as T;
    } catch {
        return fallback;
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
    return typeof value === "string" && value.trim() ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
    return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readJsonArray(value: string | null): unknown[] {
    const parsed = readJson<unknown>(value, []);
    return Array.isArray(parsed) ? parsed : [];
}

function sanitizeQuestions(value: unknown): Exam["questions"] {
    if (!Array.isArray(value)) return [];

    return value
        .filter(isRecord)
        .map((question, index) => {
            const id = numberValue(question.id);
            if (id === undefined) return null;
            const number = numberValue(question.number) || index + 1;
            const subQuestions = normalizeQuestionSubQuestions(question.subQuestions, id);
            const contentAnalysis = normalizeQuestionContentAnalysis(question.contentAnalysis);
            const safeQuestion = { ...question };
            delete safeQuestion.contentAnalysis;
            return {
                ...safeQuestion,
                id,
                number,
                answer: numberValue(question.answer),
                ...(question.answerType === "numeric" ? { answerType: "numeric" as const } : {}),
                choices: question.choices === 4 || question.choices === 5 ? question.choices : undefined,
                score: numberValue(question.score),
                ...(subQuestions.length > 0 ? { subQuestions } : {}),
                ...(contentAnalysis ? { contentAnalysis } : {}),
            } as Exam["questions"][number];
        })
        .filter((question): question is Exam["questions"][number] => !!question);
}

export function sanitizeExamPayload(value: unknown): Exam | null {
    if (!isRecord(value)) return null;
    const id = stringValue(value.id);
    if (!id) return null;

    const questions = sanitizeQuestions(value.questions);
    return {
        ...(value as Partial<Exam>),
        authoringSettings: normalizeExamAuthoringSettings(value.authoringSettings),
        id,
        title: stringValue(value.title) || "제목 없는 시험",
        createdAt: stringValue(value.createdAt) || new Date(0).toISOString(),
        updatedAt: stringValue(value.updatedAt),
        questions,
    };
}

function sanitizeAnswers(value: unknown): Record<number, number> {
    if (!isRecord(value)) return {};
    const answers: Record<number, number> = {};
    for (const [questionId, selected] of Object.entries(value)) {
        const numericQuestionId = Number(questionId);
        const numericSelected = numberValue(selected);
        if (Number.isFinite(numericQuestionId) && numericSelected !== undefined) {
            answers[numericQuestionId] = numericSelected;
        }
    }
    return answers;
}

function sanitizeLocalSubmissionProvenance(
    value: unknown,
): Attempt["localSubmissionProvenance"] | undefined {
    if (!isRecord(value) || value.source !== "server") return undefined;
    const confirmedAt = stringValue(value.confirmedAt);
    if (!confirmedAt || !Number.isFinite(Date.parse(confirmedAt))) return undefined;
    return { source: "server", confirmedAt };
}

export function sanitizeAttemptPayload(value: unknown): Attempt | null {
    if (!isRecord(value)) return null;
    const id = stringValue(value.id);
    const examId = stringValue(value.examId);
    if (!id || !examId) return null;

    const finishedAt = stringValue(value.finishedAt) || stringValue(value.startedAt) || new Date(0).toISOString();
    const startedAt = stringValue(value.startedAt) || finishedAt;
    const status = value.status === "in_progress" ? "in_progress" : "completed";
    const questionResults = Array.isArray(value.questionResults) ? value.questionResults : undefined;
    const questionTimings = Array.isArray(value.questionTimings) ? value.questionTimings : undefined;
    const questionDrawings = Array.isArray(value.questionDrawings) ? value.questionDrawings : undefined;

    const rawSubQuestionAnswers = isRecord(value.subQuestionAnswers) ? value.subQuestionAnswers : {};
    const subQuestionAnswers: Attempt["subQuestionAnswers"] = {};
    for (const [questionId, answers] of Object.entries(rawSubQuestionAnswers)) {
        const numericQuestionId = Number(questionId);
        if (!Number.isFinite(numericQuestionId) || !isRecord(answers)) continue;
        const answerEntries: Array<[string, NonNullable<Attempt["subQuestionAnswers"]>[number][string]]> = [];
        for (const [subQuestionId, candidate] of Object.entries(answers)) {
            if (!subQuestionId.trim() || subQuestionId.length > 256 || !isRecord(candidate)) continue;
            const body = stringValue(candidate.body)?.slice(0, MAX_SUB_QUESTION_LENGTH);
            if (!body) continue;
            const reviewed = candidate.reviewStatus === "reviewed";
            answerEntries.push([subQuestionId, {
                schemaVersion: 1,
                body,
                answeredAt: stringValue(candidate.answeredAt),
                reviewStatus: reviewed ? "reviewed" : "needs_review",
                reviewedAt: reviewed ? stringValue(candidate.reviewedAt) : undefined,
                reviewedBy: reviewed ? stringValue(candidate.reviewedBy) : undefined,
            }]);
        }
        const safeAnswers = Object.fromEntries(answerEntries);
        if (Object.keys(safeAnswers).length > 0) subQuestionAnswers[numericQuestionId] = safeAnswers;
    }
    const missingRequiredSubQuestions = Array.isArray(value.missingRequiredSubQuestions)
        ? value.missingRequiredSubQuestions.flatMap(candidate => {
            if (!isRecord(candidate)) return [];
            const questionId = numberValue(candidate.questionId);
            const subQuestionId = stringValue(candidate.subQuestionId);
            return questionId !== undefined && subQuestionId && subQuestionId.length <= 256 ? [{ questionId, subQuestionId }] : [];
        })
        : [];

    return {
        ...(value as Partial<Attempt>),
        id,
        examId,
        examTitle: stringValue(value.examTitle) || "제목 없는 시험",
        studentName: stringValue(value.studentName) || "Student",
        startedAt,
        finishedAt,
        score: numberValue(value.score) || 0,
        totalScore: numberValue(value.totalScore) || 0,
        answers: sanitizeAnswers(value.answers),
        subQuestionAnswers: Object.keys(subQuestionAnswers).length > 0 ? subQuestionAnswers : undefined,
        missingRequiredSubQuestions: missingRequiredSubQuestions.length > 0 ? missingRequiredSubQuestions : undefined,
        questionResults,
        questionTimings,
        questionDrawings,
        status,
        localSubmissionProvenance: sanitizeLocalSubmissionProvenance(value.localSubmissionProvenance),
    } as Attempt;
}

export function readLocalDeletedExamIds(): Record<string, string> {
    if (!hasBrowserStorage()) return {};
    return readJson<Record<string, string>>(window.localStorage.getItem(DELETED_EXAMS_KEY), {});
}

function writeLocalDeletedExamIds(index: Record<string, string>): boolean {
    if (!hasBrowserStorage()) return false;
    try {
        const entries = Object.entries(index).filter(([id]) => !!id);
        if (entries.length === 0) {
            localStorage.removeItem(DELETED_EXAMS_KEY);
        } else {
            localStorage.setItem(DELETED_EXAMS_KEY, JSON.stringify(Object.fromEntries(entries)));
        }
        return true;
    } catch {
        return false;
    }
}

export function markLocalExamDeleted(id: string, deletedAt = new Date().toISOString()): boolean {
    if (!id) return false;
    const next = { ...readLocalDeletedExamIds(), [id]: deletedAt };
    return writeLocalDeletedExamIds(next);
}

export function clearLocalExamDeleted(id: string): boolean {
    const index = readLocalDeletedExamIds();
    if (!index[id]) return true;
    const next = { ...index };
    delete next[id];
    return writeLocalDeletedExamIds(next);
}

export function isExamLocallyDeleted(id: string): boolean {
    return !!readLocalDeletedExamIds()[id];
}

export function readLocalExam(id: string): Exam | null {
    if (!hasBrowserStorage()) return null;
    if (isExamLocallyDeleted(id)) return null;
    const exam = sanitizeExamPayload(readJson<unknown>(localStorage.getItem(`${EXAM_PREFIX}${id}`), null));
    return matchesActiveTeacherOrganization(exam, activeTeacherOrganizationId()) ? exam : null;
}

export function readLocalExams(): Exam[] {
    if (!hasBrowserStorage()) return [];

    const deletedExamIds = readLocalDeletedExamIds();
    const activeOrganizationId = activeTeacherOrganizationId();
    const exams: Exam[] = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(EXAM_PREFIX)) continue;
        const exam = sanitizeExamPayload(readJson<unknown>(localStorage.getItem(key), null));
        if (
            exam?.id
            && !deletedExamIds[exam.id]
            && matchesActiveTeacherOrganization(exam, activeOrganizationId)
        ) exams.push(exam);
    }

    return sortByNewestActivity(exams);
}

function isStoredDataRef(value: unknown): value is StoredDataRef {
    return isRecord(value)
        && (value.store === "indexeddb" || value.store === "remote")
        && typeof value.key === "string"
        && value.key.trim().length > 0;
}

export function storedDataRefsForExamDeletion(
    exam: Exam | null | undefined,
    attempts: Attempt[],
    draftPayloads: unknown[] = [],
): StoredDataRef[] {
    const refs = new Map<string, StoredDataRef>();
    const addRef = (value: unknown) => {
        if (!isStoredDataRef(value)) return;
        refs.set(`${value.store}:${value.key}`, value);
    };

    addRef(exam?.pdfDataRef);
    addRef(exam?.answerKeyPdfRef);
    for (const question of exam?.questions || []) {
        addRef(question.imageAssetRef);
    }

    for (const attempt of attempts) {
        addRef(attempt.drawingsRef);
        addRef(attempt.handwriting?.strokesRef);
    }

    for (const draft of draftPayloads) {
        if (!isRecord(draft)) continue;
        addRef(draft.drawingsRef);
    }

    return Array.from(refs.values());
}

function isSolveDraftKeyForExam(key: string, examId: string): boolean {
    const baseKey = `${SOLVE_DRAFT_PREFIX}${examId}`;
    return key === baseKey || key.startsWith(`${baseKey}_`);
}

function readLocalSolveDraftPayloadsForExam(examId: string): unknown[] {
    if (!hasBrowserStorage()) return [];
    const payloads: unknown[] = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !isSolveDraftKeyForExam(key, examId)) continue;
        payloads.push(readJson<unknown>(localStorage.getItem(key), null));
    }
    return payloads;
}

function deleteLocalSolveDraftsForExam(examId: string): void {
    if (!hasBrowserStorage()) return;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && isSolveDraftKeyForExam(key, examId)) keys.push(key);
    }
    keys.forEach(key => localStorage.removeItem(key));
}

async function deleteStoredDataRefs(refs: StoredDataRef[]): Promise<void> {
    await Promise.all(refs.map(ref => deleteStoredData(ref).catch(() => undefined)));
}

export function saveLocalExam(exam: Exam): boolean {
    return saveLocalExams([exam]);
}

export function saveLocalExams(exams: Exam[]): boolean {
    if (!hasBrowserStorage()) return false;
    if (exams.length === 0) return true;
    try {
        const deletedExamIds = readLocalDeletedExamIds();
        let deletionIndexChanged = false;

        for (const exam of exams) {
            localStorage.setItem(`${EXAM_PREFIX}${exam.id}`, JSON.stringify(exam));
            if (deletedExamIds[exam.id]) {
                delete deletedExamIds[exam.id];
                deletionIndexChanged = true;
            }
        }

        if (deletionIndexChanged) writeLocalDeletedExamIds(deletedExamIds);
        return true;
    } catch {
        return false;
    }
}

function deleteLocalExamUnlocked(id: string): boolean {
    if (!hasBrowserStorage()) return false;
    try {
        localStorage.removeItem(`${EXAM_PREFIX}${id}`);
        const attempts = readAllLocalAttempts().filter(attempt => attempt.examId !== id);
        localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(attempts));
        deleteLocalSolveDraftsForExam(id);
        markLocalExamDeleted(id);
        return true;
    } catch {
        return false;
    }
}

export async function deleteLocalExam(id: string): Promise<boolean> {
    return withBrowserStorageLock("attempt-index", () => deleteLocalExamUnlocked(id));
}

function readAllLocalAttempts(): Attempt[] {
    if (!hasBrowserStorage()) return [];
    const deletedExamIds = readLocalDeletedExamIds();
    return sortByNewestActivity(
        readJsonArray(window.localStorage.getItem(ATTEMPTS_KEY))
            .map(sanitizeAttemptPayload)
            .filter((attempt): attempt is Attempt => !!attempt)
            .filter(attempt => !deletedExamIds[attempt.examId])
    );
}

export function readLocalAttempts(): Attempt[] {
    const attempts = readAllLocalAttempts();
    const activeOrganizationId = activeTeacherOrganizationId();
    if (!activeOrganizationId) return attempts;

    return attempts.filter(attempt => {
        if (scopedValue(attempt.organizationId)) {
            return matchesActiveTeacherOrganization(attempt, activeOrganizationId);
        }
        const linkedExam = sanitizeExamPayload(
            readJson<unknown>(localStorage.getItem(`${EXAM_PREFIX}${attempt.examId}`), null),
        );
        return matchesActiveTeacherOrganization(linkedExam, activeOrganizationId);
    });
}

export function withLocalServerConfirmation(
    attempt: Attempt,
    confirmedAt = new Date().toISOString(),
): Attempt {
    return {
        ...attempt,
        localSubmissionProvenance: {
            source: "server",
            confirmedAt,
        },
    };
}

function saveLocalServerConfirmedAttemptUnlocked(
    attempt: Attempt,
    confirmedAt = new Date().toISOString(),
): boolean {
    return saveLocalAttemptsUnlocked([withLocalServerConfirmation(attempt, confirmedAt)]);
}

function markLocalAttemptServerConfirmedUnlocked(
    attemptId: string,
    confirmedAt = new Date().toISOString(),
): boolean {
    try {
        const attempt = readLocalAttempts().find(candidate => candidate.id === attemptId);
        if (!attempt) return false;
        return saveLocalServerConfirmedAttemptUnlocked(attempt, confirmedAt);
    } catch {
        return false;
    }
}

export async function saveLocalServerConfirmedAttempt(
    attempt: Attempt,
    confirmedAt = new Date().toISOString(),
): Promise<boolean> {
    return withBrowserStorageLock(
        "attempt-index",
        () => saveLocalServerConfirmedAttemptUnlocked(attempt, confirmedAt),
    );
}

export async function markLocalAttemptServerConfirmed(
    attemptId: string,
    confirmedAt = new Date().toISOString(),
): Promise<boolean> {
    return withBrowserStorageLock(
        "attempt-index",
        () => markLocalAttemptServerConfirmedUnlocked(attemptId, confirmedAt),
    );
}

export async function withLocalAttemptServerConfirmationLock<T>(
    attemptId: string,
    confirmedAt: string,
    operation: (attached: boolean) => Promise<T> | T,
): Promise<T> {
    return withBrowserStorageLock(
        "attempt-index",
        () => operation(markLocalAttemptServerConfirmedUnlocked(attemptId, confirmedAt)),
    );
}

export function hasLocalServerConfirmation(attemptId: string): boolean {
    try {
        return readLocalAttempts().some(attempt => (
            attempt.id === attemptId
            && attempt.localSubmissionProvenance?.source === "server"
            && !!attempt.localSubmissionProvenance.confirmedAt
        ));
    } catch {
        return false;
    }
}

export interface LocalAttemptReplacement {
    committed: boolean;
    attempt?: Attempt;
    rollback: () => boolean | Promise<boolean>;
}

function newestStoredDataRef(attempts: Attempt[]): Attempt["drawingsRef"] {
    return attempts
        .flatMap(attempt => attempt.drawingsRef ? [attempt.drawingsRef] : [])
        .sort((left, right) => (
            (Date.parse(right.updatedAt || "") || 0) - (Date.parse(left.updatedAt || "") || 0)
        ))[0];
}

function mergedAttemptHandwriting(attempts: Attempt[]): Attempt["handwriting"] {
    const items = attempts.flatMap(attempt => attempt.handwriting ? [attempt.handwriting] : []);
    if (items.length === 0) return undefined;
    const latest = items[items.length - 1];
    const questions = items.reduce<NonNullable<Attempt["handwriting"]>["questions"]>((merged, handwriting) => {
        for (const [questionId, summary] of Object.entries(handwriting.questions)) {
            const current = merged[Number(questionId)];
            if (!current || summary.strokeCount > current.strokeCount) {
                merged[Number(questionId)] = summary;
            }
        }
        return merged;
    }, {});
    const strokesRef = items
        .flatMap(handwriting => handwriting.strokesRef ? [handwriting.strokesRef] : [])
        .sort((left, right) => (
            (Date.parse(right.updatedAt || "") || 0) - (Date.parse(left.updatedAt || "") || 0)
        ))[0];
    return {
        schemaVersion: 1,
        status: items.some(handwriting => handwriting.status === "saved") ? "saved" : latest.status,
        strokesRef,
        plan: latest.plan,
        summary: {
            pageCount: Math.max(...items.map(handwriting => handwriting.summary.pageCount)),
            strokeCount: Math.max(...items.map(handwriting => handwriting.summary.strokeCount)),
            questionCount: Object.keys(questions).length,
        },
        questions,
    };
}

function unionQuestionDrawings(attempts: Attempt[]): Attempt["questionDrawings"] {
    const merged = new Map<string, NonNullable<Attempt["questionDrawings"]>[number]>();
    for (const item of attempts.flatMap(attempt => attempt.questionDrawings || [])) {
        const key = `${item.questionId}:${item.page}`;
        const current = merged.get(key);
        if (!current || item.strokeCount > current.strokeCount) merged.set(key, item);
    }
    const items = [...merged.values()].sort((left, right) => (
        left.questionId - right.questionId || left.page - right.page
    ));
    return items.length > 0 ? items : undefined;
}

function unionStudentQuestions(attempts: Attempt[]): Attempt["studentQuestions"] {
    const merged = new Map<string, NonNullable<Attempt["studentQuestions"]>[number]>();
    for (const item of attempts.flatMap(attempt => attempt.studentQuestions || [])) {
        const key = `${item.questionId}:${item.createdAt}:${item.body}`;
        merged.set(key, item);
    }
    const items = [...merged.values()].sort((left, right) => (
        left.createdAt.localeCompare(right.createdAt)
        || left.questionId - right.questionId
        || left.body.localeCompare(right.body)
    ));
    return items.length > 0 ? items : undefined;
}

function withDeviceOnlyAttemptArtifacts(authoritative: Attempt, localAttempts: Attempt[]): Attempt {
    if (localAttempts.length === 0) return authoritative;
    const attempts = [...localAttempts, authoritative];
    const latestLocal = localAttempts[localAttempts.length - 1];
    return {
        ...authoritative,
        drawings: authoritative.drawings ?? latestLocal.drawings,
        drawingsRef: newestStoredDataRef(attempts),
        handwriting: mergedAttemptHandwriting(attempts),
        handwritingArchived: authoritative.handwritingArchived
            ?? (localAttempts.some(attempt => attempt.handwritingArchived)
                || (localAttempts.some(attempt => attempt.handwritingArchived === false) ? false : undefined)),
        handwritingPlan: authoritative.handwritingPlan ?? latestLocal.handwritingPlan
            ?? localAttempts.find(attempt => !!attempt.handwritingPlan)?.handwritingPlan,
        drawingPageCount: Math.max(0, ...attempts.map(attempt => attempt.drawingPageCount || 0)) || undefined,
        drawingStrokeCount: Math.max(0, ...attempts.map(attempt => attempt.drawingStrokeCount || 0)) || undefined,
        questionDrawings: unionQuestionDrawings(attempts),
        studentQuestions: unionStudentQuestions(attempts),
    };
}

/**
 * Replaces a provisional browser attempt with its authoritative server record
 * in one localStorage write. Server-owned identity, answers, grading and timing
 * always win; only device-local handwriting/review artifacts are carried over.
 *
 * The rollback is used by submission receipt reconciliation when the second
 * durable write (the confirmed receipt) fails. It restores the exact snapshot
 * when uncontended, and otherwise preserves concurrent attempt-index changes.
 */
function replaceLocalAttemptWithCanonicalUnlocked(
    previousAttemptId: string,
    authoritativeAttempt: Attempt,
): LocalAttemptReplacement {
    const noRollback = () => false;
    if (!hasBrowserStorage()) return { committed: false, rollback: noRollback };

    const storage = window.localStorage;
    let previousRaw: string | null;
    try {
        previousRaw = storage.getItem(ATTEMPTS_KEY);
    } catch {
        return { committed: false, rollback: noRollback };
    }
    let rawItems: unknown[];
    try {
        const parsed = previousRaw ? JSON.parse(previousRaw) : [];
        rawItems = Array.isArray(parsed) ? parsed : [];
    } catch {
        rawItems = [];
    }

    const localAttempts = rawItems
        .map(sanitizeAttemptPayload)
        .filter((candidate): candidate is Attempt => (
            !!candidate && (candidate.id === previousAttemptId || candidate.id === authoritativeAttempt.id)
        ))
        .sort((left, right) => {
            if (left.id === previousAttemptId && right.id !== previousAttemptId) return -1;
            if (right.id === previousAttemptId && left.id !== previousAttemptId) return 1;
            return 0;
        });
    const mergedAttempt = stripHeavyAttemptPayload(withLocalServerConfirmation(
        withDeviceOnlyAttemptArtifacts(authoritativeAttempt, localAttempts),
    ));
    const replacedIds = new Set([previousAttemptId, authoritativeAttempt.id]);
    const removedItems = rawItems.filter(item => {
        const candidate = sanitizeAttemptPayload(item);
        return !!candidate && replacedIds.has(candidate.id);
    });
    const nextItems = rawItems.filter(item => {
        const candidate = sanitizeAttemptPayload(item);
        return !candidate || !replacedIds.has(candidate.id);
    });
    nextItems.push(mergedAttempt);
    const committedRaw = JSON.stringify(nextItems);

    try {
        storage.setItem(ATTEMPTS_KEY, committedRaw);
    } catch {
        return { committed: false, rollback: noRollback };
    }

    return {
        committed: true,
        attempt: mergedAttempt,
        rollback: () => {
            try {
                const currentRaw = storage.getItem(ATTEMPTS_KEY);
                if (currentRaw === committedRaw) {
                    if (previousRaw === null) storage.removeItem(ATTEMPTS_KEY);
                    else storage.setItem(ATTEMPTS_KEY, previousRaw);
                    return true;
                }

                const parsedCurrent = currentRaw ? JSON.parse(currentRaw) : [];
                if (!Array.isArray(parsedCurrent)) return false;
                const restored = parsedCurrent.filter(item => {
                    const candidate = sanitizeAttemptPayload(item);
                    return !candidate || !replacedIds.has(candidate.id);
                });
                restored.push(...removedItems);
                storage.setItem(ATTEMPTS_KEY, JSON.stringify(restored));
                return true;
            } catch {
                return false;
            }
        },
    };
}

export async function replaceLocalAttemptWithCanonical(
    previousAttemptId: string,
    authoritativeAttempt: Attempt,
): Promise<LocalAttemptReplacement> {
    const replacement = await withBrowserStorageLock(
        "attempt-index",
        () => replaceLocalAttemptWithCanonicalUnlocked(previousAttemptId, authoritativeAttempt),
    );
    return {
        ...replacement,
        rollback: () => withBrowserStorageLock("attempt-index", replacement.rollback),
    };
}

/**
 * Keeps the canonical attempt replacement and its dependent durable commit in
 * one attempt-index critical section. The commit callback may acquire the
 * submission-receipts lock; callers must preserve that fixed lock order.
 * A failed dependent commit is rolled back before the attempt lock is released.
 */
export async function replaceLocalAttemptWithCanonicalTransaction(
    previousAttemptId: string,
    authoritativeAttempt: Attempt,
    commit: (replacement: LocalAttemptReplacement) => boolean | Promise<boolean>,
): Promise<LocalAttemptReplacement> {
    const replacement = await withBrowserStorageLock("attempt-index", async () => {
        const current = replaceLocalAttemptWithCanonicalUnlocked(previousAttemptId, authoritativeAttempt);
        if (!current.committed) return current;
        try {
            if (await commit(current)) return current;
        } catch {
            // The dependent durable write owns restoration of its own keys.
        }
        current.rollback();
        return {
            committed: false,
            rollback: () => false,
        } satisfies LocalAttemptReplacement;
    });
    return {
        ...replacement,
        rollback: () => withBrowserStorageLock("attempt-index", replacement.rollback),
    };
}

/** Merge a batch into the local attempt index with one read and one write. */
function saveLocalAttemptsUnlocked(attempts: Attempt[]): boolean {
    if (!hasBrowserStorage()) return false;
    if (attempts.length === 0) return true;
    try {
        const nextById = new Map(readAllLocalAttempts().map(attempt => [attempt.id, attempt]));
        for (const attempt of attempts) {
            const existing = nextById.get(attempt.id);
            const incomingProvenance = sanitizeLocalSubmissionProvenance(attempt.localSubmissionProvenance);
            const existingProvenance = sanitizeLocalSubmissionProvenance(existing?.localSubmissionProvenance);
            nextById.set(attempt.id, {
                ...stripHeavyAttemptPayload(attempt),
                localSubmissionProvenance: incomingProvenance || existingProvenance,
            });
        }
        const next = sortByNewestActivity([...nextById.values()]);
        window.localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(next));
        return true;
    } catch {
        return false;
    }
}

export async function saveLocalAttempts(attempts: Attempt[]): Promise<boolean> {
    return withBrowserStorageLock("attempt-index", () => saveLocalAttemptsUnlocked(attempts));
}

export async function saveLocalAttempt(attempt: Attempt): Promise<boolean> {
    return saveLocalAttempts([attempt]);
}

/**
 * Save one local attempt only while its owning view identity is still current.
 * The predicate runs inside the attempt-index lock, immediately before the
 * synchronous read/write transaction, so a caller that waited for the lock
 * cannot publish a stale identity's repair.
 */
export async function saveLocalAttemptIfCurrent(
    attempt: Attempt,
    isCurrent: () => boolean,
): Promise<boolean> {
    return withBrowserStorageLock("attempt-index", () => {
        if (!isCurrent()) return false;
        return saveLocalAttemptsUnlocked([attempt]);
    });
}

async function getSupabaseClient(): Promise<SupabaseClientLike | null> {
    const config = getSupabaseConfig();
    if (!canUseCanonicalBrowserDataPlane({
        nodeEnv: process.env.NODE_ENV,
        hasPublicSupabase: !!config,
    }) || !config) return null;
    if (supabaseClientPromise) return supabaseClientPromise;

    supabaseClientPromise = import("@supabase/supabase-js")
        .then((supabaseModule: unknown) => {
            const { createClient } = supabaseModule as {
                createClient: (url: string, key: string, options: unknown) => SupabaseClientLike;
            };

            return createClient(config.url, config.publishableKey, {
            auth: {
                persistSession: false,
                autoRefreshToken: false,
            },
            });
        })
        .catch(error => {
            console.warn("Supabase client unavailable", error);
            return null;
        });

    return supabaseClientPromise;
}

async function getAvailableSupabaseClient(): Promise<SupabaseClientLike | null> {
    const client = await getSupabaseClient();
    if (!client && isSupabaseConfigured()) {
        throw new Error("Supabase client unavailable");
    }
    return client;
}

async function upsertRemoteWorkspaceBootstrap(
    client: SupabaseClientLike,
    context: WorkspaceContext,
): Promise<void> {
    const rows = workspaceBootstrapRows(context);
    const organizationResult = await client.from("omr_organizations").upsert(rows.organization);
    if (organizationResult.error) {
        throw new Error(organizationResult.error.message || "Failed to bootstrap Supabase organization");
    }

    if (rows.userProfile) {
        const userResult = await client.from("omr_user_profiles").upsert(rows.userProfile);
        if (userResult.error) {
            throw new Error(userResult.error.message || "Failed to bootstrap Supabase user profile");
        }
    }

    if (rows.member) {
        const memberResult = await client.from("omr_organization_members").upsert(rows.member);
        if (memberResult.error) {
            throw new Error(memberResult.error.message || "Failed to bootstrap Supabase organization member");
        }
    }

    if (rows.teacherProfile) {
        const teacherResult = await client.from("omr_teacher_profiles").upsert(rows.teacherProfile);
        if (teacherResult.error) {
            throw new Error(teacherResult.error.message || "Failed to bootstrap Supabase teacher profile");
        }
    }
}

function errorMessage(error: unknown): string {
    if (error instanceof Error) return error.message;
    if (error && typeof error === "object" && "message" in error) {
        return String((error as { message?: unknown }).message || "Unknown Supabase error");
    }
    return "Unknown Supabase error";
}

export function itemsNeedingRemoteSync<T extends { id: string } & (Exam | Attempt)>(
    localItems: T[],
    remoteItems: T[],
): T[] {
    const remoteById = new Map(remoteItems.map(item => [item.id, item]));
    return localItems.filter(localItem => {
        const remoteItem = remoteById.get(localItem.id);
        return !remoteItem || getActivityTime(localItem) > getActivityTime(remoteItem);
    });
}

export async function syncLocalItems<T extends { id: string } & (Exam | Attempt)>(
    items: T[],
    syncOne: (item: T) => Promise<void>,
    concurrency = REMOTE_SYNC_CONCURRENCY,
): Promise<{ failedCount: number; error?: string }> {
    const failures: Array<string | undefined> = new Array(items.length);
    const normalizedConcurrency = Number.isFinite(concurrency)
        ? Math.max(1, Math.floor(concurrency))
        : REMOTE_SYNC_CONCURRENCY;
    const workerCount = Math.min(items.length, normalizedConcurrency);
    let nextIndex = 0;

    const runWorker = async () => {
        while (nextIndex < items.length) {
            const index = nextIndex;
            nextIndex += 1;
            const item = items[index];
            try {
                await syncOne(item);
            } catch (error) {
                failures[index] = `${item.id}: ${errorMessage(error)}`;
            }
        }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    const failureMessages = failures.filter((failure): failure is string => !!failure);
    if (failureMessages.length === 0) return { failedCount: 0 };
    return {
        failedCount: failureMessages.length,
        error: `원격 재동기화 실패: ${failureMessages.slice(0, 3).join("; ")}`,
    };
}

async function retryDeletedRemoteExams(deletedExamIds: string[]): Promise<{ failedCount: number; error?: string }> {
    if (deletedExamIds.length === 0 || !isSupabaseConfigured()) return { failedCount: 0 };

    const failures: string[] = [];
    for (const id of deletedExamIds) {
        try {
            await deleteRemoteExam(id);
            clearLocalExamDeleted(id);
        } catch (error) {
            failures.push(`${id}: ${errorMessage(error)}`);
        }
    }

    if (failures.length === 0) return { failedCount: 0 };
    return {
        failedCount: failures.length,
        error: `원격 삭제 재시도 실패: ${failures.slice(0, 3).join("; ")}`,
    };
}

async function fetchRemoteExam(id: string): Promise<Exam | null> {
    const organizationId = activeTeacherOrganizationId();
    if (!organizationId) return null;
    const client = await getAvailableSupabaseClient();
    if (!client) return null;

    const { data, error } = await client
        .from("omr_exams")
        .select(SUPABASE_EXAM_READ_COLUMNS)
        .eq("organization_id", organizationId)
        .eq("id", id)
        .maybeSingle();

    if (error) throw new Error(error.message || "Failed to load exam from Supabase");
    if (!data) return null;
    try {
        return examFromSupabaseRow(data as SupabaseExamRow);
    } catch {
        return null;
    }
}

async function fetchRemoteExams(): Promise<Exam[]> {
    const organizationId = activeTeacherOrganizationId();
    if (!organizationId) return [];
    const client = await getAvailableSupabaseClient();
    if (!client) return [];
    const { data, error } = await client.from("omr_exams")
        .select(SUPABASE_EXAM_LIST_READ_COLUMNS)
        .eq("organization_id", organizationId)
        .order("updated_at", { ascending: false })
        .limit(INITIAL_OPERATIONS_LIMITS.teacherExams + 1);

    if (error) throw new Error(error.message || "Failed to load exams from Supabase");
    if ((data?.length || 0) > INITIAL_OPERATIONS_LIMITS.teacherExams) {
        throw new Error(INITIAL_CAPACITY_EXCEEDED_ERROR);
    }
    return (data || [])
        .map(row => {
            try {
                return examFromSupabaseListRow(row);
            } catch {
                return null;
            }
        })
        .filter((exam): exam is Exam => !!exam);
}

async function fetchRemoteAttempts(): Promise<Attempt[]> {
    const organizationId = activeTeacherOrganizationId();
    if (!organizationId) return [];
    const client = await getAvailableSupabaseClient();
    if (!client) return [];
    const { data, error } = await client.from("omr_attempts")
        .select(SUPABASE_ATTEMPT_LIST_READ_COLUMNS)
        .eq("organization_id", organizationId)
        .order("finished_at", { ascending: false })
        .limit(INITIAL_OPERATIONS_LIMITS.teacherAttempts + 1);

    if (error) throw new Error(error.message || "Failed to load attempts from Supabase");
    if ((data?.length || 0) > INITIAL_OPERATIONS_LIMITS.teacherAttempts) {
        throw new Error(INITIAL_CAPACITY_EXCEEDED_ERROR);
    }
    return (data || [])
        .map(row => {
            try {
                return attemptFromSupabaseListRow(row);
            } catch {
                return null;
            }
        })
        .filter((attempt): attempt is Attempt => !!attempt);
}

async function fetchRemoteAttemptsForStudent(
    studentProfileId: string,
    organizationScope?: string,
): Promise<Attempt[]> {
    const normalizedStudentId = scopedValue(studentProfileId);
    const organizationId = scopedValue(organizationScope);
    if (!normalizedStudentId || !organizationId) return [];

    const client = await getAvailableSupabaseClient();
    if (!client) return [];

    const { data, error } = await client
        .from("omr_attempts")
        .select(SUPABASE_ATTEMPT_LIST_READ_COLUMNS)
        .eq("organization_id", organizationId)
        .eq("student_profile_id", normalizedStudentId)
        .order("finished_at", { ascending: false })
        .limit(INITIAL_OPERATIONS_LIMITS.studentAttempts + 1);

    if (error) throw new Error(error.message || "Failed to load student attempts from Supabase");
    if ((data?.length || 0) > INITIAL_OPERATIONS_LIMITS.studentAttempts) {
        throw new Error(INITIAL_CAPACITY_EXCEEDED_ERROR);
    }
    return (data || [])
        .map(row => {
            try {
                return attemptFromSupabaseListRow(row);
            } catch {
                return null;
            }
        })
        .filter((attempt): attempt is Attempt => !!attempt);
}

export async function fetchRemoteAttempt(
    id: string,
    options?: { organizationId?: string },
): Promise<Attempt | null> {
    const organizationId = activeTeacherOrganizationId();
    if (!organizationId) return null;
    const requestedOrganizationId = scopedValue(options?.organizationId);
    if (requestedOrganizationId && requestedOrganizationId !== organizationId) return null;
    const client = await getAvailableSupabaseClient();
    if (!client) return null;

    const { data, error } = await client.from("omr_attempts")
        .select(SUPABASE_ATTEMPT_READ_COLUMNS)
        .eq("organization_id", organizationId)
        .eq("id", id)
        .maybeSingle();

    if (error) throw new Error(error.message || "Failed to load attempt from Supabase");
    if (!data) return null;
    try {
        return attemptFromSupabaseRow(data as SupabaseAttemptRow);
    } catch {
        return null;
    }
}

async function fetchRemoteAttemptForStudent(
    id: string,
    studentProfileId: string,
    organizationScope?: string,
): Promise<Attempt | null> {
    const normalizedStudentId = scopedValue(studentProfileId);
    const organizationId = scopedValue(organizationScope);
    if (!normalizedStudentId || !organizationId) return null;

    const client = await getAvailableSupabaseClient();
    if (!client) return null;

    const { data, error } = await client
        .from("omr_attempts")
        .select(SUPABASE_ATTEMPT_READ_COLUMNS)
        .eq("organization_id", organizationId)
        .eq("id", id)
        .eq("student_profile_id", normalizedStudentId)
        .maybeSingle();

    if (error) throw new Error(error.message || "Failed to load student attempt from Supabase");
    if (!data) return null;
    try {
        return attemptFromSupabaseRow(data as SupabaseAttemptRow);
    } catch {
        return null;
    }
}

async function upsertRemoteExam(exam: Exam): Promise<void> {
    const organizationId = activeTeacherOrganizationId();
    if (!organizationId || scopedValue(exam.organizationId) !== organizationId) {
        throw new Error("Trusted teacher organization is required for remote exam writes");
    }
    const client = await getAvailableSupabaseClient();
    if (!client) return;
    const context = activePersistenceContext();
    const scopedExam = examWithPersistenceContext(exam, context);
    await upsertRemoteWorkspaceBootstrap(client, context);

    const { error } = await client.from("omr_exams").upsert(examToSupabaseRow(scopedExam, context));
    if (error) throw new Error(error.message || "Failed to save exam to Supabase");

    await replaceRemoteExamQuestions(scopedExam, context);
}

async function replaceRemoteExamQuestions(exam: Exam, context = activePersistenceContext()): Promise<void> {
    const organizationId = activeTeacherOrganizationId();
    if (
        !organizationId
        || contextOrganizationId(context) !== organizationId
        || scopedValue(exam.organizationId) !== organizationId
    ) {
        throw new Error("Trusted teacher organization is required for remote question writes");
    }
    const client = await getAvailableSupabaseClient();
    if (!client) return;

    const deleteResult = await client.from("omr_exam_questions")
        .delete()
        .eq("organization_id", organizationId)
        .eq("exam_id", exam.id);
    if (deleteResult.error) {
        throw new Error(deleteResult.error.message || "Failed to replace exam questions in Supabase");
    }

    const questionRows = examQuestionRowsForExam(exam, undefined, context);
    if (questionRows.length > 0) {
        const upsertResult = await client.from("omr_exam_questions").upsert(questionRows);
        if (upsertResult.error) {
            throw new Error(upsertResult.error.message || "Failed to save exam questions to Supabase");
        }
    }
}

async function upsertRemoteAttempt(attempt: Attempt): Promise<void> {
    const organizationId = activeTeacherOrganizationId();
    if (!organizationId || scopedValue(attempt.organizationId) !== organizationId) {
        throw new Error("Trusted teacher organization is required for remote attempt writes");
    }
    const client = await getAvailableSupabaseClient();
    if (!client) return;
    const context = contextForAttempt(attempt);
    const scopedAttempt = attemptWithPersistenceContext(attempt, context);
    await upsertRemoteWorkspaceBootstrap(client, context);

    const { error } = await client.from("omr_attempts").upsert(attemptToSupabaseRow(scopedAttempt, context));
    if (error) throw new Error(error.message || "Failed to save attempt to Supabase");

    await upsertRemoteQuestionResults(scopedAttempt, context);
}

async function upsertRemoteQuestionResults(attempt: Attempt, context = contextForAttempt(attempt)): Promise<void> {
    const organizationId = activeTeacherOrganizationId();
    if (
        !organizationId
        || contextOrganizationId(context) !== organizationId
        || scopedValue(attempt.organizationId) !== organizationId
    ) {
        throw new Error("Trusted teacher organization is required for remote result writes");
    }
    const client = await getAvailableSupabaseClient();
    if (!client) return;
    const scopedAttempt = attemptWithPersistenceContext(attempt, context);

    const questionRows = questionResultRowsForAttempt(scopedAttempt, undefined, context);
    if (questionRows.length > 0) {
        const result = await client.from("omr_question_results").upsert(questionRows);
        if (result.error) {
            throw new Error(result.error.message || "Failed to save question results to Supabase");
        }
    }
}

async function syncQuestionResultsForAttempts(attempts: Attempt[]): Promise<{ failedCount: number; error?: string }> {
    const queue = attemptsWithQuestionResults(attempts);
    return syncLocalItems(queue, upsertRemoteQuestionResults);
}

async function deleteRemoteExam(id: string): Promise<void> {
    const organizationId = activeTeacherOrganizationId();
    if (!organizationId) {
        throw new Error("Trusted teacher organization is required for remote exam deletion");
    }
    const client = await getAvailableSupabaseClient();
    if (!client) return;

    const questionResult = await client.from("omr_question_results")
        .delete()
        .eq("organization_id", organizationId)
        .eq("exam_id", id);
    if (questionResult.error) {
        throw new Error(questionResult.error.message || "Failed to delete exam question results from Supabase");
    }

    const examQuestionResult = await client.from("omr_exam_questions")
        .delete()
        .eq("organization_id", organizationId)
        .eq("exam_id", id);
    if (examQuestionResult.error) {
        throw new Error(examQuestionResult.error.message || "Failed to delete exam questions from Supabase");
    }

    const attemptResult = await client.from("omr_attempts")
        .delete()
        .eq("organization_id", organizationId)
        .eq("exam_id", id);
    if (attemptResult.error) {
        throw new Error(attemptResult.error.message || "Failed to delete exam attempts from Supabase");
    }

    const examResult = await client.from("omr_exams")
        .delete()
        .eq("organization_id", organizationId)
        .eq("id", id);
    if (examResult.error) {
        throw new Error(examResult.error.message || "Failed to delete exam from Supabase");
    }
}

function refreshLocalExamFromRemote(id: string): void {
    if (!isSupabaseConfigured()) return;
    void fetchRemoteExam(id)
        .then(remoteExam => {
            if (remoteExam && !isExamLocallyDeleted(remoteExam.id)) {
                saveLocalExam(remoteExam);
            }
        })
        .catch(error => console.warn("Failed to refresh remote exam", error));
}

function refreshLocalAttemptFromRemote(id: string): void {
    if (!isSupabaseConfigured()) return;
    void fetchRemoteAttempt(id)
        .then(async remoteAttempt => {
            if (remoteAttempt && !isExamLocallyDeleted(remoteAttempt.examId)) {
                await saveLocalAttempt(remoteAttempt);
            }
        })
        .catch(error => console.warn("Failed to refresh remote attempt", error));
}

export async function loadExam(id: string): Promise<Exam | null> {
    if (isExamLocallyDeleted(id)) {
        await retryDeletedRemoteExams([id]);
        return null;
    }

    const localExam = readLocalExam(id);
    if (localExam) {
        refreshLocalExamFromRemote(id);
        return localExam;
    }

    try {
        const remoteExam = await fetchRemoteExam(id);
        if (remoteExam) {
            saveLocalExam(remoteExam);
            return remoteExam;
        }
    } catch (error) {
        console.warn("Falling back to local exam", error);
    }
    return localExam;
}

export async function loadExams(): Promise<LoadResult<Exam>> {
    const localItems = readLocalExams();
    try {
        const deletedExamIds = readLocalDeletedExamIds();
        const deletedRetry = await retryDeletedRemoteExams(Object.keys(deletedExamIds));
        const remoteItems = (await fetchRemoteExams())
            .filter(exam => !deletedExamIds[exam.id]);
        const syncQueue = isSupabaseConfigured()
            ? itemsNeedingRemoteSync(localItems, remoteItems)
            : [];
        const syncResult = await syncLocalItems(syncQueue, upsertRemoteExam);
        // List projections deliberately omit authoring/PDF detail. Never write
        // them over a complete local exam; detail is refreshed by loadExam().
        const remoteError = [deletedRetry.error, syncResult.error].filter(Boolean).join(" / ") || undefined;
        return {
            items: mergeById(localItems, remoteItems),
            remoteLoaded: isSupabaseConfigured(),
            remoteSynced: isSupabaseConfigured() ? !remoteError : undefined,
            pendingSyncCount: deletedRetry.failedCount + syncResult.failedCount,
            remoteError,
        };
    } catch (error) {
        return { items: localItems, remoteLoaded: false, remoteError: errorMessage(error) };
    }
}

export async function loadAttempts(): Promise<LoadResult<Attempt>> {
    const localItems = readLocalAttempts();
    try {
        const deletedExamIds = readLocalDeletedExamIds();
        const remoteItems = (await fetchRemoteAttempts())
            .filter(attempt => !deletedExamIds[attempt.examId]);
        const syncQueue = isSupabaseConfigured()
            ? itemsNeedingRemoteSync(localItems, remoteItems)
            : [];
        const syncResult = await syncLocalItems(syncQueue, upsertRemoteAttempt);
        const mergedItems = mergeById(localItems, remoteItems);
        // List projections omit detail-only fields. Keep them out of the local
        // canonical cache so a later detail read cannot be shadowed by a summary.
        // syncQueue attempts already upsert their question-result rows through
        // upsertRemoteAttempt above, so only re-sync question results for
        // still-pending attempts that this run's attempt-row resync missed. An
        // idle reload (nothing changed locally) therefore issues zero question
        // -result upserts instead of re-writing every attempt's rows each call —
        // the live page polls this every few seconds.
        const syncedIds = new Set(syncQueue.map(item => item.id));
        const pendingIds = new Set(readPendingAttemptSyncIds());
        const questionResultQueue = mergedItems.filter(
            attempt => pendingIds.has(attempt.id) && !syncedIds.has(attempt.id),
        );
        const questionResultSync = isSupabaseConfigured() && questionResultQueue.length > 0
            ? await syncQuestionResultsForAttempts(questionResultQueue)
            : { failedCount: 0 };
        const remoteError = [syncResult.error, questionResultSync.error].filter(Boolean).join(" / ") || undefined;
        return {
            items: mergedItems,
            remoteLoaded: isSupabaseConfigured(),
            remoteSynced: isSupabaseConfigured() ? !remoteError : undefined,
            pendingSyncCount: syncResult.failedCount + questionResultSync.failedCount,
            remoteError,
        };
    } catch (error) {
        return { items: localItems, remoteLoaded: false, remoteError: errorMessage(error) };
    }
}

export async function loadAttemptsForStudent(scope: StudentAttemptScope): Promise<LoadResult<Attempt>> {
    const localItems = readLocalAttempts()
        .filter(attempt => attemptMatchesStudentScope(attempt, scope))
        .filter(attempt => !isExamLocallyDeleted(attempt.examId));

    if (!isSupabaseConfigured()) {
        return { items: localItems, remoteLoaded: false };
    }

    try {
        const remoteItems = (await fetchRemoteAttemptsForStudent(scope.studentId, scope.organizationId))
            .filter(attempt => !isExamLocallyDeleted(attempt.examId))
            .filter(attempt => attemptMatchesStudentScope(attempt, scope));
        const mergedItems = mergeById(localItems, remoteItems)
            .filter(attempt => attemptMatchesStudentScope(attempt, scope));
        return {
            items: mergedItems,
            remoteLoaded: true,
            remoteSynced: true,
            pendingSyncCount: 0,
        };
    } catch (error) {
        return { items: localItems, remoteLoaded: false, remoteError: errorMessage(error) };
    }
}

export async function loadAttempt(id: string): Promise<Attempt | null> {
    const localAttempt = readLocalAttempts().find(attempt => attempt.id === id) || null;
    if (localAttempt?.examId && isExamLocallyDeleted(localAttempt.examId)) return null;
    if (localAttempt) {
        refreshLocalAttemptFromRemote(id);
        return localAttempt;
    }

    try {
        const remoteAttempt = await fetchRemoteAttempt(id);
        if (remoteAttempt && !isExamLocallyDeleted(remoteAttempt.examId)) {
            await saveLocalAttempt(remoteAttempt);
            return remoteAttempt;
        }
    } catch (error) {
        console.warn("Falling back to local attempt", error);
    }
    return localAttempt;
}

export async function loadAttemptForStudent(id: string, scope: StudentAttemptScope): Promise<Attempt | null> {
    const localAttempt = readLocalAttempts()
        .find(attempt => attempt.id === id && attemptMatchesStudentScope(attempt, scope)) || null;
    if (localAttempt?.examId && isExamLocallyDeleted(localAttempt.examId)) return null;
    if (localAttempt) return localAttempt;

    try {
        const remoteAttempt = await fetchRemoteAttemptForStudent(id, scope.studentId, scope.organizationId);
        if (
            remoteAttempt &&
            !isExamLocallyDeleted(remoteAttempt.examId) &&
            attemptMatchesStudentScope(remoteAttempt, scope)
        ) {
            await saveLocalAttempt(remoteAttempt);
            return remoteAttempt;
        }
    } catch (error) {
        console.warn("Falling back to local student attempt", error);
    }
    return localAttempt;
}

export async function saveExam(exam: Exam): Promise<PersistenceResult> {
    const context = activePersistenceContext();
    const scopedExam = examWithPersistenceContext(exam, context);
    const localSaved = saveLocalExam(scopedExam);
    if (!isSupabaseConfigured()) return { localSaved, remoteSaved: false };

    try {
        await upsertRemoteExam(scopedExam);
        return { localSaved, remoteSaved: true };
    } catch (error) {
        return { localSaved, remoteSaved: false, remoteError: errorMessage(error) };
    }
}

export async function saveAttempt(attempt: Attempt): Promise<PersistenceResult> {
    const context = contextForAttempt(attempt);
    const scopedAttempt = attemptWithPersistenceContext(attempt, context);
    const localSaved = await saveLocalAttempt(scopedAttempt);
    if (!isSupabaseConfigured()) return { localSaved, remoteSaved: false };

    try {
        await upsertRemoteAttempt(scopedAttempt);
        clearAttemptPendingSync(scopedAttempt.id);
        return { localSaved, remoteSaved: true };
    } catch (error) {
        // Remember the failure so the online/visibility flush can retry it —
        // the list-load resync never fires on the submit → single-review path.
        queueAttemptPendingSync(scopedAttempt.id);
        return { localSaved, remoteSaved: false, remoteError: errorMessage(error) };
    }
}

const PENDING_ATTEMPT_SYNC_KEY = "omr_pending_attempt_sync";
const PENDING_ATTEMPT_SYNC_LIMIT = 100;

export function readPendingAttemptSyncIds(): string[] {
    if (typeof window === "undefined") return [];
    try {
        const parsed = JSON.parse(window.localStorage.getItem(PENDING_ATTEMPT_SYNC_KEY) || "[]") as unknown;
        return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
    } catch {
        return [];
    }
}

function writePendingAttemptSyncIds(ids: string[]): void {
    if (typeof window === "undefined") return;
    try {
        const deduped = [...new Set(ids)].slice(-PENDING_ATTEMPT_SYNC_LIMIT);
        if (deduped.length === 0) window.localStorage.removeItem(PENDING_ATTEMPT_SYNC_KEY);
        else window.localStorage.setItem(PENDING_ATTEMPT_SYNC_KEY, JSON.stringify(deduped));
    } catch {
        // quota — the list-load resync remains the safety net
    }
}

export function queueAttemptPendingSync(attemptId: string): void {
    if (!attemptId) return;
    writePendingAttemptSyncIds([...readPendingAttemptSyncIds(), attemptId]);
}

export function clearAttemptPendingSync(attemptId: string): void {
    const ids = readPendingAttemptSyncIds();
    if (ids.includes(attemptId)) writePendingAttemptSyncIds(ids.filter(id => id !== attemptId));
}

/**
 * Local attempts whose owner was reassigned from a guest to a registered
 * student by a guest→student merge. The merge (utils/storage.mergeGuestAttempts)
 * only rewrites localStorage, so their remote rows still carry the old
 * student_id ("guest:<id>"). Selecting them lets the caller re-push the
 * ownership change to Supabase so the server assignment list — authoritative
 * when Supabase is configured — returns them under the student.
 *
 * `guestId` narrows to a single merge; `skipAttemptIds` drops ids already
 * present remotely (e.g. the current server list) so a load-time reconciliation
 * only touches the rows the server is still missing and is self-terminating.
 */
export function selectMergedGuestAttempts(
    attempts: Attempt[],
    studentId: string,
    options: { guestId?: string; skipAttemptIds?: string[] } = {},
): Attempt[] {
    if (!studentId || studentId.startsWith("guest:")) return [];
    const skip = new Set(options.skipAttemptIds || []);
    return attempts.filter(attempt =>
        attempt.studentId === studentId
        && !!attempt.mergedFromGuestId
        && (!options.guestId || attempt.mergedFromGuestId === options.guestId)
        && !skip.has(attempt.id),
    );
}

/**
 * Propagate a guest→student merge to Supabase. Without this the reassigned
 * attempts live only in localStorage; the server assignment list still owns
 * them as the guest, so they silently vanish from the student's dashboard and
 * history on the (authoritative) server path. Re-upsert each reassigned attempt
 * under the new owner; failures are queued for the SyncFlusher retry. Returns
 * the number successfully re-synced.
 */
export async function syncMergedGuestAttempts(
    studentId: string,
    options: { guestId?: string; skipAttemptIds?: string[] } = {},
): Promise<number> {
    if (!isSupabaseConfigured()) return 0;
    const reassigned = selectMergedGuestAttempts(readLocalAttempts(), studentId, options);
    let synced = 0;
    for (const attempt of reassigned) {
        try {
            await upsertRemoteAttempt(attempt);
            clearAttemptPendingSync(attempt.id);
            synced += 1;
        } catch {
            // Remember the failure so the online/visibility flush retries it.
            queueAttemptPendingSync(attempt.id);
        }
    }
    return synced;
}

/**
 * Retry remote upserts for attempts whose last save failed remotely. Covers
 * the common student path (submit → single review, no list load) via the
 * online/visibilitychange hooks in SyncFlusher. Returns how many are still pending.
 */
export async function flushPendingAttemptSync(): Promise<number> {
    const ids = readPendingAttemptSyncIds();
    if (ids.length === 0 || !isSupabaseConfigured()) return ids.length;
    const localAttempts = readLocalAttempts();
    const remaining: string[] = [];
    for (const id of ids) {
        const attempt = localAttempts.find(item => item.id === id);
        if (!attempt) continue; // deleted locally — nothing left to sync
        try {
            await upsertRemoteAttempt(attempt);
        } catch {
            remaining.push(id);
        }
    }
    writePendingAttemptSyncIds(remaining);
    return remaining.length;
}

export async function deleteExam(id: string): Promise<PersistenceResult> {
    const localExam = readLocalExam(id);
    const localAttempts = readLocalAttempts().filter(attempt => attempt.examId === id);
    const localDraftPayloads = readLocalSolveDraftPayloadsForExam(id);
    const refsToDelete = storedDataRefsForExamDeletion(localExam, localAttempts, localDraftPayloads);
    const localSaved = await deleteLocalExam(id);
    if (localSaved) await deleteStoredDataRefs(refsToDelete);
    if (!isSupabaseConfigured()) return { localSaved, remoteSaved: false };

    try {
        await deleteRemoteExam(id);
        clearLocalExamDeleted(id);
        return { localSaved, remoteSaved: true };
    } catch (error) {
        return { localSaved, remoteSaved: false, remoteError: errorMessage(error) };
    }
}
