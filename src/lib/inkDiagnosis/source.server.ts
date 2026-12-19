import "next/dist/compiled/server-only";

import { createHash } from "node:crypto";
import { cookies, headers } from "next/headers";
import {
    AI_ACTION_MAX_REQUESTS, AI_ACTION_WINDOW_MS, authorizeTeacherAiActionRequest, buildAiActionAccountRateLimitKey,
} from "@/lib/aiActionSecurity";
import { canonicalUtcTimestampMicrosecondKey } from "@/lib/canonicalCollectionContract";
import { buildCanonicalExamDefinitionManifest, hasCanonicalQuestionResultEvidenceAttestation } from "@/lib/canonicalQuestionResultManifest";
import { applyDurableRateLimit } from "@/lib/durableRateLimit";
import { canonicalQuestionIdFor } from "@/lib/questionBank";
import { withEvidenceCoordinates } from "@/lib/questionResultBuilder";
import {
    buildRemoteAssetObjectPath, isRemoteAssetStoredDataRef, isRemoteAssetUploadByteSizeAllowed,
    isSafeRemoteAssetScopeSegment, REMOTE_ASSET_BUCKET, type RemoteAssetStoredDataRef,
} from "@/lib/remoteAssetContract.server";
import { createStaffRemoteAssetSignedUrlWithGateway, type RemoteAssetSupabaseGatewayClient } from "@/lib/remoteAssetGateway.server";
import { isSameOriginServerActionRequest } from "@/lib/serverActionSecurity";
import { createSupabaseAdminClient, getSupabaseServerConfigFromEnv, type SupabaseServerConfig } from "@/lib/supabaseServerAdmin";
import { loadTeacherAttemptWithGateway, type TeacherAttemptGatewayClient } from "@/lib/teacherAttemptGateway";
import { loadTeacherExamWithGateway, type TeacherExamGatewayClient } from "@/lib/teacherExamGateway";
import { resolveAuthorizedTeacherSessionCookie, TEACHER_SERVER_SESSION_COOKIE } from "@/lib/teacherServerSession";
import { isProvisionedTeacherMemberRole, type ProvisionedTeacherMemberRole } from "@/lib/teacherSession";
import { workspaceContextFromTeacherSession, type WorkspaceContext } from "@/lib/workspaceContext";
import { questionAnswerMax, type Attempt, type PdfDrawings, type QuestionPdfRegion, type QuestionResult } from "@/types/omr";
import { hasPlanEntitlement } from "@/utils/plans";
import type { InkSubject } from "./coaching";
import { resolveInkSubject } from "./resolveSubject";
import { inkRegionsOverlap, isSafeInkRegion, resolveInkRegion } from "./geometry";
import { MAX_PROBLEM_PDF_BYTES } from "./limits";

interface InkDiagnosisAccess {
    accountId: string;
    organizationId: string;
    sessionGeneration: number;
    memberRole: ProvisionedTeacherMemberRole;
}

/** Request-local data for the server renderer. Never serialize to a client or send this object to a model. */
export interface InkDiagnosisSource extends InkDiagnosisAccess {
    status: "loaded";
    questionNumber: number;
    subject: InkSubject;
    sitting: "original" | "retake";
    answerType: "numeric" | "choice";
    correctAnswer: number;
    selectedAnswer: number | null;
    region: QuestionPdfRegion;
    /** Complete reading order, printed PDF only. Never extract student ink from these boxes. */
    passageRegions?: QuestionPdfRegion[];
    drawings: PdfDrawings;
    /** Only on explicit paired review. This never contains a student ID or an archive locator. */
    previous?: {
        region: QuestionPdfRegion;
        drawings: PdfDrawings;
        selectedAnswer: number | null;
        sitting: "original" | "retake";
    };
    loadProblemPdf: () => Promise<Uint8Array | null>;
}

type SourceFailure = {
    status: "invalid_request" | "unauthorized" | "forbidden" | "rate_limited" | "unavailable" | "no_evidence";
};
type Client = TeacherAttemptGatewayClient & TeacherExamGatewayClient & RemoteAssetSupabaseGatewayClient;

