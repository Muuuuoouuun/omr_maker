import type { Attempt, Exam } from "@/types/omr";
import type { SolvableExam } from "@/lib/examSolvePayload";
import { studentAttemptSummaryFromAttempt, type StudentAssignmentPreview, type StudentAttemptSummary } from "@/lib/studentExamContract";
import type { SubmitAttemptInput } from "@/lib/studentExamCore";
import type { SubmissionReceiptStatus } from "@/lib/studentAttemptReceipt";
import { INITIAL_CAPACITY_EXCEEDED_ERROR } from "@/lib/initialOperationsPolicy";
import { resolveAssignmentLifecycle } from "@/lib/assignmentLifecycle";

/**
 * Client-side wrapper over the student exam server actions.
 *
 * Policy: the server boundary is the primary path (answer-less exam payload,
 * server grading, ownership-scoped reads). The local path is a *fallback only*,
 * and it is restricted to data already on the device — it must never fetch the
 * full exam (with answers) from Supabase, otherwise clearing the session cookie
 * would become an answer-key oracle.
 *
 * Fallback triggers:
 * - `degraded_local` — server has no Supabase config (dev / self-hosted local).
 * - `not_found`      — exam/attempt exists only on this device (offline-created,
 *                      e2e-seeded, or never synced).
 * - thrown error     — network failure (offline PWA solving a cached exam).
 */

export type SolveAccessStatus =
    | "ok"
    | "unauthenticated"
    | "pin_required"
    | "pin_rate_limited"
    | "login_required"
    | "group_denied"
    | "not_started"
    | "ended"
    | "archived"
    | "not_found"
    | "error";

export type ExamSource = "server" | "local";

export interface LoadExamClientResult {
    status: SolveAccessStatus;
    exam?: Exam | SolvableExam;
    source: ExamSource;
}

export interface SubmitClientResult {
    status: SolveAccessStatus | "denied";
    attempt?: Attempt;
    source: ExamSource;
    receiptStatus?: SubmissionReceiptStatus;
}

export interface ListAttemptsClientResult {
    status: "ok" | "unauthenticated" | "guest_needs_invite" | "error";
    attempts: StudentAttemptSummary[];
    exams?: StudentAssignmentPreview[];
    /** Exact authoritative clock used by the gateway to classify these rows. */
    serverNow?: string;
    serverClock?: {
        serverNow: string;
        requestStartedMonotonicMs: number;
        receivedMonotonicMs: number;
    };
    source: ExamSource;
    /** True only when local rows replace a failed remote read, not intentional local-only mode. */
    remoteFailed?: boolean;
    error?: typeof INITIAL_CAPACITY_EXCEEDED_ERROR;
}

export interface LoadAttemptClientResult {
    status: "ok" | "denied" | "error";
    attempt?: Attempt;
    source: ExamSource;
}

interface ServerLoadResponse {
    status: string;
    exam?: SolvableExam;
}

interface ServerSubmitResponse {
    status: string;
    attempt?: Attempt;
}

const LOAD_STATUSES: SolveAccessStatus[] = [
    "ok", "unauthenticated", "pin_required", "pin_rate_limited", "login_required",
    "group_denied", "not_started", "ended", "archived", "not_found", "error",
];

function asLoadStatus(status: string): SolveAccessStatus {
    return (LOAD_STATUSES as string[]).includes(status) ? status as SolveAccessStatus : "error";
}

function shouldFallBackToLocal(status: string): boolean {
    return status === "degraded_local" || status === "not_found";
}

export async function loadExamForSolvingClient(
    examId: string,
    pin: string | undefined,
    deps: {
        server: (examId: string, pin?: string) => Promise<ServerLoadResponse>;
        /** Local-only read (no remote fetch) — e.g. omrPersistence.readLocalExam. */
        readLocalExam: (examId: string) => Exam | null;
        /** Client-side access evaluation for the local path. Returns a load status. */
        evaluateLocalAccess: (exam: Exam) => SolveAccessStatus;
    },
): Promise<LoadExamClientResult> {
    let serverStatus = "error";
    try {
        const res = await deps.server(examId, pin);
        serverStatus = res.status;
        if (!shouldFallBackToLocal(res.status)) {
            return { status: asLoadStatus(res.status), exam: res.exam, source: "server" };
        }
    } catch {
        serverStatus = "degraded_local";
    }

    const local = deps.readLocalExam(examId);
    if (!local) {
        return { status: serverStatus === "not_found" ? "not_found" : "error", source: "local" };
    }
    // The local exam still carries answers on-device (it always did); the page
    // gates access with the same client evaluation used before the server path.
    return { status: deps.evaluateLocalAccess(local), exam: local, source: "local" };
}