function readRequest(input: unknown) {
    if (!input || typeof input !== "object" || Array.isArray(input) || Reflect.ownKeys(input).length !== 2) return;
    const attemptId = Object.getOwnPropertyDescriptor(input, "attemptId")?.value;
    const questionId = Object.getOwnPropertyDescriptor(input, "questionId")?.value;
    if (typeof attemptId !== "string" || attemptId.trim() !== attemptId || !isSafeRemoteAssetScopeSegment(attemptId)
        || typeof questionId !== "number" || !Number.isSafeInteger(questionId) || questionId < 1) return;
    return { attemptId, questionId };
}

async function authorize(consume: boolean): Promise<
    { status: "authorized"; access: InkDiagnosisAccess; context: WorkspaceContext } | SourceFailure
> {
    const request = await headers();
    if (!request.get("origin") || !isSameOriginServerActionRequest(request)) return { status: "unauthorized" };
    const cookie = (await cookies()).get(TEACHER_SERVER_SESSION_COOKIE)?.value;
    if (consume) {
        const gate = authorizeTeacherAiActionRequest(request, cookie);
        if (!gate.allowed) return { status: gate.retryAfterMs ? "rate_limited" : "unauthorized" };
    }
    // The provisioned account RPC resolves current membership, session generation and
    // effective workspace plan together. The plan in the signed cookie is not enough.
    const session = await resolveAuthorizedTeacherSessionCookie(cookie);
    if (!session || session.sessionAuthority !== "account") return { status: "unauthorized" };
    const context = workspaceContextFromTeacherSession(session);
    const { accountId, accountSessionGeneration, organizationId, memberRole } = context;
    if (!accountId || !accountSessionGeneration || context.actorUserId !== accountId
        || organizationId !== session.organizationId || !isProvisionedTeacherMemberRole(memberRole)
        || !hasPlanEntitlement(session.plan, "solutionTracking")
        || !hasPlanEntitlement(session.plan, "handwritingArchive")) return { status: "forbidden" };
    if (consume) {
        const limit = await applyDurableRateLimit({
            namespace: "ai-ink-diagnosis",
            subject: buildAiActionAccountRateLimitKey(accountId),
            operation: "consume",
            policy: { limit: AI_ACTION_MAX_REQUESTS, windowMs: AI_ACTION_WINDOW_MS },
        });
        if (!limit.allowed) return { status: limit.reason === "unavailable" ? "unavailable" : "rate_limited" };
    }
    return {
        status: "authorized", context,
        access: { accountId, organizationId, memberRole, sessionGeneration: accountSessionGeneration },
    };
}

/** Check again before releasing a potentially slow provider response, without consuming a second admission. */
export async function recheckInkDiagnosisAccess(expected: InkDiagnosisAccess): Promise<boolean> {
    try {
        const result = await authorize(false);
        return result.status === "authorized" && result.access.organizationId === expected.organizationId
            && result.access.accountId === expected.accountId && result.access.memberRole === expected.memberRole
            && result.access.sessionGeneration === expected.sessionGeneration;
    } catch {
        return false;
    }
}

function sameBox(a?: QuestionPdfRegion, b?: QuestionPdfRegion) {
    return a === b || !!a && !!b && a.page === b.page && a.x === b.x && a.y === b.y
        && a.width === b.width && a.height === b.height;
}

function sameGroup(a?: QuestionPdfRegion[], b?: QuestionPdfRegion[]) {
    return a === b || Array.isArray(a) && Array.isArray(b) && a.length === b.length
        && a.every((box, i) => sameBox(box, b[i]));
}

function sameLayout(a: QuestionResult, b: Pick<QuestionResult, "pdfRegion" | "pdfLocation" | "passagePdfRegions">) {
    return a.pdfLocation?.page === b.pdfLocation?.page && a.pdfLocation?.x === b.pdfLocation?.x
        && a.pdfLocation?.y === b.pdfLocation?.y && sameBox(a.pdfRegion, b.pdfRegion)
        && sameGroup(a.passagePdfRegions, b.passagePdfRegions);
}

function precedes(a: QuestionPdfRegion, b: QuestionPdfRegion) {
    // The saved order must already be page, then left-to-right column, then top-to-bottom.
    return a.page < b.page || a.page === b.page && (a.x + a.width <= b.x
        || a.x < b.x + b.width && a.y + a.height <= b.y);
}