export async function submitAttemptClient(
    input: SubmitAttemptInput,
    pin: string | undefined,
    deps: {
        server: (input: SubmitAttemptInput, pin?: string) => Promise<ServerSubmitResponse>;
        /** Grades and persists locally (existing client path). Null on failure. */
        localFallback: (input: SubmitAttemptInput) => Promise<Attempt | null>;
        /**
         * Local grading needs the full exam (with answers) on this device. A
         * server-sourced solve session must NOT grade locally — the payload has
         * no answers, so every question would come back ungraded.
         */
        allowLocalFallback: boolean;
    },
): Promise<SubmitClientResult> {
    let serverStatus = "error";
    let retryableFailure = false;
    try {
        const res = await deps.server(input, pin);
        serverStatus = res.status;
        if (res.status === "ok" && res.attempt) {
            return { status: "ok", attempt: res.attempt, source: "server", receiptStatus: "confirmed" };
        }
        retryableFailure = res.status === "error";
        if (!shouldFallBackToLocal(res.status)) {
            if (!retryableFailure || !deps.allowLocalFallback) {
                return { status: asLoadStatus(res.status), source: "server" };
            }
        }
    } catch (error) {
        if (!deps.allowLocalFallback) throw error;
        serverStatus = "error";
        retryableFailure = true;
    }

    if (!deps.allowLocalFallback) {
        return { status: serverStatus === "not_found" ? "not_found" : "error", source: "server" };
    }
    const attempt = await deps.localFallback(input);
    return attempt
        ? {
            status: "ok",
            attempt,
            source: "local",
            receiptStatus: retryableFailure ? "pending" : "local_only",
        }
        : { status: "error", source: "local" };
}

export async function listMyAssignmentsClient(deps: {
    server: () => Promise<{
        status: string;
        attempts?: StudentAttemptSummary[];
        exams?: StudentAssignmentPreview[];
        serverNow?: string;
        error?: typeof INITIAL_CAPACITY_EXCEEDED_ERROR;
    }>;
    localFallback: () => Promise<Attempt[]>;
    monotonicNow?: () => number;
}): Promise<ListAttemptsClientResult> {
    let remoteFailed = false;
    const monotonicNow = deps.monotonicNow || (() => typeof performance !== "undefined" ? performance.now() : 0);
    const requestStartedMonotonicMs = monotonicNow();
    try {
        const res = await deps.server();
        const receivedMonotonicMs = monotonicNow();
        if (res.status === "guest_needs_invite") {
            return { status: "guest_needs_invite", source: "server", attempts: [] };
        }
        if (
            res.status === "ok"
            && res.attempts
            && resolveAssignmentLifecycle({ state: "open", now: res.serverNow }) !== "invalid"
        ) {
            return {
                status: "ok",
                attempts: res.attempts,
                exams: res.exams || [],
                source: "server",
                serverNow: res.serverNow,
                serverClock: {
                    serverNow: res.serverNow!,
                    requestStartedMonotonicMs,
                    receivedMonotonicMs,
                },
            };
        }
        if (res.status === "unauthenticated") {
            return { status: "unauthenticated", attempts: [], exams: [], source: "server" };
        }
        if (res.status === "error" && res.error === INITIAL_CAPACITY_EXCEEDED_ERROR) {
            return {
                status: "error",
                attempts: [],
                exams: [],
                source: "server",
                error: INITIAL_CAPACITY_EXCEEDED_ERROR,
            };
        }
        remoteFailed = res.status !== "degraded_local";
    } catch {
        remoteFailed = true;
        // fall through to local
    }
    try {
        return {
            status: "ok",
            attempts: (await deps.localFallback()).map(studentAttemptSummaryFromAttempt),
            source: "local",
            remoteFailed,
        };
    } catch {
        return { status: "error", attempts: [], source: "local" };
    }
}

export interface LoadReviewExamClientResult {
    status: "ok" | "error";
    exam?: Exam;
    source: ExamSource;
}

/**
 * Post-submit review exam: server-first (PIN/answer-key PDF withheld
 * server-side), falling back to the existing client exam load for degraded,
 * unsynced, or offline setups. An explicit server rejection never permits
 * reading the answer-bearing local copy.
 */
export async function loadReviewExamClient(
    attemptId: string,
    deps: {
        server: (attemptId: string) => Promise<{ status: string; exam?: unknown }>;
        localFallback: () => Promise<Exam | null>;
    },
): Promise<LoadReviewExamClientResult> {
    try {
        const res = await deps.server(attemptId);
        if (res.status === "ok" && res.exam) {
            return { status: "ok", exam: res.exam as Exam, source: "server" };
        }
        if (res.status === "denied" || res.status === "unauthenticated") {
            return { status: "error", source: "server" };
        }
    } catch {
        // fall through to local
    }
    try {
        const local = await deps.localFallback();
        if (local) return { status: "ok", exam: local, source: "local" };
    } catch {
        // fall through
    }
    return { status: "error", source: "local" };
}

export async function loadMyAttemptClient(
    attemptId: string,
    deps: {
        server: (attemptId: string) => Promise<{ status: string; attempt?: Attempt }>;
        /** Local-only read; the caller applies its own client-side ownership check. */
        localFallback: (attemptId: string) => Promise<Attempt | null>;
    },
): Promise<LoadAttemptClientResult> {
    try {
        const res = await deps.server(attemptId);
        if (res.status === "ok" && res.attempt) {
            return { status: "ok", attempt: res.attempt, source: "server" };
        }
        if (res.status === "denied" || res.status === "unauthenticated") {
            return { status: "denied", source: "server" };
        }
    } catch {
        // fall through to local
    }
    try {
        const local = await deps.localFallback(attemptId);
        if (local) return { status: "ok", attempt: local, source: "local" };
    } catch {
        // fall through
    }
    return { status: "error", source: "local" };
}