/** Geometry only. The caller supplies a complete original submission, never a partial retake. */
export function resolvePrintedPassageRegions(row: QuestionResult, rows: readonly QuestionResult[]): QuestionPdfRegion[] | undefined {
    const passages = row.passagePdfRegions;
    if (!rows.includes(row) || row.retakeSourceAttemptId || !Array.isArray(passages)
        || !passages.length || passages.length > 3) return;
    const region = resolveInkRegion(row, rows);
    if (!region) return;
    const ordered: QuestionPdfRegion[] = [];
    for (const box of passages) {
        if (!isSafeInkRegion(box) || box.x + box.width > 1 || box.y + box.height > 1
            || !precedes(box, region) || ordered.some(previous => !precedes(previous, box))) return;
        const { page, x, y, width, height } = box;
        ordered.push({ page, x, y, width, height });
    }
    for (const peer of rows) {
        const peerPage = peer.pdfRegion?.page ?? peer.pdfLocation?.page ?? peer.pdfPage;
        if (!peerPage || !Number.isSafeInteger(peerPage) || peerPage < 1 || peerPage > 2000
            || peer.retakeSourceAttemptId || (peer.pdfPage !== undefined && peer.pdfPage !== peerPage)
            || (peer.pdfLocation && peer.pdfLocation.page !== peerPage)) return;
        if (ordered.some(box => box.page === peerPage)) {
            const bounds = peer === row ? region : resolveInkRegion(peer, rows);
            if (!bounds || ordered.some(box => inkRegionsOverlap(box, bounds))) return;
        }
        // Only an exact repetition of the entire group is a shared passage.
        if (!peer.passagePdfRegions || sameGroup(ordered, peer.passagePdfRegions)) continue;
        if (!Array.isArray(peer.passagePdfRegions)) return;
        for (const other of peer.passagePdfRegions) {
            if (!isSafeInkRegion(other) || ordered.some(box => inkRegionsOverlap(box, other))) return;
        }
    }
    return ordered;
}

function submittedQuestion(attempt: Attempt, questionId: number) {
    const rows = attempt.questionResults;
    if (attempt.status !== "completed" || attempt.questionResultsSource || !rows
        || !hasCanonicalQuestionResultEvidenceAttestation(attempt, rows)
        || (attempt.retake && !attempt.retake.questionIds.includes(questionId))) return;
    const row = rows.find(candidate => candidate.questionId === questionId);
    if (!row || row.attemptId !== attempt.id || row.examId !== attempt.examId || row.organizationId !== attempt.organizationId
        || row.studentId !== attempt.studentId || row.studentProfileId !== attempt.studentProfileId
        || row.assignmentId !== attempt.assignmentId || row.assignmentRevision !== attempt.assignmentRevision
        || row.retakeSourceAttemptId !== attempt.retake?.sourceAttemptId || row.retakeMode !== attempt.retake?.mode
        || (row.status !== "wrong" && row.status !== "unanswered" && !(row.status === "correct" && attempt.retake))
        || row.isCorrect !== (row.status === "correct") || row.isWrong !== (row.status === "wrong")
        || row.isUnanswered !== (row.status === "unanswered") || row.earnedScore !== (row.isCorrect ? row.score : 0)) return;
    const max = questionAnswerMax(row);
    const valid = (n?: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= max;
    if (!valid(row.correctAnswer) || row.selectedAnswer !== attempt.answers[questionId]
        || (row.status === "unanswered" ? row.selectedAnswer !== undefined
            : !valid(row.selectedAnswer) || (row.selectedAnswer === row.correctAnswer) !== row.isCorrect)) return;

    const region = resolveInkRegion(row, rows);
    if (!region) return;
    return { row, rows, region, correctAnswer: row.correctAnswer };
}

function validTransferSize(headers: Headers, ref: RemoteAssetStoredDataRef): boolean {
    const encoding = headers.get("content-encoding")?.trim().toLowerCase() ?? "identity";
    const identity = encoding === "identity";
    if (!identity && !["gzip", "br", "deflate"].includes(encoding)) return false;
    // Fetch streams decoded bytes. Content-Length describes the wire format.
    // With no declared length only an identity stream also bounds wire bytes.
    const length = headers.get("content-length");
    if (length === null) return identity;
    if (!/^\d+$/.test(length)) return false;
    const wireSize = Number(length);
    return isRemoteAssetUploadByteSizeAllowed(ref.kind, wireSize)
        && (ref.kind !== "problem_pdf" || wireSize <= MAX_PROBLEM_PDF_BYTES)
        && (!identity || wireSize === ref.size);
}

async function download(
    client: Client, config: SupabaseServerConfig, ref: RemoteAssetStoredDataRef,
    paperVersion?: string,
): Promise<Uint8Array | null> {
    const mime = ref.kind === "attempt_handwriting" ? "application/json" : "application/pdf";
    if (ref.mimeType !== mime || !isRemoteAssetUploadByteSizeAllowed(ref.kind, ref.size)) return null;
    const scope = {
        organizationId: ref.organizationId, assetId: ref.key, kind: ref.kind,
        examId: ref.examId, attemptId: ref.attemptId,
    };
    const expectedPath = buildRemoteAssetObjectPath(scope);
    if (!expectedPath) return null;
    const signed = await createStaffRemoteAssetSignedUrlWithGateway(client, { ...scope, expiresIn: 60 });
    if (signed.status !== "signed") return null;
    const { asset } = signed;
    if (asset.id !== ref.key || asset.organizationId !== ref.organizationId || asset.objectPath !== expectedPath
        || asset.byteSize !== ref.size || asset.mimeType !== mime || asset.bucket !== REMOTE_ASSET_BUCKET) return null;
    // A replacement at the same storage path must not be used with older question geometry.
    if (paperVersion && (asset.updatedAt || asset.createdAt)) {
        const version = canonicalUtcTimestampMicrosecondKey(asset.updatedAt || asset.createdAt);
        if (!version || version > paperVersion) return null;
    }

    const url = new URL(signed.signedUrl);
    const expected = new URL(`storage/v1/object/sign/${REMOTE_ASSET_BUCKET}/${expectedPath}`, config.url.replace(/\/?$/, "/"));
    if (url.origin !== expected.origin || url.pathname !== expected.pathname || url.username || url.password
        || !url.searchParams.get("token")) return null;
    const response = await fetch(url, {
        headers: { "accept-encoding": "identity" },
        redirect: "error", cache: "no-store", signal: AbortSignal.timeout(config.backendTimeoutMs),
    });
    const reader = response.body?.getReader();
    if (!reader) return null;
    try {
        if (response.status !== 200 || !validTransferSize(response.headers, ref)) return null;
        const bytes = new Uint8Array(asset.byteSize);
        let offset = 0;
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (offset + value.byteLength > bytes.length) return null;
            bytes.set(value, offset);
            offset += value.byteLength;
        }
        if (offset !== asset.byteSize || createHash("sha256").update(bytes).digest("hex") !== asset.sha256Hex) return null;
        return bytes;
    } finally {
        void reader.cancel().catch(() => undefined);
    }
}

function archivedInkRef(attempt: Attempt, organizationId: string) {
    const nested = attempt.handwriting?.strokesRef;
    const ref = attempt.drawingsRef ?? nested;
    if (attempt.handwritingArchived !== true || attempt.organizationId !== organizationId
        || !isRemoteAssetStoredDataRef(ref) || ref.kind !== "attempt_handwriting"
        || ref.organizationId !== organizationId || ref.attemptId !== attempt.id
        || (nested && (nested.key !== ref.key || nested.store !== ref.store || nested.kind !== ref.kind
            || nested.organizationId !== organizationId || nested.attemptId !== attempt.id))) return;
    return ref;
}

async function readArchivePage(
    client: Client, config: SupabaseServerConfig, ref: RemoteAssetStoredDataRef, page: number,
): Promise<{ status: "loaded"; drawings: PdfDrawings } | { status: "no_evidence" | "unavailable" }> {
    try {
        const bytes = await download(client, config, ref);
        if (!bytes) return { status: "unavailable" };
        const archive: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
        const paths = archive && typeof archive === "object" && !Array.isArray(archive)
            ? (archive as Record<number, unknown>)[page] : null;
        if (!Array.isArray(paths) || !paths.length || !paths.every(path => typeof path === "string")) {
            return { status: "no_evidence" };
        }
        return { status: "loaded", drawings: { [page]: paths } };
    } catch {
        return { status: "unavailable" };
    }
}

async function problemPaper(client: Client, context: WorkspaceContext, row: QuestionResult, startedAt: string) {
    try {
        const loaded = await loadTeacherExamWithGateway(client, row.examId, context);
        if (loaded.status !== "loaded") return null;
        const { exam } = loaded;
        const ref = exam.pdfDataRef;
        const edited = canonicalUtcTimestampMicrosecondKey(exam.updatedAt);
        const started = canonicalUtcTimestampMicrosecondKey(startedAt);
        // A teacher may have replaced a PDF after this attempt. In that case retain
        // the original ink and answer evidence but omit the current exam document.
        if (exam.id !== row.examId || exam.organizationId !== context.organizationId
            || !edited || !started || edited > started
            || !isRemoteAssetStoredDataRef(ref) || ref.kind !== "problem_pdf" || ref.size > MAX_PROBLEM_PDF_BYTES
            || ref.examId !== row.examId || ref.organizationId !== context.organizationId) return null;
        const question = exam.questions.find(item => item.id === row.questionId);
        if (!question || question.number !== row.questionNumber || question.answer !== row.correctAnswer
            || question.answerType !== row.answerType
            || questionAnswerMax(question) < Math.max(row.selectedAnswer ?? 0, row.correctAnswer ?? 0)) return null;
        return { exam, edited, ref };
    } catch {
        return null;
    }
}

type ReadPaper = () => ReturnType<typeof problemPaper>;

async function problemPdf(client: Client, config: SupabaseServerConfig, readPaper: ReadPaper) {
    try {
        const paper = await readPaper();
        if (!paper) return null;
        const bytes = await download(client, config, paper.ref, paper.edited);
        return bytes && new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-" ? bytes : null;
    } catch {
        return null;
    }
}

function hasStudentProfile(attempt: Attempt) {
    return (attempt.identityType === "registered" || attempt.identityType === "temporary")
        && !attempt.guestId && !!attempt.studentId?.trim() && !attempt.studentId.startsWith("guest:")
        && attempt.studentProfileId === attempt.studentId;
}

function officialRetake(attempt: Attempt) {
    const retake = attempt.retake;
    const rows = attempt.questionResults;
    if (!retake || retake.mode !== "wrong" || !rows || !Array.isArray(retake.questionIds)
        || !isSafeRemoteAssetScopeSegment(retake.sourceAttemptId) || retake.sourceAttemptId.trim() !== retake.sourceAttemptId
        || retake.sourceAttemptId === attempt.id || !canonicalUtcTimestampMicrosecondKey(retake.createdAt)) return;
    const ids = new Set(retake.questionIds);
    if (retake.questionIds.length !== rows.length || ids.size !== rows.length
        || rows.some(peer => !ids.has(peer.questionId) || peer.retakeSourceAttemptId !== retake.sourceAttemptId
            || peer.retakeMode !== retake.mode)) return;
    return { ids, sourceId: retake.sourceAttemptId };
}

async function previousMiss(
    client: Client, context: WorkspaceContext, attempt: Attempt, row: QuestionResult, region: QuestionPdfRegion,
) {
    try {
        const retake = officialRetake(attempt);
        if (!retake || !attempt.studentId?.trim()
            || row.canonicalQuestionId !== canonicalQuestionIdFor(attempt.examId, row.questionId)) return;
        // Only read the immediately preceding grade. Never follow a chain of archives.
        const loaded = await loadTeacherAttemptWithGateway(client, retake.sourceId, context);
        if (loaded.status !== "loaded") return;
        const original = loaded.attempt;
        if (original.id !== retake.sourceId || (original.retake && (!officialRetake(original)
            || original.retake.sourceAttemptId === attempt.id))
            || original.organizationId !== context.organizationId || original.examId !== attempt.examId
            || original.studentId !== attempt.studentId || original.studentProfileId !== attempt.studentProfileId
            || original.guestId !== attempt.guestId || original.identityType !== attempt.identityType) return;
        const previous = submittedQuestion(original, row.questionId);
        if (!previous || previous.row.status === "correct" || !sameBox(previous.region, region)) return;
        const { row: source, rows } = previous;
        // Official tickets include every wrong and unanswered question from that sitting.
        const eligible = rows.filter(peer => peer.status === "wrong" || peer.status === "unanswered");
        if (eligible.length !== retake.ids.size || eligible.some(peer => !retake.ids.has(peer.questionId))
            || source.questionNumber !== row.questionNumber || source.canonicalQuestionId !== row.canonicalQuestionId
            || source.correctAnswer !== row.correctAnswer || source.answerType !== row.answerType || source.score !== row.score
            || resolveInkSubject(source, original.examTitle) !== resolveInkSubject(row, attempt.examTitle)
            || !sameLayout(source, row)) return;

        const first = canonicalUtcTimestampMicrosecondKey(original.startedAt);
        const finished = canonicalUtcTimestampMicrosecondKey(original.finishedAt);
        const next = canonicalUtcTimestampMicrosecondKey(attempt.startedAt);
        if (!first || !finished || !next || finished < first || finished > next) return;
        return { original, source, rows, first, region: previous.region };
    } catch {
        return;
    }
}

async function retakePassages(attempt: Attempt, previous: ReturnType<typeof previousMiss>, readPaper: ReadPaper) {
    try {
        const [proof, paper] = await Promise.all([previous, readPaper()]);
        if (!proof || !paper) return;
        const { original, source, rows, first } = proof;
        if (original.retake || original.assignmentId !== attempt.assignmentId
            || original.assignmentRevision !== attempt.assignmentRevision) return;
        const assetVersion = canonicalUtcTimestampMicrosecondKey(paper.ref.updatedAt);
        if (paper.edited > first
            || (paper.ref.updatedAt !== undefined && (!assetVersion || assetVersion > first))) return;

        // The full definition, including omitted neighbors, must still be the original paper.
        const manifest = buildCanonicalExamDefinitionManifest(paper.exam);
        if (manifest.questionResultsDefinitionManifestHash !== original.questionResultsDefinitionManifestHash
            || manifest.questionResultsQuestionCount !== rows.length) return;
        const printed = new Map(paper.exam.questions.map(question => [question.id, withEvidenceCoordinates(question)]));
        for (const peer of rows) {
            const question = printed.get(peer.questionId);
            if (!question || peer.attemptId !== original.id || peer.examId !== original.examId
                || peer.organizationId !== original.organizationId || peer.studentId !== original.studentId
                || !sameLayout(peer, question)) return;
        }
        return resolvePrintedPassageRegions(source, rows);
    } catch {
        // Original context is optional. A failed comparison must not discard the current answer and ink.
        return;
    }
}

/** Read only the submitted grade and its immediate parent when applicable.
 * Looking up returned feedback never consumes AI admissions or downloads archives. */
export async function loadInkFocusTarget(input: unknown, subject: InkSubject) {
    const request = readRequest(input);
    if (!request) return;
    const auth = await authorize(false);
    if (auth.status !== "authorized") return;
    const config = getSupabaseServerConfigFromEnv();
    if (!config) return;
    const client = createSupabaseAdminClient(config) as unknown as Client;
    const loaded = await loadTeacherAttemptWithGateway(client, request.attemptId, auth.context);
    if (loaded.status !== "loaded") return;
    const { attempt } = loaded;
    const startedAt = canonicalUtcTimestampMicrosecondKey(attempt.startedAt);
    if (attempt.id !== request.attemptId || attempt.organizationId !== auth.access.organizationId
        || attempt.identityType !== "registered" || !attempt.studentProfileId || !hasStudentProfile(attempt)
        || /^guest:/i.test(attempt.studentProfileId) || !attempt.examId?.trim()
        || !startedAt || startedAt > canonicalUtcTimestampMicrosecondKey(attempt.finishedAt)) return;
    const target = submittedQuestion(attempt, request.questionId);
    if (!target || target.row.canonicalQuestionId !== canonicalQuestionIdFor(attempt.examId, request.questionId)
        || resolveInkSubject(target.row, attempt.examTitle) !== subject
        || (attempt.retake && !await previousMiss(client, auth.context, attempt, target.row, target.region))) return;
    return {
        client, access: auth.access, studentProfileId: attempt.studentProfileId,
        attemptId: attempt.id, examId: attempt.examId, startedAt,
    };
}

export async function loadInkDiagnosisSource(
    input: unknown, includeProblem = true, includePrevious = false,
): Promise<InkDiagnosisSource | SourceFailure> {
    try {
        const request = readRequest(input);
        if (!request || typeof includeProblem !== "boolean" || typeof includePrevious !== "boolean") {
            return { status: "invalid_request" };
        }
        const auth = await authorize(true);
        if (auth.status !== "authorized") return auth;
        const config = getSupabaseServerConfigFromEnv();
        if (!config) return { status: "unavailable" };
        const client = createSupabaseAdminClient(config) as unknown as Client;
        const loaded = await loadTeacherAttemptWithGateway(client, request.attemptId, auth.context);
        if (loaded.status !== "loaded") return { status: loaded.status === "not_found" ? "no_evidence" : "unavailable" };
        const { attempt } = loaded;
        const ref = archivedInkRef(attempt, auth.access.organizationId);
        if (attempt.id !== request.attemptId || !ref || (includePrevious && (!attempt.retake || !hasStudentProfile(attempt)))) {
            return { status: "no_evidence" };
        }
        const target = submittedQuestion(attempt, request.questionId);
        if (!target) return { status: "no_evidence" };
        const { row, rows, region, correctAnswer } = target;
        const subject = resolveInkSubject(row, attempt.examTitle);
        const wantsPassages = includeProblem && (subject === "korean" || subject === "english")
            && !!row.passagePdfRegions?.length && row.passagePdfRegions.length <= 3;
        const previous = attempt.retake && (includePrevious || row.isCorrect || wantsPassages)
            ? previousMiss(client, auth.context, attempt, row, region) : undefined;
        const proof = row.isCorrect || includePrevious ? await previous : undefined;
        if (row.isCorrect && !proof) return { status: "no_evidence" };
        const previousRef = includePrevious && proof && hasStudentProfile(proof.original)
            ? archivedInkRef(proof.original, auth.access.organizationId) : undefined;
        if (includePrevious && (!previousRef || previousRef.key === ref.key)) return { status: "no_evidence" };

        const [current, earlier] = await Promise.all([
            readArchivePage(client, config, ref, region.page),
            previousRef && proof ? readArchivePage(client, config, previousRef, proof.region.page) : undefined,
        ]);
        if (current.status !== "loaded") return current;
        let pair: InkDiagnosisSource["previous"];
        if (includePrevious) {
            if (!proof || earlier?.status !== "loaded") return { status: "no_evidence" };
            pair = {
                region: proof.region, drawings: earlier.drawings, selectedAnswer: proof.source.selectedAnswer ?? null,
                sitting: proof.original.retake ? "retake" : "original",
            };
        }
        let paper: ReturnType<typeof problemPaper> | undefined;
        const readPaper = () => paper ??= problemPaper(client, auth.context, row, attempt.startedAt);
        let passageRegions: QuestionPdfRegion[] | undefined;
        if (wantsPassages) {
            passageRegions = previous
                ? await retakePassages(attempt, previous, readPaper)
                : resolvePrintedPassageRegions(row, rows);
        }
        return {
            status: "loaded", ...auth.access, region, drawings: current.drawings,
            ...(pair ? { previous: pair } : {}),
            ...(passageRegions ? { passageRegions } : {}),
            subject,
            sitting: attempt.retake ? "retake" : "original",
            questionNumber: row.questionNumber, answerType: row.answerType ?? "choice",
            correctAnswer, selectedAnswer: row.selectedAnswer ?? null,
            loadProblemPdf: () => includeProblem ? problemPdf(client, config, readPaper) : Promise.resolve(null),
        };
    } catch {
        return { status: "unavailable" };
    }
}
