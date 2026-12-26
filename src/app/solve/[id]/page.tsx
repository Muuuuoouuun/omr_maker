"use client";

import { recordSolutionEvent, validSolutionEvents } from "@/lib/solutionEvents";
import NumericAnswer from "@/components/NumericAnswer";
import { useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import BrandLogo from "@/components/BrandLogo";
import OMRCardView from "@/components/OMRCardView";
import ThemeToggle from "@/components/ThemeToggle";
import dynamic from "next/dynamic";
import { toast } from "@/components/Toast";
import PdfPaneBoundary, { PdfPaneErrorCard } from "@/components/PdfPaneBoundary";
import { AlertTriangle, Clock, LoaderCircle, PanelRightClose, PanelRightOpen, PenLine, RotateCcw, Save, WifiOff } from "lucide-react";
import StatusPill from "@/components/dashboard/StatusPill";
import noPdfLayout from "./noPdfLayout.module.css";
import { deleteStoredData, storedDataUrlToFile, saveJsonRecord, loadJsonRecord } from "@/utils/blobStore";
import { resolveDraftDrawings } from "@/lib/draftRecovery";
import { saveChangedDraftDrawings } from "@/lib/solveDraftDrawings";
import { verifyTeacherPassword } from "@/app/actions/auth";
import { loadExamForSolving, submitAttempt } from "@/app/actions/studentExam";
import { openStudentExam, previewStudentExam } from "@/app/actions/studentAttempt";
import {
    checkpointDurableStudentAttemptSession,
    heartbeatDurableStudentAttemptSession,
    openDurableStudentAttemptSession,
    resolveLegacyDurableStudentAttemptSessionScope,
    submitDurableStudentAttemptSession,
    takeoverDurableStudentAttemptSession,
} from "@/app/actions/studentAttemptSession";
import { uploadStudentAttemptHandwriting } from "@/app/actions/remoteAssets";
import { clearStudentServerSession, issueGuestSession, validateStudentSession } from "@/app/actions/studentSession";
import { consumeSolveEntryIntent, hasSolveEntryIntent } from "@/lib/solveEntryIntent";
import { DEFAULT_GUEST_NAME, displayStudentName } from "@/lib/guestIdentity";
import { buildStudentLoginHref as buildStudentReturnLoginHref } from "@/lib/studentRedirect";
import { clearStudentReturnHint, refreshStudentReturnHint } from "@/lib/studentReturnHint";
import { hasTeacherSession, saveTeacherSessionSnapshot, saveTeacherSessionWithIdentity } from "@/lib/teacherSession";
import { shouldOfferStudentPdfOpen, shouldOfferTeacherPreview } from "@/lib/solveToolsVisibility";
import { solveSaveStatusChip, type SolveDraftSaveState } from "@/lib/solveSaveStatus";
import { readNetworkOnline, useNetworkStatus } from "@/lib/useNetworkStatus";
import { attemptBelongsToSession, clearSession, getOrCreateGuestId, getSession, getStudentSessionGeneration, getStudentSharedIdentityEpoch, guestLoginIdFor, saveSession, STORAGE_KEYS, STUDENT_SESSION_CHANGED_EVENT, STUDENT_SESSION_KEY, STUDENT_SHARED_IDENTITY_EPOCH_KEY, type StudentSession } from "@/utils/storage";
import { canArchiveHandwriting, getPlanLabel } from "@/utils/plans";
import { loadExam as loadPersistedExam, readLocalAttempts, readLocalExam, saveLocalAttempt, saveLocalExam, saveLocalServerConfirmedAttempt } from "@/lib/omrPersistence";
import { buildQuestionResults } from "@/lib/questionResultBuilder";
import { summarizeQuestionDrawings } from "@/lib/handwritingAnalytics";
import { evaluateExamAccess, examRequiresPin, normalizeExamPin, verifyExamPin, type ExamAccessDecision } from "@/lib/examAccess";
import {
    loadExamForSolvingClient,
    submitAttemptClient,
    type ExamSource,
    type SolveAccessStatus,
} from "@/lib/studentExamClient";
import type { SubmitAttemptInput } from "@/lib/studentExamCore";
import { remainingSecondsWithinWindow } from "@/lib/studentExamCore";
import { findMissingRequiredSubQuestions, requiredSubQuestionProgress, sanitizeSubQuestionAnswersForQuestions } from "@/lib/subQuestions";
import { focusMissingSubQuestionInput } from "@/lib/studentSubQuestionFocus";
import { stripTeacherOnlySubQuestionFields, type SolvableExam } from "@/lib/examSolvePayload";
import {
    SOLVE_CLASS_CODE_PARAM,
    buildStudentExamLoginHref as buildOpaqueStudentExamLoginHref,
} from "@/lib/examLinks";
import {
    captureExamEntryInviteFragment,
    readExamEntryInviteHandoff,
} from "@/lib/examEntryInviteHandoff";
import { readRosterGroups } from "@/lib/rosterStorage";
import { recallSolvePdf, rememberSolvePdf } from "@/lib/solvePdfCache";
import { clientExamFromStudentExamPreview, clientExamFromStudentSolveExam } from "@/lib/studentExamContract";
import {
    buildLegacyStudentDraftRecoveryExport,
    isCurrentLegacyStudentDraftRecovery,
    migrateLegacyStudentDraftStorage,
    studentAssignmentDraftStorageKey,
} from "@/lib/studentAssignmentClassification";
import {
    localResultCacheFromServerReceipt,
    persistSubmissionReceipt,
} from "@/lib/studentAttemptReceipt";
import {
    persistStudentSubmissionDisposition,
    shouldBlockSubmissionCompletion,
    type StudentSubmissionDurabilityResult,
} from "@/lib/studentSubmissionDurability";
import {
    beginAwaySession,
    finishAwaySession,
    flushAwaySession,
    type AwaySession,
} from "@/lib/examAwayTracker";
import {
    OFFLINE_SOLVE_BANNER_COPY,
    SUBMISSION_DELAY_NOTICE_MS,
    studentReviewHref,
    runSubmissionWithConfirmationRetry,
    submissionCompletionNotice,
    submissionProgressCopy,
    withSubmissionTimeout,
    type SubmitProgressPhase,
} from "@/lib/submissionProgress";
import {
    remainingAttemptSeconds,
    type StudentAttemptSessionState,
} from "@/lib/studentAttemptSessionContract";
import {
    buildStudentAttemptProgressPayload,
    handwritingCheckpointDrawings,
    STUDENT_ATTEMPT_HANDWRITING_CHECKPOINT_MS,
} from "@/lib/studentAttemptHandwritingCheckpoint";
import {
    leaseRenewedAtAfterSyncResult,
    shouldDeferHeartbeatForCheckpoint,
    shouldSendStudentAttemptHeartbeat,
    studentAttemptSyncDelayMs,
} from "@/lib/studentAttemptSyncSchedule";
import {
    clearDurableAttemptResumeCredential,
    durableAttemptResumeKey,
    readDurableAttemptResumeCredential,
    writeDurableAttemptResumeCredential,
} from "@/lib/studentAttemptLeaseStorage";
import { observeLatestAttemptSession, takeoverRequestFromLatestSession } from "@/lib/studentAttemptConflictRecovery";
import {
    SECURE_SUBMISSION_OUTBOX_EVENT,
    queueSecureSubmission,
    readSecureSubmission,
    recoverIncompleteSecureSubmissionForEditing,
    replaySecureSubmissionsForOwner,
    retryBlockedSecureSubmission,
    secureSubmissionOwnerFingerprint,
} from "@/lib/studentSecureSubmissionOutbox";
import {
    HANDWRITING_UPLOAD_MAX_BYTES,
    clearHandwritingUploadRecovery,
    fingerprintHandwritingUploadOwner,
    handwritingUploadSourceKey,
    persistHandwritingUploadRecovery,
    runHandwritingUploadRecovery,
    shouldDeleteHandwritingUploadRecovery,
    updateHandwritingUploadRecovery,
    type HandwritingUploadRecoveryManifest,
} from "@/lib/studentHandwritingUploadRecovery";

const PDFViewer = dynamic(() => import("@/components/PDFViewer"), { ssr: false });
import { DEFAULT_CHOICE_COUNT, gradeAttempt, questionChoiceCount, withOriginalWeights } from "@/types/omr";
import type {
    Attempt,
    Exam,
    FocusLossEvent,
    PdfDrawings,
    PlanKey,
    Question,
    QuestionTiming,
    RetakeMetadata,
    StoredDataRef,
    SubQuestionAnswers,
} from "@/types/omr";

const AUTOSAVE_INTERVAL_MS = 3000;
const OMR_PANEL_STORAGE_PREFIX = "omr_solve_panel";

interface SolveDraft {
    timings?: Record<number, QuestionTimingDraft>;
    timingSessionId?: string;
    scopeBinding: string;
    answers: Record<number, number>;
    subQuestionAnswers?: SubQuestionAnswers;
    /** Legacy inline drawings. New drafts store large handwriting payloads in IndexedDB. */
    drawings?: PdfDrawings;
    drawingsRef?: StoredDataRef;
    timeRemaining: number | null;
    startedAt: string;
    submissionId: string;
    savedAt: string;
}

function createSubmissionId(): string {
    const cryptoObject = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
    if (cryptoObject?.randomUUID) return cryptoObject.randomUUID();
    const bytes = new Uint8Array(16);
    if (cryptoObject?.getRandomValues) cryptoObject.getRandomValues(bytes);
    else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function validSubmissionId(value: unknown): value is string {
    return typeof value === "string"
        && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

interface QuestionTimingDraft {
    events?: QuestionTiming["events"];
    questionId: number;
    questionNumber: number;
    totalMs: number;
    visitCount: number;
    answerChangeCount: number;
    firstVisitedAt?: string;
    lastVisitedAt?: string;
    lastAnsweredAt?: string;
}

interface AwaySessionContext {
    reason: FocusLossEvent["reason"];
    questionId?: number;
    questionNumber?: number;
}

type RetakeConfig = Omit<RetakeMetadata, "createdAt">;

interface SubmitConfirmState {
    unanswered: number;
    total: number;
    /** Question numbers (display order) that are still blank. */
    unansweredNumbers: number[];
    /** Question id of the first blank, used by "빈 문항으로 이동". */
    firstUnansweredQuestionId: number | null;
}

const SUBMIT_CONFIRM_LISTED_BLANKS = 8;

function formatUnansweredQuestionList(numbers: readonly number[]): string {
    const listed = numbers.slice(0, SUBMIT_CONFIRM_LISTED_BLANKS).join(", ");
    const rest = numbers.length - SUBMIT_CONFIRM_LISTED_BLANKS;
    return rest > 0 ? `${listed}번 외 ${rest}문항` : `${listed}번 문항`;
}

interface ExamGuestEntryGroup {
    groupId?: string;
    groupName?: string;
}

interface SolveLoadError {
    title: string;
    body: string;
    /** Set when the student session expired: re-login returns to this exam. */
    loginHref?: string;
}

interface DurableSolveAttempt {
    session: StudentAttemptSessionState;
    leaseToken: string;
    observedAtClientMs: number;
}

function checkpointFingerprint(
    answers: Record<number, number>,
    subQuestionAnswers: SubQuestionAnswers,
): string {
    return JSON.stringify([answers, subQuestionAnswers]);
}

function handwritingCheckpointFingerprint(drawings: PdfDrawings): string {
    return JSON.stringify(drawings);
}

function SolveDialogShell({
    title,
    children,
    onClose,
}: {
    title: string;
    children: React.ReactNode;
    onClose: () => void;
}) {
    const dialogRef = useRef<HTMLDivElement>(null);
    const onCloseRef = useRef(onClose);

    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;

        const previouslyFocused = document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        const focusableSelector = [
            'button:not([disabled])',
            'a[href]',
            'input:not([disabled])',
            'select:not([disabled])',
            'textarea:not([disabled])',
            '[tabindex]:not([tabindex="-1"])',
        ].join(',');
        const focusableElements = () => Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector))
            .filter(element => element.getAttribute('aria-hidden') !== 'true');
        const animationFrame = window.requestAnimationFrame(() => {
            const autoFocusTarget = dialog.querySelector<HTMLElement>('[autofocus]');
            (autoFocusTarget || focusableElements()[0] || dialog).focus();
        });

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                onCloseRef.current();
                return;
            }
            if (event.key !== 'Tab') return;

            const focusable = focusableElements();
            if (focusable.length === 0) {
                event.preventDefault();
                dialog.focus();
                return;
            }
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const active = document.activeElement;
            if (event.shiftKey && (active === first || !dialog.contains(active))) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && active === last) {
                event.preventDefault();
                first.focus();
            }
        };

        document.addEventListener('keydown', handleKeyDown, true);
        return () => {
            window.cancelAnimationFrame(animationFrame);
            document.removeEventListener('keydown', handleKeyDown, true);
            // WebKit may apply its own post-Escape focus step after the React
            // unmount cleanup. Restore on the next frame so the invoking
            // control reliably regains focus across iPhone/iPad Safari too.
            window.requestAnimationFrame(() => {
                if (previouslyFocused?.isConnected) previouslyFocused.focus();
            });
        };
    }, []);

    return (
        <div
            role="presentation"
            onClick={onClose}
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 10000,
                background: 'rgba(15,23,42,0.68)',
                backdropFilter: 'blur(8px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: 'max(1rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right)) max(1rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left))',
            }}
        >
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-label={title}
                tabIndex={-1}
                onClick={(e) => e.stopPropagation()}
                style={{
                    width: '100%',
                    maxWidth: 420,
                    background: 'var(--surface)',
                    color: 'var(--foreground)',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius-lg)',
                    boxShadow: '0 24px 60px rgba(0,0,0,0.28)',
                    padding: '1.5rem',
                }}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', alignItems: 'flex-start', marginBottom: '1rem' }}>
                    <h2 style={{ fontSize: '1.15rem', fontWeight: 800, lineHeight: 1.3 }}>{title}</h2>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="닫기"
                        style={{
                            width: 44,
                            height: 44,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            color: 'var(--muted)',
                            fontSize: '1.25rem',
                            lineHeight: 1,
                        }}
                    >
                        ×
                    </button>
                </div>
                {children}
            </div>
        </div>
    );
}

function LeaseTakeoverDialog({
    busy,
    onTakeover,
    onCancel,
}: {
    busy: boolean;
    onTakeover: () => void;
    onCancel: () => void;
}) {
    return (
        <SolveDialogShell title="다른 기기에서 응시 중입니다" onClose={onCancel}>
            <p style={{ color: 'var(--muted)', lineHeight: 1.65, marginBottom: '1rem' }}>
                이 시험은 다른 브라우저나 기기에서 열려 있습니다. 계속하면 기존 기기의 저장 권한이 즉시 종료됩니다.
            </p>
            <div style={{ display: 'grid', gap: '0.6rem' }}>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={onTakeover}>
                    {busy ? "전환 중..." : "다른 기기에서 계속하기"}
                </button>
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={onCancel}>
                    이 기기에서는 나가기
                </button>
            </div>
        </SolveDialogShell>
    );
}

const dialogButtonBase: CSSProperties = {
    minHeight: 44,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0.7rem 1rem',
    borderRadius: 'var(--radius-md)',
    fontWeight: 700,
    fontSize: '0.9rem',
};

function cleanEntryText(value: string | undefined): string {
    return value?.trim() || "";
}

function normalizeEntryCode(value: string | undefined): string {
    return cleanEntryText(value).toLocaleLowerCase("ko-KR");
}

function allowedExamGroupIds(exam: Pick<Exam, "accessConfig"> | null | undefined): string[] {
    if (exam?.accessConfig?.type !== "group") return [];
    return (exam.accessConfig.groupIds || []).map(cleanEntryText).filter(Boolean);
}

/** Students should see the roster group name, not the raw distribution group id. */
function friendlyGroupName(groupId: string): string {
    if (typeof window === "undefined") return groupId;
    try {
        const match = readRosterGroups(window.localStorage).find(group => group.id === groupId);
        return match?.name || groupId;
    } catch {
        return groupId;
    }
}

function resolveExamGuestGroup(
    exam: Pick<Exam, "accessConfig"> | null | undefined,
    requestedCode: string,
    allowSingleGroupFallback: boolean,
): ExamGuestEntryGroup | null {
    const allowedGroups = allowedExamGroupIds(exam);
    if (allowedGroups.length === 0) return null;

    const normalizedCode = normalizeEntryCode(requestedCode);
    if (normalizedCode) {
        const matchedGroupId = allowedGroups.find(groupId => normalizeEntryCode(groupId) === normalizedCode);
        if (matchedGroupId) return { groupId: matchedGroupId, groupName: friendlyGroupName(matchedGroupId) };
        return null;
    }

    if (allowSingleGroupFallback && allowedGroups.length === 1) {
        return { groupId: allowedGroups[0], groupName: friendlyGroupName(allowedGroups[0]) };
    }
    return null;
}

function entryIdentityLabel(session: StudentSession | null): string {
    if (!session) return "";
    const name = displayStudentName(session.name);
    const scope = [session.regionName, session.groupName || session.groupId].filter(Boolean).join(" ");
    return scope ? `${name} · ${scope}` : name;
}

function ExamPinDialog({
    examTitle,
    value,
    error,
    onChange,
    onSubmit,
    onExit,
}: {
    examTitle: string;
    value: string;
    error: string;
    onChange: (value: string) => void;
    onSubmit: () => void;
    onExit: () => void;
}) {
    return (
        <SolveDialogShell title="시험 PIN 확인" onClose={onExit}>
            <p style={{ color: 'var(--muted)', fontSize: '0.9rem', lineHeight: 1.6, marginBottom: '1rem', wordBreak: 'keep-all' }}>
                “{examTitle}” 시험은 PIN이 설정되어 있습니다. 선생님이 안내한 4~6자리 숫자를 입력하세요.
            </p>
            <input
                autoFocus
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete="one-time-code"
                maxLength={6}
                value={value}
                onChange={(event) => onChange(normalizeExamPin(event.target.value))}
                onKeyDown={(event) => {
                    if (event.key === "Enter") onSubmit();
                }}
                aria-label="시험 PIN"
                style={{
                    width: '100%',
                    padding: '0.8rem 0.95rem',
                    borderRadius: 'var(--radius-md)',
                    border: `1px solid ${error ? 'var(--error)' : 'var(--border)'}`,
                    background: 'var(--background)',
                    color: 'var(--foreground)',
                    fontSize: '1.15rem',
                    fontWeight: 800,
                    letterSpacing: '0.32rem',
                    textAlign: 'center',
                    fontVariantNumeric: 'tabular-nums',
                    marginBottom: '0.75rem',
                }}
            />
            {error && (
                <div role="alert" style={{ color: 'var(--error)', fontSize: '0.82rem', fontWeight: 800, marginBottom: '0.9rem' }}>
                    {error}
                </div>
            )}
            <button
                type="button"
                className="btn btn-primary"
                onClick={onSubmit}
                style={{ width: '100%', justifyContent: 'center', padding: '0.78rem 1rem' }}
            >
                입장하기
            </button>
        </SolveDialogShell>
    );
}

function accessDecisionCopy(decision: ExamAccessDecision): { title: string; body: string; action: string } {
    const formatDate = (value?: string) => value ? new Date(value).toLocaleString('ko-KR') : "";
    if (decision.status === "not_started") {
        return {
            title: "아직 응시 시작 전입니다",
            body: decision.at
                ? `${formatDate(decision.at)}부터 응시할 수 있습니다.`
                : "선생님이 설정한 시작 시각 이후에 응시할 수 있습니다.",
            action: "학생 홈으로",
        };
    }
    if (decision.status === "ended") {
        return {
            title: "응시 기간이 종료되었습니다",
            body: decision.at
                ? `${formatDate(decision.at)}에 응시 가능 시간이 끝났습니다.`
                : "이 시험의 응시 가능 시간이 지났습니다.",
            action: "학생 홈으로",
        };
    }
    if (decision.status === "login_required") {
        return {
            title: "학생 로그인이 필요합니다",
            body: "이 시험은 지정된 반 학생만 응시할 수 있습니다. 학생 홈에서 로그인하거나 반 코드로 게스트 입장한 뒤 다시 열어주세요.",
            action: "학생 로그인",
        };
    }
    if (decision.status === "group_denied") {
        return {
            title: "응시 대상 반이 아닙니다",
            body: "현재 학생 정보 또는 반 코드가 이 시험의 배포 대상 반과 일치하지 않습니다. 학생 홈에서 다시 확인해주세요.",
            action: "학생 홈으로",
        };
    }
    if (decision.status === "archived") {
        return {
            title: "보관된 시험입니다",
            body: "선생님이 보관 처리한 시험은 학생 응시 화면에서 열 수 없습니다.",
            action: "학생 홈으로",
        };
    }
    return {
        title: "시험을 열 수 없습니다",
        body: "시험 접근 설정을 확인해주세요.",
        action: "학생 홈으로",
    };
}

function buildStudentLoginHref(): string {
    if (typeof window === "undefined") return "/?role=student";
    const next = `${window.location.pathname}${window.location.search}`;
    const examId = window.location.pathname.split("/").filter(Boolean).at(-1) || "";
    return buildOpaqueStudentExamLoginHref(next, examId);
}

function buildRetakeDraftSegment(config: RetakeConfig | null): string {
    if (!config) return "base";
    const questionKey = [...new Set(config.questionIds)].sort((a, b) => a - b).join("-");
    return [
        "retake",
        encodeURIComponent(config.sourceAttemptId || "source"),
        encodeURIComponent(config.mode),
        encodeURIComponent(questionKey || "questions"),
    ].join("_");
}

function ExamAccessBlockedDialog({
    decision,
    onExit,
}: {
    decision: ExamAccessDecision;
    onExit: () => void;
}) {
    const copy = accessDecisionCopy(decision);
    return (
        <SolveDialogShell title={copy.title} onClose={onExit}>
            <p style={{ color: 'var(--muted)', fontSize: '0.95rem', lineHeight: 1.7, marginBottom: '1.25rem', wordBreak: 'keep-all' }}>
                {copy.body}
            </p>
            <button
                type="button"
                className="btn btn-primary"
                onClick={onExit}
                style={{ width: '100%', justifyContent: 'center', padding: '0.78rem 1rem' }}
            >
                {copy.action}
            </button>
        </SolveDialogShell>
    );
}

const entryInputStyle: React.CSSProperties = {
    width: '100%',
    padding: '0.8rem 0.95rem',
    borderRadius: 'var(--radius-md)',
    border: '1px solid var(--border)',
    background: 'var(--background)',
    color: 'var(--foreground)',
    fontSize: '1rem',
};

const entryFieldLabelStyle: React.CSSProperties = {
    fontSize: 'var(--type-caption)',
    fontWeight: 800,
    color: 'var(--muted)',
};

function ExamEntryConfirmDialog({
    examTitle,
    questionCount,
    durationMin,
    user,
    canUseStudent,
    guestName,
    groupCode,
    needsGroupCode,
    suggestedGroupName,
    error,
    studentLoginHref,
    switchingStudent,
    onGuestNameChange,
    onGroupCodeChange,
    onContinueStudent,
    onContinueGuest,
    onSwitchStudent,
    onExit,
}: {
    examTitle: string;
    questionCount: number;
    durationMin?: number;
    user: StudentSession | null;
    canUseStudent: boolean;
    guestName: string;
    groupCode: string;
    needsGroupCode: boolean;
    suggestedGroupName: string;
    error: string;
    studentLoginHref: string;
    switchingStudent: boolean;
    onGuestNameChange: (value: string) => void;
    onGroupCodeChange: (value: string) => void;
    onContinueStudent: () => void;
    onContinueGuest: () => void;
    onSwitchStudent: () => void;
    onExit: () => void;
}) {
    const studentLabel = entryIdentityLabel(user);
    const showStudentPanel = !!user && !user.isGuest;
    const examMeta = [
        questionCount > 0 ? `${questionCount}문항` : "",
        durationMin && durationMin > 0 ? `제한 시간 ${durationMin}분` : "",
    ].filter(Boolean).join(" · ");

    const guestFields = (
        <div style={{ display: 'grid', gap: '0.75rem' }}>
            <p style={{ color: 'var(--text-warning, var(--warning))', fontSize: 'var(--type-caption)', lineHeight: 1.55, wordBreak: 'keep-all' }}>
                게스트 응시는 브라우저 쿠키를 지우거나 다른 브라우저를 사용하면 기존 시험을 이어서 볼 수 없습니다. 여러 기기에서 응시하려면 학생 로그인을 권장합니다.
            </p>
            {needsGroupCode && (
                <label style={{ display: 'grid', gap: '0.45rem' }}>
                    <span style={entryFieldLabelStyle}>반 코드</span>
                    <input
                        value={groupCode}
                        onChange={(event) => onGroupCodeChange(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') onContinueGuest();
                        }}
                        placeholder="선생님이 알려준 코드"
                        autoCapitalize="characters"
                        spellCheck={false}
                        style={entryInputStyle}
                    />
                </label>
            )}
            <label style={{ display: 'grid', gap: '0.45rem' }}>
                <span style={entryFieldLabelStyle}>게스트 이름</span>
                <input
                    value={guestName}
                    onChange={(event) => onGuestNameChange(event.target.value)}
                    onKeyDown={(event) => {
                        if (event.key === 'Enter') onContinueGuest();
                    }}
                    placeholder="이름 (선생님 화면에 표시돼요)"
                    autoComplete="name"
                    style={entryInputStyle}
                />
            </label>
            <button
                type="button"
                className={showStudentPanel ? "btn btn-secondary" : "btn btn-primary"}
                onClick={onContinueGuest}
                style={{ width: '100%', justifyContent: 'center' }}
            >
                게스트로 시험 보기
            </button>
        </div>
    );

    return (
        <SolveDialogShell title="시험 입장 확인" onClose={onExit}>
            <div style={{ display: 'grid', gap: '1rem' }}>
                <div style={{
                    padding: '0.9rem 1rem',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--border)',
                    background: 'var(--background)',
                }}>
                    <div style={{ ...entryFieldLabelStyle, marginBottom: '0.35rem' }}>
                        시험
                    </div>
                    <div style={{ fontSize: '1rem', fontWeight: 800, lineHeight: 1.45, wordBreak: 'keep-all' }}>
                        {examTitle}
                    </div>
                    {examMeta && (
                        <div className="solve-entry-exam-meta" style={{ marginTop: '0.3rem', fontSize: 'var(--type-label)', color: 'var(--muted)' }}>
                            {examMeta}
                        </div>
                    )}
                    {suggestedGroupName && (
                        <div style={{ marginTop: '0.35rem', fontSize: 'var(--type-label)', color: 'var(--primary)', fontWeight: 800 }}>
                            대상 반: {suggestedGroupName}
                        </div>
                    )}
                </div>

                {showStudentPanel ? (
                    <>
                        <div
                            className="solve-entry-current-student"
                            style={{
                                padding: '0.9rem 1rem',
                                borderRadius: 'var(--radius-md)',
                                border: canUseStudent ? '1px solid var(--border)' : '1px solid var(--warning-line)',
                                background: canUseStudent ? 'var(--surface)' : 'var(--warning-soft)',
                            }}
                        >
                            <div style={{ fontSize: '0.95rem', fontWeight: 800, color: 'var(--foreground)', wordBreak: 'keep-all' }}>
                                현재 로그인: {studentLabel}
                            </div>
                            {!canUseStudent && (
                                <p style={{ marginTop: '0.45rem', fontSize: 'var(--type-caption)', color: 'var(--muted)', lineHeight: 1.5, wordBreak: 'keep-all' }}>
                                    로그인된 학생 정보가 이 시험의 대상 반과 맞지 않습니다. 다른 학생으로 로그인하거나 게스트로 입장하세요.
                                </p>
                            )}
                        </div>
                        {error && (
                            <div role="alert" style={{ color: 'var(--error)', fontSize: 'var(--type-label)', fontWeight: 700, lineHeight: 1.45 }}>
                                {error}
                            </div>
                        )}
                        <div style={{ display: 'grid', gap: '0.55rem' }}>
                            {canUseStudent && (
                                <button type="button" className="btn btn-primary" onClick={onContinueStudent} style={{ width: '100%', justifyContent: 'center' }}>
                                    학생으로 시험 보기
                                </button>
                            )}
                            <button
                                type="button"
                                className="btn solve-entry-switch-student"
                                onClick={onSwitchStudent}
                                disabled={switchingStudent}
                                aria-busy={switchingStudent || undefined}
                                style={{
                                    width: '100%',
                                    justifyContent: 'center',
                                    background: 'transparent',
                                    border: 'none',
                                    color: 'var(--muted)',
                                    fontSize: 'var(--type-label)',
                                    textDecoration: 'underline',
                                    textUnderlineOffset: '0.2em',
                                }}
                            >
                                {switchingStudent ? "로그아웃하는 중…" : "내가 아니에요 · 다른 학생으로 로그인"}
                            </button>
                        </div>
                        <details className="solve-entry-guest-disclosure" open={!canUseStudent || undefined}>
                            <summary style={{ cursor: 'pointer', fontSize: 'var(--type-label)', fontWeight: 700, color: 'var(--muted)', minHeight: 44, display: 'flex', alignItems: 'center' }}>
                                게스트로 보기
                            </summary>
                            <div style={{ paddingTop: '0.5rem' }}>
                                {guestFields}
                            </div>
                        </details>
                    </>
                ) : (
                    <>
                        <p style={{ color: 'var(--muted)', fontSize: '0.9rem', lineHeight: 1.6, wordBreak: 'keep-all' }}>
                            학생 로그인을 하면 내 기록으로 저장돼요. 로그인하지 않으면 이 기기의 게스트 기록으로 저장됩니다.
                        </p>
                        {guestFields}
                        {error && (
                            <div role="alert" style={{ color: 'var(--error)', fontSize: 'var(--type-label)', fontWeight: 700, lineHeight: 1.45 }}>
                                {error}
                            </div>
                        )}
                        <Link href={studentLoginHref} className="btn" style={{
                            width: '100%',
                            justifyContent: 'center',
                            background: 'transparent',
                            border: '1px solid var(--border)',
                            color: 'var(--muted)',
                        }}>
                            학생 로그인으로 보기
                        </Link>
                    </>
                )}
            </div>
        </SolveDialogShell>
    );
}

function SolveLoadErrorCard({ error }: { error: SolveLoadError }) {
    return (
        <div className="layout-main solve-page" style={{
            background: 'var(--background)',
            minHeight: 'var(--app-viewport-height, 100dvh)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
        }}>
            <div className="bento-card" role="alert" style={{
                width: '100%',
                maxWidth: 460,
                padding: '2.2rem 2rem',
                textAlign: 'center',
                border: '1px solid var(--border)',
                boxShadow: '0 18px 48px rgba(15,23,42,0.12)',
            }}>
                <div style={{
                    width: 64,
                    height: 64,
                    borderRadius: '50%',
                    background: 'rgba(239,68,68,0.1)',
                    color: 'var(--error)',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    marginBottom: '1.1rem',
                }}>
                    <AlertTriangle size={30} />
                </div>
                <h2 style={{ fontSize: '1.25rem', fontWeight: 850, marginBottom: '0.55rem', lineHeight: 1.35 }}>
                    {error.title}
                </h2>
                <p style={{ color: 'var(--muted)', fontSize: '0.95rem', lineHeight: 1.7, marginBottom: '1.25rem', wordBreak: 'keep-all' }}>
                    {error.body}
                </p>
                <div style={{
                    background: 'var(--surface-sunken, rgba(0,0,0,0.02))',
                    borderRadius: 'var(--radius-md, 8px)',
                    padding: '0.75rem 1rem',
                    marginBottom: '1.5rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.6rem',
                    fontSize: '0.84rem',
                    color: 'var(--muted)',
                    border: '1px solid var(--border)',
                    textAlign: 'left',
                }}>
                    <span style={{ fontSize: '1.1rem', flexShrink: 0 }}>🔒</span>
                    <span>작성 중이던 임시 답안은 기기에 안전하게 보존되어 있으니 안심하세요.</span>
                </div>
                <div style={{ display: 'flex', gap: '0.65rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                    <button
                        type="button"
                        onClick={() => window.location.reload()}
                        className="btn btn-secondary"
                        style={{ flex: 1, minWidth: '130px', justifyContent: 'center', gap: '0.4rem' }}
                    >
                        <RotateCcw size={15} />
                        다시 시도
                    </button>
                    <Link href={error.loginHref || "/?role=student"} className="btn btn-primary" style={{ flex: 1, minWidth: '130px', justifyContent: 'center' }}>
                        {error.loginHref ? "다시 로그인" : "학생 홈으로"}
                    </Link>
                </div>
            </div>
        </div>
    );
}

function SubmitConfirmDialog({
    state,
    onClose,
    onConfirm,
    onGoToFirstBlank,
}: {
    state: SubmitConfirmState;
    onClose: () => void;
    onConfirm: () => void;
    onGoToFirstBlank: () => void;
}) {
    const hasUnanswered = state.unanswered > 0;
    const canJumpToBlank = hasUnanswered && state.firstUnansweredQuestionId !== null;
    return (
        <SolveDialogShell title="답안 제출" onClose={onClose}>
            <p style={{ color: 'var(--muted)', fontSize: '0.95rem', lineHeight: 1.7, marginBottom: '1.25rem', wordBreak: 'keep-all' }}>
                {hasUnanswered
                    ? (state.unansweredNumbers.length > 0
                        ? `${formatUnansweredQuestionList(state.unansweredNumbers)}이 비어 있어요. 그대로 제출할까요?`
                        : `전체 ${state.total}문항 중 ${state.unanswered}문항이 아직 비어 있어요. 그대로 제출할까요?`)
                    : `전체 ${state.total}문항 답안을 모두 선택했습니다. 제출하면 복습 화면으로 이동합니다.`}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                    type="button"
                    onClick={canJumpToBlank ? onGoToFirstBlank : onClose}
                    style={{ ...dialogButtonBase, background: 'var(--surface)', color: 'var(--foreground)', border: '1px solid var(--border)' }}
                >
                    {canJumpToBlank ? "빈 문항으로 이동" : "계속 풀기"}
                </button>
                <button type="button" onClick={onConfirm} style={{ ...dialogButtonBase, background: 'var(--primary)', color: 'white' }}>
                    제출하기
                </button>
            </div>
        </SolveDialogShell>
    );
}

function SubmissionProgressOverlay({
    phase,
    delayed,
    onRetry,
    onCorrectAnswers,
}: {
    phase: SubmitProgressPhase;
    delayed: boolean;
    onRetry: () => void;
    onCorrectAnswers: () => void;
}) {
    const copy = submissionProgressCopy(phase, delayed);
    const waitingForNetwork = phase === "review_waiting_online";
    const requiresConfirmation = phase === "confirmation_required";
    const requiresAnswerCorrection = phase === "answers_incomplete";
    const recoveryBlocked = phase === "answer_recovery_blocked";
    const allowsRetry = requiresConfirmation || requiresAnswerCorrection || recoveryBlocked || phase === "queued" || phase === "blocked";
    const confirmationDialogRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!allowsRetry) return;
        const dialog = confirmationDialogRef.current;
        if (!dialog) return;
        const focusableSelector = [
            "button:not([disabled])",
            "a[href]",
            "input:not([disabled])",
            "[tabindex]:not([tabindex='-1'])",
        ].join(",");
        const focusableElements = () => Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector));
        const animationFrame = window.requestAnimationFrame(() => {
            (focusableElements()[0] || dialog).focus();
        });
        const handleConfirmationKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (event.key !== "Tab") return;
            const focusable = focusableElements();
            if (focusable.length === 0) {
                event.preventDefault();
                dialog.focus();
                return;
            }
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            const active = document.activeElement;
            if (event.shiftKey && (active === first || !dialog.contains(active))) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
                event.preventDefault();
                first.focus();
            }
        };
        document.addEventListener("keydown", handleConfirmationKeyDown, true);
        return () => {
            window.cancelAnimationFrame(animationFrame);
            document.removeEventListener("keydown", handleConfirmationKeyDown, true);
        };
    }, [allowsRetry]);

    return (
        <div className="solve-submission-overlay" role="presentation">
            <div
                ref={confirmationDialogRef}
                className="solve-submission-card"
                role={allowsRetry ? "dialog" : "status"}
                aria-modal={allowsRetry || undefined}
                aria-labelledby="solve-submission-title"
                aria-live="polite"
                aria-atomic="true"
                tabIndex={-1}
            >
                {allowsRetry
                    ? <AlertTriangle size={42} aria-hidden="true" style={{ color: "var(--warning)" }} />
                    : waitingForNetwork
                    ? <WifiOff size={42} aria-hidden="true" style={{ color: "var(--warning)" }} />
                    : <LoaderCircle className="solve-submission-spinner" size={42} aria-hidden="true" />}
                <h2 id="solve-submission-title">{copy.title}</h2>
                <p>{copy.detail}</p>
                {recoveryBlocked ? (
                    <>
                        <button type="button" className="btn btn-primary" autoFocus onClick={() => window.location.reload()}>
                            응시 상태 다시 불러오기
                        </button>
                        <Link href="/student/dashboard" className="btn btn-secondary">학생 홈으로</Link>
                    </>
                ) : allowsRetry ? (
                    <>
                        <button type="button" className="btn btn-primary" autoFocus onClick={requiresAnswerCorrection ? onCorrectAnswers : onRetry}>
                            {requiresAnswerCorrection ? "답안 수정하기" : requiresConfirmation ? "같은 답안으로 제출 상태 확인" : "지금 다시 시도"}
                        </button>
                        <span>{requiresAnswerCorrection ? "서버 응시 상태를 확인한 뒤 필수 응답으로 이동합니다." : "확인이 끝날 때까지 답안과 필기는 변경할 수 없습니다."}</span>
                    </>
                ) : waitingForNetwork ? (
                    <>
                        <span>이 화면을 닫아도 제출은 유지됩니다.</span>
                        <Link href="/student/history" className="btn btn-secondary solve-review-fallback-link">
                            제출 기록에서 보기
                        </Link>
                    </>
                ) : (
                    <span>중복 제출을 막기 위해 이 화면에서 잠시 기다려 주세요.</span>
                )}
            </div>
        </div>
    );
}

function GuestNameDialog({
    value,
    onChange,
    onClose,
    onSubmit,
}: {
    value: string;
    onChange: (value: string) => void;
    onClose: () => void;
    onSubmit: () => void;
}) {
    return (
        <SolveDialogShell title="게스트 제출" onClose={onClose}>
            <p style={{ color: 'var(--muted)', fontSize: '0.95rem', lineHeight: 1.7, marginBottom: '1rem', wordBreak: 'keep-all' }}>
                공개 시험입니다. 결과를 구분할 이름을 입력하면 이 기기의 게스트 기록으로 저장합니다.
            </p>
            <input
                value={value}
                onChange={(e) => onChange(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' && value.trim()) onSubmit();
                }}
                autoFocus
                placeholder="이름 입력"
                autoComplete="name"
                style={{
                    width: '100%',
                    padding: '0.8rem 0.95rem',
                    borderRadius: 'var(--radius-md)',
                    border: '1px solid var(--border)',
                    background: 'var(--background)',
                    color: 'var(--foreground)',
                    fontSize: '1rem',
                    marginBottom: '1.25rem',
                }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem' }}>
                <button type="button" onClick={onClose} style={{ ...dialogButtonBase, background: 'var(--surface)', color: 'var(--foreground)', border: '1px solid var(--border)' }}>
                    취소
                </button>
                <button type="button" onClick={onSubmit} disabled={!value.trim()} style={{ ...dialogButtonBase, background: 'var(--primary)', color: 'white', opacity: value.trim() ? 1 : 0.55 }}>
                    저장하고 제출
                </button>
            </div>
        </SolveDialogShell>
    );
}

function TeacherPasswordDialog({
    identifier,
    password,
    error,
    isChecking,
    onIdentifierChange,
    onPasswordChange,
    onClose,
    onSubmit,
}: {
    identifier: string;
    password: string;
    error: string;
    isChecking: boolean;
    onIdentifierChange: (value: string) => void;
    onPasswordChange: (value: string) => void;
    onClose: () => void;
    onSubmit: () => void;
}) {
    return (
        <SolveDialogShell title="선생님 모드 인증" onClose={onClose}>
            <p style={{ color: 'var(--muted)', fontSize: '0.95rem', lineHeight: 1.7, marginBottom: '1rem', wordBreak: 'keep-all' }}>
                정답/해설 PDF와 문제지를 전환하려면 선생님 계정 인증이 필요합니다.
            </p>
            <input
                type="text"
                value={identifier}
                onChange={(e) => onIdentifierChange(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' && identifier.trim() && password.trim()) onSubmit();
                }}
                autoFocus
                placeholder="아이디 또는 이메일"
                autoComplete="username"
                autoCapitalize="none"
                inputMode="email"
                spellCheck={false}
                style={{
                    width: '100%',
                    padding: '0.8rem 0.95rem',
                    borderRadius: 'var(--radius-md)',
                    border: `1px solid ${error ? 'var(--error)' : 'var(--border)'}`,
                    background: 'var(--background)',
                    color: 'var(--foreground)',
                    fontSize: '1rem',
                    marginBottom: '0.65rem',
                }}
            />
            <input
                type="password"
                value={password}
                onChange={(e) => onPasswordChange(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' && identifier.trim() && password.trim()) onSubmit();
                }}
                placeholder="비밀번호"
                autoComplete="current-password"
                style={{
                    width: '100%',
                    padding: '0.8rem 0.95rem',
                    borderRadius: 'var(--radius-md)',
                    border: `1px solid ${error ? 'var(--error)' : 'var(--border)'}`,
                    background: 'var(--background)',
                    color: 'var(--foreground)',
                    fontSize: '1rem',
                }}
            />
            {error && (
                <div role="alert" style={{ marginTop: '0.6rem', color: 'var(--error)', fontSize: '0.82rem', fontWeight: 700 }}>
                    {error}
                </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1.25rem' }}>
                <button type="button" onClick={onClose} style={{ ...dialogButtonBase, background: 'var(--surface)', color: 'var(--foreground)', border: '1px solid var(--border)' }}>
                    닫기
                </button>
                <button type="button" onClick={onSubmit} disabled={!identifier.trim() || !password.trim() || isChecking} style={{ ...dialogButtonBase, background: 'var(--primary)', color: 'white', opacity: identifier.trim() && password.trim() && !isChecking ? 1 : 0.55 }}>
                    {isChecking ? "확인 중..." : "인증"}
                </button>
            </div>
        </SolveDialogShell>
    );
}

function compactDrawings(drawings: PdfDrawings): PdfDrawings {
    return Object.fromEntries(
        Object.entries(drawings)
            .filter(([, paths]) => paths.length > 0)
            .map(([page, paths]) => [page, [...paths]])
    ) as PdfDrawings;
}

function hasDrawings(drawings: PdfDrawings): boolean {
    return Object.values(drawings).some(paths => paths.length > 0);
}

function drawingStrokeCount(drawings: PdfDrawings): number {
    return Object.values(drawings).reduce((sum, paths) => sum + paths.length, 0);
}

function questionDrawingsById(questionDrawings: ReturnType<typeof summarizeQuestionDrawings>): Record<number, ReturnType<typeof summarizeQuestionDrawings>[number]> {
    return questionDrawings.reduce((acc, item) => {
        acc[item.questionId] = item;
        return acc;
    }, {} as Record<number, ReturnType<typeof summarizeQuestionDrawings>[number]>);
}

// The teacher-preview offer depends on browser-only state (sessionStorage and
// the URL), so it is read through useSyncExternalStore: the server snapshot is
// "not offered" and the client snapshot takes over after hydration.
const subscribeToTeacherPreviewOffer = () => () => {};
function readTeacherPreviewOffer(): boolean {
    if (typeof window === "undefined") return false;
    return shouldOfferTeacherPreview({
        hasTeacherSession: hasTeacherSession(),
        search: window.location.search,
    });
}

export default function SolvePage() {
    const params = useParams();
    const router = useRouter();
    const id = params?.id as string;

    const [examData, setExamData] = useState<Exam | null>(null);
    /**
     * Where examData came from. "server" = answer-less payload from the
     * loadExamForSolving server action (access already server-checked).
     * "local" = full on-device exam; access is evaluated client-side as before.
     */
    const [examSource, setExamSource] = useState<ExamSource>("local");
    const [solveStatus, setSolveStatus] = useState<SolveAccessStatus | "loading">("loading");
    const [loadError, setLoadError] = useState<SolveLoadError | null>(null);
    const [studentAnswers, setStudentAnswers] = useState<Record<number, number>>({});
    const [subQuestionAnswers, setSubQuestionAnswers] = useState<SubQuestionAnswers>({});
    const [drawings, setDrawings] = useState<PdfDrawings>({});
    const handwritingNoticeShownRef = useRef(false);
    const [pdfFile, setPdfFile] = useState<File | null>(null);
    const studentPdfUploadInputRef = useRef<HTMLInputElement>(null);
    const [currentPlan, setCurrentPlan] = useState<PlanKey>("free");
    const [retakeConfig, setRetakeConfig] = useState<RetakeConfig | null>(null);

    const [user, setUser] = useState<StudentSession | null>(() => getSession());

    // Navigation State
    const [currentQuestionId, setCurrentQuestionId] = useState<number | null>(null);
    const [pdfCurrentPage, setPdfCurrentPage] = useState<number | undefined>(undefined);
    const [pdfFocusTarget, setPdfFocusTarget] = useState<{ page: number; x: number; y: number; key: number } | null>(null);

    // Teacher Mode State
    const [isTeacherMode, setIsTeacherMode] = useState(false);
    const [activeTab, setActiveTab] = useState<'problem' | 'answer'>('problem');
    const [answerFile, setAnswerFile] = useState<File | null>(null);
    // The PDF pane fails on its own: the OMR sheet stays usable. Keyed to the
    // failed file so a new upload or tab switch shows the viewer again.
    const [failedPdfFile, setFailedPdfFile] = useState<File | null>(null);
    const [pdfPaneAttempt, setPdfPaneAttempt] = useState(0);
    const [teacherAuthOpen, setTeacherAuthOpen] = useState(false);
    const [teacherIdentifier, setTeacherIdentifier] = useState("");
    const [teacherPassword, setTeacherPassword] = useState("");
    const [teacherAuthError, setTeacherAuthError] = useState("");
    const [isTeacherAuthing, setIsTeacherAuthing] = useState(false);
    const teacherPreviewOffered = useSyncExternalStore(
        subscribeToTeacherPreviewOffer,
        readTeacherPreviewOffer,
        () => false,
    );

    // Layout State
    const [isOMRCollapsed, setIsOMRCollapsed] = useState(false);
    const [submitConfirm, setSubmitConfirm] = useState<SubmitConfirmState | null>(null);
    const [submissionProgress, setSubmissionProgress] = useState<SubmitProgressPhase | null>(null);
    const [submissionDelayed, setSubmissionDelayed] = useState(false);
    const [guestSubmitPending, setGuestSubmitPending] = useState<{ autoSubmitted: boolean } | null>(null);
    const [guestName, setGuestName] = useState("");
    const [entryConfirmed, setEntryConfirmed] = useState(false);
    const [secureRemoteMode, setSecureRemoteMode] = useState(false);
    const [secureAttemptTicket, setSecureAttemptTicket] = useState("");
    const [durableAttempt, setDurableAttempt] = useState<DurableSolveAttempt | null>(null);
    const [leaseConflict, setLeaseConflict] = useState<DurableSolveAttempt | null>(null);
    const [takeoverPending, setTakeoverPending] = useState(false);
    const [durableSyncError, setDurableSyncError] = useState("");
    const [secureRequiresPin, setSecureRequiresPin] = useState(false);
    const [entryGuestName, setEntryGuestName] = useState("");
    const [entryGroupCode, setEntryGroupCode] = useState("");
    const [entryError, setEntryError] = useState("");
    const [autoEntryState, setAutoEntryState] = useState<"idle" | "entering" | "settled">("idle");
    const [switchingStudent, setSwitchingStudent] = useState(false);
    const [linkClassCode, setLinkClassCode] = useState("");
    const [currentSolvePath, setCurrentSolvePath] = useState("");
    const [assignmentId, setAssignmentId] = useState("");
    const [assignmentRevision, setAssignmentRevision] = useState<number>();

    // Timer + autosave State
    const [startedAt, setStartedAt] = useState(() => new Date().toISOString());
    const [timeRemaining, setTimeRemaining] = useState<number | null>(null); // seconds
    const [initialTimeLimitSec, setInitialTimeLimitSec] = useState<number | null>(null);
    const [timeMilestoneAlert, setTimeMilestoneAlert] = useState<{
        type: "5min" | "1min";
        title: string;
        message: string;
    } | null>(null);
    const notified5MinRef = useRef(false);
    const notified1MinRef = useRef(false);
    const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
    const [draftSaveState, setDraftSaveState] = useState<SolveDraftSaveState>("idle");
    const [legacyDraftRecoveryExport, setLegacyDraftRecoveryExport] = useState<{
        fileName: string;
        json: string;
        ownerStudentId: string;
        sessionGeneration: string;
        sharedIdentityEpoch: string;
        examId: string;
    } | null>(null);
    const [hasResumed, setHasResumed] = useState(false);
    const [pinVerified, setPinVerified] = useState(false);
    const [pinInput, setPinInput] = useState("");
    const [pinError, setPinError] = useState("");
    /** Verified PIN, threaded into server submit (incl. timer auto-submit). */
    const pinRef = useRef("");
    const submittedRef = useRef(false);
    const submissionConfirmationRetryRef = useRef<(() => void) | null>(null);
    const secureSubmissionReplayOwnedRef = useRef(false);
    const submissionRecoveryEpochRef = useRef(0);
    const submissionRecoveryInFlightRef = useRef(false);
    const submissionIdRef = useRef("");
    const studentAnswersRef = useRef<Record<number, number>>({});
    const subQuestionAnswersRef = useRef<SubQuestionAnswers>({});
    const durableAttemptRef = useRef<DurableSolveAttempt | null>(null);
    const durableResumeKeyRef = useRef("");
    const lastCheckpointFingerprintRef = useRef("");
    const lastHandwritingCheckpointFingerprintRef = useRef("");
    const lastHandwritingCheckpointAtRef = useRef(0);
    const lastCheckpointLeaseRenewedAtRef = useRef<number | null>(null);
    const checkpointInFlightRef = useRef(false);
    const checkpointStartedAtRef = useRef<number | null>(null);
    const heartbeatInFlightRef = useRef(false);
    const latestDraftRef = useRef<SolveDraft | null>(null);
    const autosaveErrorShownRef = useRef(false);
    const examQuestionsRef = useRef<Question[]>([]);
    const currentQuestionIdRef = useRef<number | null>(null);
    const activeQuestionRef = useRef<{ questionId: number; startedAtMs: number } | null>(null);
    const eventOrder = useRef(0);
    const questionTimingRef = useRef<Record<number, QuestionTimingDraft>>({});
    const focusLossEventsRef = useRef<FocusLossEvent[]>([]);
    const awaySessionRef = useRef<AwaySession | null>(null);
    const awaySessionContextRef = useRef<AwaySessionContext | null>(null);
    const tabFociLostCountRef = useRef(0);
    const pdfFocusRequestIdRef = useRef(0);
    const [hydratedOMRPanelKey, setHydratedOMRPanelKey] = useState("");

    useEffect(() => {
        if (submissionProgress !== "submitting") return;
        const timeout = window.setTimeout(() => setSubmissionDelayed(true), SUBMISSION_DELAY_NOTICE_MS);
        return () => window.clearTimeout(timeout);
    }, [submissionProgress]);

    // Offline, router.push to the review would land on the browser's offline
    // page. Hold the submitted attempt and open its review once the browser is
    // back online; the submission itself (and its outbox) is already settled.
    const isOnline = useNetworkStatus();
    const [reviewWaitingAttemptId, setReviewWaitingAttemptId] = useState<string | null>(null);
    const navigateToReview = useCallback((attemptId: string) => {
        if (!readNetworkOnline()) {
            setReviewWaitingAttemptId(attemptId);
            setSubmissionDelayed(false);
            setSubmissionProgress("review_waiting_online");
            return;
        }
        router.push(studentReviewHref(attemptId));
    }, [router]);

    useEffect(() => {
        if (!reviewWaitingAttemptId) return;
        const openWaitingReview = () => {
            if (!readNetworkOnline()) return;
            setReviewWaitingAttemptId(null);
            setSubmissionProgress("opening_review");
            router.push(studentReviewHref(reviewWaitingAttemptId));
        };
        window.addEventListener("online", openWaitingReview);
        // The connection may have returned before this listener was attached.
        const immediate = window.setTimeout(openWaitingReview, 0);
        return () => {
            window.clearTimeout(immediate);
            window.removeEventListener("online", openWaitingReview);
        };
    }, [reviewWaitingAttemptId, router]);

    const waitForSubmissionConfirmation = useCallback(() => new Promise<void>(resolve => {
        submissionConfirmationRetryRef.current = resolve;
        setSubmissionDelayed(false);
        setSubmissionProgress("confirmation_required");
    }), []);

    const retryUncertainSubmission = useCallback(async () => {
        const retry = submissionConfirmationRetryRef.current;
        if (retry) {
            submissionConfirmationRetryRef.current = null;
            setSubmissionDelayed(false);
            setSubmissionProgress("submitting");
            retry();
            return;
        }
        if (submissionProgress !== "queued" && submissionProgress !== "blocked") return;
        const current = durableAttemptRef.current;
        const activeSession = getSession();
        if (!current || !activeSession?.studentId) {
            setSubmissionProgress("blocked");
            return;
        }
        setSubmissionDelayed(false);
        setSubmissionProgress("submitting");
        try {
            const ownerFingerprint = await secureSubmissionOwnerFingerprint(activeSession.studentId);
            secureSubmissionReplayOwnedRef.current = true;
            const replay = await withSubmissionTimeout(retryBlockedSecureSubmission(
                current.session.sessionId,
                ownerFingerprint,
                {
                    resolveLegacyScope: resolveLegacyDurableStudentAttemptSessionScope,
                    checkpoint: checkpointDurableStudentAttemptSession,
                    submit: submitDurableStudentAttemptSession,
                },
                { sessionId: current.session.sessionId },
            ));
            if (replay.status === "submitted" && replay.submitted[0]) {
                setSubmissionProgress("opening_review");
                if (durableResumeKeyRef.current) {
                    clearDurableAttemptResumeCredential(window.sessionStorage, durableResumeKeyRef.current);
                    durableResumeKeyRef.current = "";
                }
                navigateToReview(replay.submitted[0].attemptId);
                return;
            }
            if (replay.status === "blocked") {
                const blocked = await readSecureSubmission(current.session.sessionId);
                setSubmissionProgress(blocked?.blockReason === "answers_incomplete" ? "answers_incomplete" : "blocked");
            } else {
                setSubmissionProgress("queued");
            }
        } catch {
            setSubmissionProgress("queued");
        } finally {
            secureSubmissionReplayOwnedRef.current = false;
        }
    }, [navigateToReview, submissionProgress]);

    useEffect(() => {
        const onSecureSubmissionOutbox = (event: Event) => {
            if (secureSubmissionReplayOwnedRef.current) return;
            const detail = (event as CustomEvent<Record<string, unknown>>).detail;
            const currentSessionId = durableAttemptRef.current?.session.sessionId;
            if (!detail || detail.sessionId !== currentSessionId) return;
            if (detail.status === "submitted" && typeof detail.attemptId === "string") {
                setSubmissionProgress("opening_review");
                submittedRef.current = true;
                navigateToReview(detail.attemptId);
            } else if (detail.status === "blocked" || detail.status === "expired") {
                submittedRef.current = true;
                setSubmissionProgress(detail.reason === "answers_incomplete" ? "answers_incomplete" : "blocked");
            } else if (detail.status === "queued") {
                submittedRef.current = true;
                setSubmissionProgress("queued");
            }
        };
        window.addEventListener(SECURE_SUBMISSION_OUTBOX_EVENT, onSecureSubmissionOutbox);
        return () => window.removeEventListener(SECURE_SUBMISSION_OUTBOX_EVENT, onSecureSubmissionOutbox);
    }, [navigateToReview]);

    const interactionAllowed = !!examData && entryConfirmed && (
        secureRemoteMode
            ? !secureRequiresPin || pinVerified
            : evaluateExamAccess(examData, { session: user, pinVerified }).status === "allowed"
    );

    // Factual away-session notice state
    const [tabFociLostCount, setTabFociLostCount] = useState(0);
    const [showFocusWarning, setShowFocusWarning] = useState(false);
    const [focusWarningMessage, setFocusWarningMessage] = useState("");

    // Stable per-device student/guest id
    const [persistId] = useState(() => {
        if (typeof window === "undefined") return "";
        let pid = localStorage.getItem("omr_student_pid");
        if (!pid) {
            pid = `pid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
            localStorage.setItem("omr_student_pid", pid);
        }
        return pid;
    });

    const getQuestionById = useCallback((questionId: number) => {
        return examQuestionsRef.current.find(q => q.id === questionId);
    }, []);

    const restoreTimings = useCallback((draft: Partial<SolveDraft>, ids: number[]) => {
        const restored: Record<number, QuestionTimingDraft> = {};
        let order = 0;
        for (const id of ids) {
            const timing = draft.timings?.[id];
            if (timing?.questionId !== id || !validSolutionEvents(timing.events)
                || !Number.isFinite(timing.totalMs) || timing.totalMs < 0
                || !Number.isSafeInteger(timing.visitCount) || !Number.isSafeInteger(timing.answerChangeCount)) continue;
            restored[id] = timing;
            order = Math.max(order, timing.events.at(-1)?.order ?? 0);
        }
        questionTimingRef.current = restored;
        eventOrder.current = order;
    }, []);

    const ensureQuestionTiming = useCallback((questionId: number, nowMs = Date.now()) => {
        const existing = questionTimingRef.current[questionId];
        if (existing) return existing;

        const question = getQuestionById(questionId);
        const timestamp = new Date(nowMs).toISOString();
        const next: QuestionTimingDraft = {
            questionId,
            questionNumber: question?.number || questionId,
            totalMs: 0,
            visitCount: 0,
            answerChangeCount: 0,
            firstVisitedAt: timestamp,
            lastVisitedAt: timestamp,
        };
        questionTimingRef.current[questionId] = next;
        return next;
    }, [getQuestionById]);

    const settleActiveQuestion = useCallback((nowMs = Date.now()) => {
        const active = activeQuestionRef.current;
        if (!active) return;
        const timing = ensureQuestionTiming(active.questionId, active.startedAtMs);
        timing.totalMs += Math.max(0, nowMs - active.startedAtMs);
        timing.lastVisitedAt = new Date(nowMs).toISOString();
        activeQuestionRef.current = null;
    }, [ensureQuestionTiming]);

    const beginQuestionVisit = useCallback((questionId: number, nowMs = Date.now()) => {
        if (activeQuestionRef.current?.questionId === questionId) {
            setCurrentQuestionId(questionId);
            return;
        }

        settleActiveQuestion(nowMs);
        const timing = ensureQuestionTiming(questionId, nowMs);
        timing.visitCount += 1;
        recordSolutionEvent(timing, { kind: "visit", order: ++eventOrder.current, at: Math.round(nowMs) });
        timing.lastVisitedAt = new Date(nowMs).toISOString();
        activeQuestionRef.current = { questionId, startedAtMs: nowMs };
        currentQuestionIdRef.current = questionId;
        setCurrentQuestionId(questionId);
    }, [ensureQuestionTiming, settleActiveQuestion]);

    const getActiveExamQuestions = () => {
        if (!examData) return [];
        if (!retakeConfig) return examData.questions;
        const activeIds = new Set(retakeConfig.questionIds);
        const scoped = examData.questions.filter(q => activeIds.has(q.id));
        return scoped.length > 0 ? scoped : examData.questions;
    };

    const buildQuestionTimingSnapshot = (questions: Question[]): QuestionTiming[] => {
        settleActiveQuestion(Date.now());
        const activeIds = new Set(questions.map(q => q.id));
        return Object.values(questionTimingRef.current)
            .filter(timing => activeIds.has(timing.questionId))
            .map(timing => ({
                questionId: timing.questionId,
                questionNumber: timing.questionNumber,
                totalTimeSec: Math.round(timing.totalMs / 1000),
                visitCount: timing.visitCount,
                revisitCount: Math.max(0, timing.visitCount - 1),
                answerChangeCount: timing.answerChangeCount,
                firstVisitedAt: timing.firstVisitedAt,
                lastVisitedAt: timing.lastVisitedAt,
                lastAnsweredAt: timing.lastAnsweredAt,
                events: timing.events?.slice(),
            }))
            .sort((a, b) => a.questionNumber - b.questionNumber);
    };

    /**
     * Single source of truth for "may the student solve right now".
     * Server-sourced exams: the server already decided (solveStatus).
     * Local exams: live client evaluation, so schedule windows (startAt/endAt)
     * keep being enforced mid-session exactly as before.
     */
    const solveAccess: SolveAccessStatus | "loading" = secureRemoteMode && examData && secureRequiresPin && !pinVerified
        ? "pin_required"
        : (examSource === "local" && examData)
        ? (() => {
            const decision = evaluateExamAccess(examData, { session: user, pinVerified });
            return decision.status === "allowed" ? "ok" : decision.status;
        })()
        : solveStatus;
    const solveAllowed = solveAccess === "ok" && interactionAllowed;

    const beginActiveAwaySession = useCallback((reason: FocusLossEvent["reason"], nowMs = Date.now()) => {
        if (submittedRef.current) return;

        const currentAwaySession = awaySessionRef.current;
        awaySessionRef.current = beginAwaySession(currentAwaySession, nowMs);
        if (currentAwaySession) return;
        const questionId = activeQuestionRef.current?.questionId || currentQuestionIdRef.current || undefined;
        const question = questionId ? getQuestionById(questionId) : undefined;
        settleActiveQuestion(nowMs);
        awaySessionContextRef.current = {
            reason,
            questionId,
            questionNumber: question?.number,
        };
    }, [getQuestionById, settleActiveQuestion]);

    const completeActiveAwaySession = useCallback((nowMs = Date.now(), flush = false): number => {
        const awaySession = awaySessionRef.current;
        const context = awaySessionContextRef.current;

        // Clear synchronously before any React update or duplicate return signal.
        awaySessionRef.current = null;
        awaySessionContextRef.current = null;

        const result = flush
            ? flushAwaySession(awaySession, nowMs)
            : finishAwaySession(awaySession, nowMs);
        if (result.count === 0 || !awaySession || !context) {
            return tabFociLostCountRef.current;
        }

        const nextCount = tabFociLostCountRef.current + 1;
        tabFociLostCountRef.current = nextCount;
        focusLossEventsRef.current.push({
            at: new Date(awaySession.startedAt).toISOString(),
            questionId: context.questionId,
            questionNumber: context.questionNumber,
            count: nextCount,
            reason: context.reason,
        });
        const message = nextCount === 1
            ? "시험 화면을 벗어난 기록이 제출 기록과 함께 선생님 화면에 표시됩니다."
            : `시험 화면 이탈이 ${nextCount}회 기록되었습니다. 답안을 확인한 뒤 계속 진행해 주세요.`;
        setTabFociLostCount(nextCount);
        setFocusWarningMessage(message);
        setShowFocusWarning(true);
        return nextCount;
    }, [setShowFocusWarning]);

    // Window focus and document visibility are two signals for one away session.
    useEffect(() => {
        if (submittedRef.current) return;
        if (!solveAllowed) return;

        const handleWindowBlur = () => {
            beginActiveAwaySession("blur");
        };

        const handleWindowFocus = () => {
            const nowMs = Date.now();
            completeActiveAwaySession(nowMs);
            if (currentQuestionIdRef.current) beginQuestionVisit(currentQuestionIdRef.current, nowMs);
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState === "hidden") {
                beginActiveAwaySession("hidden");
            } else if (document.visibilityState === "visible") {
                const nowMs = Date.now();
                completeActiveAwaySession(nowMs);
                if (currentQuestionIdRef.current) beginQuestionVisit(currentQuestionIdRef.current, nowMs);
            }
        };

        window.addEventListener("blur", handleWindowBlur);
        window.addEventListener("focus", handleWindowFocus);
        document.addEventListener("visibilitychange", handleVisibilityChange);

        return () => {
            window.removeEventListener("blur", handleWindowBlur);
            window.removeEventListener("focus", handleWindowFocus);
            document.removeEventListener("visibilitychange", handleVisibilityChange);
        };
    }, [beginActiveAwaySession, beginQuestionVisit, completeActiveAwaySession, solveAllowed]);

    useEffect(() => {
        currentQuestionIdRef.current = currentQuestionId;
    }, [currentQuestionId]);

    useEffect(() => {
        examQuestionsRef.current = examData?.questions || [];
    }, [examData]);

    const draftOwnerKey = user?.studentId || user?.guestId || persistId;
    const draftRetakeSegment = buildRetakeDraftSegment(retakeConfig);
    const DRAFT_KEY = id && draftOwnerKey
        ? studentAssignmentDraftStorageKey(
            id,
            draftOwnerKey,
            { assignmentId: assignmentId || undefined, assignmentRevision },
            draftRetakeSegment,
        ) || ""
        : "";
    const LEGACY_DRAFT_KEY = id ? `omr_draft_${id}` : "";
    const OMR_PANEL_KEY = id && draftOwnerKey ? `${OMR_PANEL_STORAGE_PREFIX}_${id}_${draftOwnerKey}_${draftRetakeSegment}` : "";

    // Dirty tracking for the drawings side of autosave: the interval fires
    // every 3s regardless, but re-serializing (JSON → base64 → IndexedDB put)
    // an unchanged, potentially large stroke payload each tick is wasted work.
    // `drawings` state is replaced on every real change, so reference identity
    // is an exact dirty check.
    const lastPersistedDrawingsRef = useRef<PdfDrawings | null>(null);
    const rawDrawingsRef = useRef<PdfDrawings | null>(null);

    const saveDraftSnapshot = useCallback(async (draftSnapshot = latestDraftRef.current) => {
        if (typeof window === "undefined") return false;
        if (!DRAFT_KEY || submittedRef.current || !draftSnapshot) return false;
        if (!solveAllowed) return false;

        const savedAt = new Date().toISOString();
        const active = activeQuestionRef.current;
        const timings = { ...questionTimingRef.current };
        if (active && timings[active.questionId]) {
            const item = timings[active.questionId];
            timings[active.questionId] = { ...item, totalMs: item.totalMs + Math.max(0, Date.now() - active.startedAtMs) };
        }
        const lightweightDraft: SolveDraft = {
            timings,
            timingSessionId: durableAttemptRef.current?.session.sessionId,
            scopeBinding: DRAFT_KEY,
            answers: draftSnapshot.answers,
            subQuestionAnswers: draftSnapshot.subQuestionAnswers,
            drawingsRef: draftSnapshot.drawingsRef,
            timeRemaining: draftSnapshot.timeRemaining,
            startedAt: draftSnapshot.startedAt,
            submissionId: draftSnapshot.submissionId,
            savedAt,
        };

        try {
            localStorage.setItem(DRAFT_KEY, JSON.stringify(lightweightDraft));
            setLastSavedAt(new Date(savedAt));
            setDraftSaveState("saved");
        } catch {
            setDraftSaveState("failed");
            if (!autosaveErrorShownRef.current) {
                autosaveErrorShownRef.current = true;
                toast.error("임시저장 실패", "브라우저 저장소가 가득 찼거나 차단되어 답안을 저장하지 못했습니다.");
            }
            return false;
        }

        try {
            const { drawingsRef, persistedDrawings } = await saveChangedDraftDrawings({
                drawings: draftSnapshot.drawings,
                lastPersistedDrawings: lastPersistedDrawingsRef.current,
                drawingsRef: draftSnapshot.drawingsRef,
                save: draftDrawings => saveJsonRecord(`draft:${encodeURIComponent(DRAFT_KEY)}:drawings`, draftDrawings),
            });
            // The helper captures the snapshot before the await, so strokes
            // landing mid-write remain dirty on the next autosave.
            lastPersistedDrawingsRef.current = persistedDrawings;

            const persistedDraft: SolveDraft = {
                ...lightweightDraft,
                drawingsRef,
            };
            localStorage.setItem(DRAFT_KEY, JSON.stringify(persistedDraft));
            if (latestDraftRef.current) {
                latestDraftRef.current = {
                    ...latestDraftRef.current,
                    drawingsRef,
                    savedAt,
                };
            }
            autosaveErrorShownRef.current = false;
            setLastSavedAt(new Date(savedAt));
            return true;
        } catch {
            if (!autosaveErrorShownRef.current) {
                autosaveErrorShownRef.current = true;
                toast.error("필기 임시저장 지연", "답안은 저장됐지만 필기 저장은 다시 시도합니다.");
            }
            return true;
        }
    }, [DRAFT_KEY, solveAllowed]);

    useEffect(() => () => {
        submissionRecoveryEpochRef.current += 1;
    }, [DRAFT_KEY]);

    const recoverIncompleteSubmission = useCallback(async () => {
        if (submissionRecoveryInFlightRef.current) return;
        const current = durableAttemptRef.current;
        const actor = getSession();
        const ownerId = actor?.studentId || actor?.guestId || "";
        if (!current || !ownerId || !DRAFT_KEY) return;
        const generation = getStudentSessionGeneration();
        const identityEpoch = getStudentSharedIdentityEpoch();
        const solvePath = `${window.location.pathname}${window.location.search}`;
        const recoveryEpoch = ++submissionRecoveryEpochRef.current;
        const isCurrent = () => submissionRecoveryEpochRef.current === recoveryEpoch
            && (getSession()?.studentId || getSession()?.guestId || "") === ownerId
            && getStudentSessionGeneration() === generation
            && getStudentSharedIdentityEpoch() === identityEpoch
            && `${window.location.pathname}${window.location.search}` === solvePath
            && durableAttemptRef.current?.session.sessionId === current.session.sessionId
            && durableAttemptRef.current?.leaseToken === current.leaseToken;
        submissionRecoveryInFlightRef.current = true;
        setSubmissionProgress("submitting");
        setSubmissionDelayed(false);
        try {
            const heartbeat = await withSubmissionTimeout(heartbeatDurableStudentAttemptSession({
                sessionId: current.session.sessionId,
                examId: current.session.examId,
                assignmentId: current.session.assignmentId,
                assignmentRevision: current.session.assignmentRevision,
                expectedLeaseEpoch: current.session.leaseEpoch,
                leaseToken: current.leaseToken,
            }));
            if (!isCurrent()) return;
            if (heartbeat.status === "submitted" && heartbeat.submittedAttemptId) {
                navigateToReview(heartbeat.submittedAttemptId);
                return;
            }
            if (heartbeat.status !== "active" || !heartbeat.revision
                || heartbeat.leaseEpoch !== current.session.leaseEpoch
                || !heartbeat.deadlineAt || !heartbeat.serverNow) {
                setSubmissionProgress(heartbeat.status === "service_unavailable" ? "answers_incomplete" : "answer_recovery_blocked");
                toast.error("응시 상태 확인 필요", "답안은 유지됩니다. 서버 연결과 응시 시간을 확인한 뒤 다시 시도해주세요.");
                return;
            }
            const ownerFingerprint = await secureSubmissionOwnerFingerprint(ownerId);
            if (!isCurrent()) return;
            const remainingSeconds = remainingAttemptSeconds(heartbeat.deadlineAt, heartbeat.serverNow, Date.now(), Date.now());
            const recovered = await recoverIncompleteSecureSubmissionForEditing(
                current.session.sessionId,
                ownerFingerprint,
                (snapshot, revision) => {
                    if (!isCurrent() || heartbeat.revision! < revision
                        || snapshot.examId !== current.session.examId
                        || snapshot.assignmentId !== current.session.assignmentId
                        || snapshot.assignmentRevision !== current.session.assignmentRevision) return false;
                    const draft: SolveDraft = {
                        scopeBinding: DRAFT_KEY,
                        answers: snapshot.answers,
                        subQuestionAnswers: snapshot.subQuestionAnswers,
                        drawingsRef: latestDraftRef.current?.drawingsRef,
                        timeRemaining: remainingSeconds,
                        startedAt: current.session.startedAt,
                        submissionId: submissionIdRef.current,
                        savedAt: new Date().toISOString(),
                    };
                    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
                    return true;
                },
            );
            if (!isCurrent()) return;
            if (recovered.status !== "recovered") {
                setSubmissionProgress("answers_incomplete");
                toast.error("답안 복구 확인 필요", "기존 답안은 유지됩니다. 이 기기의 저장 공간과 연결을 확인한 뒤 다시 시도해주세요.");
                return;
            }
            const next = {
                ...current,
                observedAtClientMs: Date.now(),
                session: {
                    ...current.session,
                    revision: heartbeat.revision,
                    leaseEpoch: heartbeat.leaseEpoch,
                    deadlineAt: heartbeat.deadlineAt,
                    serverNow: heartbeat.serverNow,
                    answers: recovered.snapshot.answers,
                    subQuestionAnswers: recovered.snapshot.subQuestionAnswers,
                },
            };
            durableAttemptRef.current = next;
            setDurableAttempt(next);
            studentAnswersRef.current = recovered.snapshot.answers;
            subQuestionAnswersRef.current = recovered.snapshot.subQuestionAnswers;
            setStudentAnswers(recovered.snapshot.answers);
            setSubQuestionAnswers(recovered.snapshot.subQuestionAnswers);
            setTimeRemaining(remainingSeconds);
            lastCheckpointFingerprintRef.current = checkpointFingerprint(recovered.snapshot.answers, recovered.snapshot.subQuestionAnswers);
            submissionConfirmationRetryRef.current = null;
            submittedRef.current = false;
            setSubmissionProgress(null);
            setSubmissionDelayed(false);
            setDraftSaveState("saved");
            setLastSavedAt(new Date());
            setIsOMRCollapsed(false);
            const firstMissing = findMissingRequiredSubQuestions(examQuestionsRef.current, recovered.snapshot.subQuestionAnswers)[0];
            if (firstMissing) beginQuestionVisit(firstMissing.questionId);
            window.requestAnimationFrame(() => {
                window.requestAnimationFrame(() => {
                    if (isCurrent() && firstMissing) focusMissingSubQuestionInput(document, firstMissing);
                });
            });
            toast.info("답안 수정 가능", "기존 답안과 필기는 유지됩니다. 필수 심화 응답을 작성한 뒤 다시 제출해주세요.");
        } catch {
            if (isCurrent()) {
                setSubmissionProgress("answers_incomplete");
                toast.error("답안 복구 지연", "기존 답안은 유지됩니다. 서버 연결을 확인한 뒤 다시 시도해주세요.");
            }
        } finally {
            submissionRecoveryInFlightRef.current = false;
        }
    }, [DRAFT_KEY, beginQuestionVisit, navigateToReview]);

    useEffect(() => {
        let cancelled = false;
        queueMicrotask(() => {
            if (cancelled) return;
            if (typeof window === "undefined" || !OMR_PANEL_KEY) {
                setHydratedOMRPanelKey("");
                return;
            }
            setHydratedOMRPanelKey("");
            const stored = window.localStorage.getItem(OMR_PANEL_KEY);
            const hasStoredPreference = stored === "collapsed" || stored === "expanded";
            const shouldStartCollapsed = window.matchMedia("(min-width: 600px)").matches;
            setIsOMRCollapsed(hasStoredPreference ? stored === "collapsed" : shouldStartCollapsed);
            setHydratedOMRPanelKey(OMR_PANEL_KEY);
        });
        return () => { cancelled = true; };
    }, [OMR_PANEL_KEY]);

    useEffect(() => {
        if (typeof window === "undefined" || !OMR_PANEL_KEY || hydratedOMRPanelKey !== OMR_PANEL_KEY) return;
        window.localStorage.setItem(OMR_PANEL_KEY, isOMRCollapsed ? "collapsed" : "expanded");
    }, [OMR_PANEL_KEY, hydratedOMRPanelKey, isOMRCollapsed]);

    /**
     * Initialize the solve workspace from a loaded exam payload. Shared by the
     * initial hydrate and the server PIN gate (the server withholds the payload
     * until the PIN passes, so PIN-gated exams fully initialize on PIN success).
     */
    const applyLoadedExam = useCallback(
        async (
            parsed: Exam & Partial<Pick<SolvableExam, "premiumCapabilities">>,
            source: ExamSource,
            session: StudentSession | null,
            pinAlreadyVerified = false,
            loadedAssignmentId = "",
            loadedAssignmentRevision?: number,
        ) => {
            try {
                // Server payloads carry an organization-plan capability. Local
                // fallback has no trusted plan source and therefore stays Free.
                setCurrentPlan(source === "server" && parsed.premiumCapabilities?.handwritingArchive ? "pro" : "free");
                parsed = stripTeacherOnlySubQuestionFields(parsed);
                setLoadError(null);
                examQuestionsRef.current = parsed.questions;
                setExamData(parsed);
                setExamSource(source);
                if (source === "local") {
                    // pinAlreadyVerified: the PIN dialog just passed for this local
                    // exam, so don't reset pinVerified back to false and re-gate it.
                    const requiresPin = examRequiresPin(parsed);
                    const effectivePinVerified = pinAlreadyVerified || !requiresPin;
                    setPinVerified(effectivePinVerified);
                } else {
                    // The server only hands out the payload once access (incl. PIN) passed.
                    setPinVerified(true);
                    setSolveStatus("ok");
                }
                setPinInput("");
                setPinError("");
                currentQuestionIdRef.current = null;
                activeQuestionRef.current = null;
                restoreTimings({}, []);
                setCurrentQuestionId(null);

                const searchParams = new URLSearchParams(window.location.search);
                const rawQuestionIds = (searchParams.get("questions") || "")
                    .split(",")
                    .map(value => Number(value.trim()))
                    .filter(value => Number.isFinite(value));
                const validQuestionIds = source === "server"
                    ? [...new Set(rawQuestionIds.filter(questionId => Number.isInteger(questionId) && questionId > 0))]
                    : rawQuestionIds.filter(questionId => parsed.questions.some(question => question.id === questionId));
                let nextRetakeConfig: RetakeConfig | null = null;
                if (validQuestionIds.length > 0) {
                    const mode = searchParams.get("mode") === "similar" ? "similar"
                        : searchParams.get("mode") === "custom" ? "custom"
                            : "wrong";
                    nextRetakeConfig = {
                        sourceAttemptId: searchParams.get("retakeFrom") || `exam:${parsed.id}`,
                        questionIds: validQuestionIds,
                        mode,
                        labels: (searchParams.get("labels") || "").split(",").filter(Boolean),
                        concepts: (searchParams.get("concepts") || "").split(",").filter(Boolean),
                    };
                    setRetakeConfig(nextRetakeConfig);
                    toast.info("재시험 모드", `${validQuestionIds.length}개 문항만 다시 풉니다.`);
                } else if (parsed.questions[0]) {
                    setRetakeConfig(null);
                }

                // Enforce schedule window (startAt/endAt)
                const now = Date.now();
                if (parsed.startAt && new Date(parsed.startAt).getTime() > now) {
                    toast.info("아직 응시 시작 전입니다", `${new Date(parsed.startAt).toLocaleString('ko-KR')}에 시작합니다.`);
                }
                if (parsed.endAt && new Date(parsed.endAt).getTime() < now) {
                    toast.error("응시 기간 종료", "이 시험의 응시 가능 기간이 지났습니다.");
                }

                // Initialize timer from duration, clamped to the schedule end so a
                // student entering near endAt isn't shown a full-duration countdown
                // that outlives the window (which strands answers at the boundary).
                if (parsed.durationMin && typeof parsed.durationMin === "number") {
                    setTimeRemaining(remainingSecondsWithinWindow(parsed.durationMin * 60, parsed.endAt, now));
                }

                // Restore draft (autosave) if present
                try {
                    const ownerKey = session?.studentId || session?.guestId || persistId;
                    const draftSegment = buildRetakeDraftSegment(nextRetakeConfig);
                    const scopedDraftKey = ownerKey ? studentAssignmentDraftStorageKey(
                        id,
                        ownerKey,
                        { assignmentId: loadedAssignmentId || undefined, assignmentRevision: loadedAssignmentRevision },
                        draftSegment,
                    ) || "" : "";
                    const legacySegmentedDraftKey = ownerKey ? `omr_draft_${id}_${ownerKey}_${draftSegment}` : "";
                    const legacyScopedDraftKey = ownerKey ? `omr_draft_${id}_${ownerKey}` : "";
                    setLegacyDraftRecoveryExport(null);
                    const recoverySessionGeneration = getStudentSessionGeneration();
                    const recoverySharedIdentityEpoch = getStudentSharedIdentityEpoch();
                    const legacyRecovery = legacySegmentedDraftKey
                        ? buildLegacyStudentDraftRecoveryExport(localStorage, {
                            legacySegmentedKey: legacySegmentedDraftKey,
                            examId: id,
                        })
                        : { status: "none" as const };
                    const canOfferLegacyRecovery = legacyRecovery.status === "available"
                        && !!session?.studentId
                        && !!recoverySessionGeneration
                        && !!recoverySharedIdentityEpoch;
                    if (canOfferLegacyRecovery) {
                        setLegacyDraftRecoveryExport({
                            fileName: legacyRecovery.fileName,
                            json: legacyRecovery.json,
                            ownerStudentId: session.studentId,
                            sessionGeneration: recoverySessionGeneration,
                            sharedIdentityEpoch: recoverySharedIdentityEpoch,
                            examId: id,
                        });
                    }
                    const migratedLegacy = scopedDraftKey && legacySegmentedDraftKey
                        ? migrateLegacyStudentDraftStorage(localStorage, {
                            canonicalKey: scopedDraftKey,
                            legacySegmentedKey: legacySegmentedDraftKey,
                        })
                        : { status: "none" as const };
                    if (migratedLegacy.status === "recovery_required") {
                        toast.info(
                            "이전 임시저장 복구 필요",
                            canOfferLegacyRecovery
                                ? "배정 범위를 확인할 수 없어 자동 복원하지 않았습니다. 원본은 보관되며 검증된 복구 파일을 직접 내려받을 수 있습니다."
                                : legacyRecovery.status === "invalid"
                                    ? "배정 범위를 확인할 수 없어 자동 복원하지 않았습니다. 원본은 보관했지만 안전한 내보내기 형식으로 확인할 수 없습니다."
                                    : "배정 범위를 확인할 수 없어 자동 복원하지 않았습니다. 현재 학생 로그인 범위를 확인할 수 없어 내보내기를 비활성화했습니다.",
                        );
                    }
                    const draftStr = migratedLegacy.value
                        || (migratedLegacy.status !== "recovery_required" && !loadedAssignmentId && !nextRetakeConfig && legacyScopedDraftKey
                            ? localStorage.getItem(legacyScopedDraftKey) : null)
                        || (migratedLegacy.status !== "recovery_required" && !loadedAssignmentId && !nextRetakeConfig
                            ? localStorage.getItem(`omr_draft_${id}`) : null);
                    if (draftStr) {
                        const draft = JSON.parse(draftStr) as Partial<SolveDraft>;
                        if (loadedAssignmentId && draft.scopeBinding !== scopedDraftKey) {
                            throw new Error("targeted draft assignment generation mismatch");
                        }
                        if (draft.scopeBinding === scopedDraftKey && !draft.timingSessionId) {
                            restoreTimings(draft, parsed.questions.map(question => question.id));
                        }
                        const restoredAnswers = draft.answers && typeof draft.answers === "object" ? draft.answers : {};
                        const restoredSubQuestionAnswers = draft.subQuestionAnswers && typeof draft.subQuestionAnswers === "object"
                            ? draft.subQuestionAnswers
                            : {};
                        if (Object.keys(restoredAnswers).length > 0) {
                            studentAnswersRef.current = restoredAnswers;
                            setStudentAnswers(restoredAnswers);
                        }
                        subQuestionAnswersRef.current = restoredSubQuestionAnswers;
                        setSubQuestionAnswers(restoredSubQuestionAnswers);
                        let loadedDrawings: unknown = null;
                        if (draft.drawingsRef) {
                            try {
                                loadedDrawings = await loadJsonRecord<PdfDrawings>(draft.drawingsRef);
                            } catch {
                                loadedDrawings = null;
                            }
                        }
                        const recovery = resolveDraftDrawings(loadedDrawings, draft.drawings, !!draft.drawingsRef);
                        if (recovery.drawings) {
                            setDrawings(recovery.drawings);
                        }
                        if (recovery.lost) {
                            toast.error("필기 복구 실패", "저장된 필기를 불러오지 못했습니다. 답안과 진행 상태는 그대로 유지됩니다.");
                        }
                        const rawRestoredTimeRemaining = typeof draft.timeRemaining === "number"
                            ? draft.timeRemaining
                            : typeof parsed.durationMin === "number"
                                ? parsed.durationMin * 60
                                : null;
                        // Clamp the restored (possibly paused/edited) timer to the
                        // schedule window so reopening a draft after endAt yields 0.
                        const restoredTimeRemaining = rawRestoredTimeRemaining === null
                            ? null
                            : remainingSecondsWithinWindow(rawRestoredTimeRemaining, parsed.endAt, now);
                        const restoredStartedAt = typeof draft.startedAt === "string" ? draft.startedAt : new Date().toISOString();
                        const restoredSubmissionId = validSubmissionId(draft.submissionId)
                            ? draft.submissionId
                            : createSubmissionId();
                        submissionIdRef.current = restoredSubmissionId;
                        if (typeof draft.timeRemaining === "number") {
                            setTimeRemaining(restoredTimeRemaining);
                        }
                        if (typeof draft.startedAt === "string") {
                            setStartedAt(restoredStartedAt);
                        }
                        latestDraftRef.current = {
                            scopeBinding: scopedDraftKey,
                            answers: restoredAnswers,
                            subQuestionAnswers: restoredSubQuestionAnswers,
                            drawings: recovery.drawings || {},
                            drawingsRef: draft.drawingsRef,
                            timeRemaining: restoredTimeRemaining,
                            startedAt: restoredStartedAt,
                            submissionId: restoredSubmissionId,
                            savedAt: typeof draft.savedAt === "string" ? draft.savedAt : new Date().toISOString(),
                        };
                        setHasResumed(true);
                    }
                } catch {
                    // ignore bad draft
                }

                const [problemPdf, answerPdf] = await Promise.all([
                    storedDataUrlToFile("problem.pdf", parsed.pdfData, parsed.pdfDataRef),
                    source === "server"
                        ? Promise.resolve(null)
                        : storedDataUrlToFile("answer_key.pdf", parsed.answerKeyPdf, parsed.answerKeyPdfRef),
                ]);
                if (problemPdf) {
                    setPdfFile(problemPdf);
                } else {
                    // No exam-attached PDF: reuse the file the student uploaded
                    // earlier this tab (e.g. entering a retake of the same exam).
                    const cachedPdf = recallSolvePdf(parsed.id);
                    if (cachedPdf) setPdfFile(cachedPdf);
                }
                if (answerPdf) setAnswerFile(answerPdf);
            } catch {
                setLoadError({
                    title: "시험 데이터를 읽지 못했습니다",
                    body: "문제지 PDF 또는 시험 설정을 불러오는 중 문제가 발생했습니다. 잠시 후 다시 열거나 선생님에게 문의해주세요.",
                });
                toast.error("시험 데이터 로드 실패", "저장된 PDF 또는 시험 설정을 읽지 못했습니다.");
            }
        },
        [id, persistId, restoreTimings],
    );

    useEffect(() => {
        const syncStudentSession = () => {
            setLegacyDraftRecoveryExport(null);
            const next = getSession();
            if (!next && durableResumeKeyRef.current) {
                clearDurableAttemptResumeCredential(window.sessionStorage, durableResumeKeyRef.current);
                durableResumeKeyRef.current = "";
            }
            setUser(next);
        };
        const syncStudentStorage = (event: StorageEvent) => {
            if (
                event.key !== STUDENT_SESSION_KEY
                && event.key !== STORAGE_KEYS.STUDENT_SESSION_BACKUP
                && event.key !== STUDENT_SHARED_IDENTITY_EPOCH_KEY
            ) return;
            syncStudentSession();
        };
        window.addEventListener(STUDENT_SESSION_CHANGED_EVENT, syncStudentSession);
        window.addEventListener("storage", syncStudentStorage);
        return () => {
            window.removeEventListener(STUDENT_SESSION_CHANGED_EVENT, syncStudentSession);
            window.removeEventListener("storage", syncStudentStorage);
        };
    }, []);

    useEffect(() => {
        let cancelled = false;
        queueMicrotask(() => {
        if (cancelled) return;
        setLegacyDraftRecoveryExport(null);
        const currentSession = getSession();
        if (currentSession) setUser(currentSession);
        const currentSearch = typeof window !== "undefined" ? window.location.search : "";
        const currentPath = typeof window !== "undefined" ? `${window.location.pathname}${currentSearch}` : "";
        const currentParams = new URLSearchParams(currentSearch);
        const linkAssignmentId = currentParams.get("assignment")?.trim() || "";
        const rawAssignmentRevision = Number(currentParams.get("assignmentRevision"));
        const linkAssignmentRevision = Number.isSafeInteger(rawAssignmentRevision) && rawAssignmentRevision > 0
            ? rawAssignmentRevision
            : undefined;
        setAssignmentId(linkAssignmentId);
        setAssignmentRevision(linkAssignmentRevision);
        const capturedInviteToken = captureExamEntryInviteFragment({
            examId: id,
            hash: window.location.hash,
            pathname: window.location.pathname,
            search: currentSearch,
            storage: window.sessionStorage,
            replaceUrl: url => window.history.replaceState(window.history.state, "", url),
        });
        const linkInviteToken = capturedInviteToken
            || readExamEntryInviteHandoff(
                window.sessionStorage,
                id,
                Date.now(),
                currentSession && !currentSession.isGuest ? currentSession.studentId : undefined,
            )
            || "";
        setCurrentSolvePath(currentPath);
        setLinkClassCode(
            currentParams.get(SOLVE_CLASS_CODE_PARAM)
            || currentParams.get("group")
            || currentParams.get("groupId")
            || currentParams.get("class")
            || ""
        );
        setEntryGroupCode("");
        setEntryGuestName("");
        setEntryError("");
        setEntryConfirmed(false);
        setSecureRemoteMode(false);
        setSecureAttemptTicket("");
        setSecureRequiresPin(false);

        const hydrateExam = async () => {
            if (!id) return;
            if (linkAssignmentId && !linkAssignmentRevision) {
                setSolveStatus("error");
                setLoadError({ title: "배정 정보를 확인할 수 없습니다", body: "선생님에게 새 시험 링크를 요청해주세요." });
                return;
            }
            setLoadError(null);
            setSolveStatus("loading");

            // Server session first — exam actions key off the signed HttpOnly
            // cookie. Never rebuild a student cookie from localStorage fields.
            let session = currentSession;
            try {
                if ((linkInviteToken || linkAssignmentId) && (!session || session.isGuest)) {
                    router.replace(buildOpaqueStudentExamLoginHref(currentPath, id));
                    return;
                }
                if (!session || session.isGuest) {
                    const issued = await issueGuestSession(session?.name);
                    if (issued.ok && issued.guestId && issued.guestId !== session?.guestId) {
                        const guestSession: StudentSession = {
                            studentId: `guest:${issued.guestId}`,
                            loginId: guestLoginIdFor(issued.guestId),
                            name: session?.name || DEFAULT_GUEST_NAME,
                            isGuest: true,
                            identityType: "guest",
                            guestId: issued.guestId,
                            groupName: session?.groupName || "Guest Mode",
                        };
                        saveSession(guestSession);
                        setUser(guestSession);
                        localStorage.setItem("omr_guest_id", issued.guestId);
                        session = guestSession;
                    }
                } else if (session.studentId && (session.workspaceId || linkInviteToken)) {
                    const validated = await validateStudentSession();
                    if (!validated.ok) {
                        router.replace(buildOpaqueStudentExamLoginHref(currentPath, id));
                        return;
                    }
                }
            } catch {
                // offline/dev — the local fallback path below still works
            }

            const res = await loadExamForSolvingClient(id, undefined, {
                server: (examId, pin) => loadExamForSolving(
                    examId,
                    pin,
                    linkInviteToken,
                    linkAssignmentId,
                    linkAssignmentRevision,
                ),
                readLocalExam,
                evaluateLocalAccess: (exam) => {
                    const requiresPin = examRequiresPin(exam);
                    const decision = evaluateExamAccess(exam, { session, pinVerified: !requiresPin });
                    return decision.status === "allowed" ? "ok" : decision.status;
                },
            });

            if (res.exam) {
                // Local-blocked states (PIN, schedule window) re-derive live from examData.
                if (res.source === "server") {
                    setSecureRemoteMode(true);
                    setSecureRequiresPin(!!res.exam.accessConfig && (
                        "hasPin" in res.exam.accessConfig
                            ? res.exam.accessConfig.hasPin
                            : !!res.exam.accessConfig.pin
                    ));
                }
                await applyLoadedExam(
                    res.exam as Exam,
                    res.source,
                    session,
                    false,
                    linkAssignmentId,
                    linkAssignmentRevision,
                );
                return;
            }

            // Compatibility gateway for deployments that still expose the
            // ticket-based student attempt RPC. The signed student-session path
            // above remains authoritative; this branch is only reached when it
            // cannot return an exam payload.
            if (res.status === "not_found" || res.status === "error" || res.status === "unauthenticated") {
                const remotePreview = await previewStudentExam(id);
                if (remotePreview.status === "available") {
                    const previewExam = clientExamFromStudentExamPreview(remotePreview.exam);
                    if (previewExam.questions.some(question => (question.subQuestions?.length || 0) > 0)) {
                        setLoadError({
                            title: "학생 로그인을 다시 확인해주세요",
                            body: "심화 응답이 있는 시험은 학생 서버 세션으로 입장해야 합니다. 처음 화면에서 다시 로그인해주세요.",
                        });
                        return;
                    }
                    setSecureRemoteMode(true);
                    setSecureRequiresPin(remotePreview.exam.access.requiresPin);
                    setSecureAttemptTicket("");
                    await applyLoadedExam(
                        previewExam as Exam,
                        "server",
                        session,
                        false,
                        linkAssignmentId,
                        linkAssignmentRevision,
                    );
                    setPinVerified(!remotePreview.exam.access.requiresPin);
                    return;
                }
            }
            if (res.status === "pin_required" || res.status === "pin_rate_limited") {
                setExamSource(res.source);
                setSolveStatus("pin_required");
                if (res.status === "pin_rate_limited") {
                    setPinError("PIN 시도 횟수를 초과했습니다. 5분 후 다시 시도해주세요.");
                }
                return;
            }
            if (res.status === "login_required" || res.status === "group_denied"
                || res.status === "not_started" || res.status === "ended" || res.status === "archived") {
                setExamSource(res.source);
                setSolveStatus(res.status);
                return;
            }
            if (res.status === "unauthenticated") {
                // A remembered student whose 12h server session ended: keep the
                // opt-in hint fresh so the login form can pre-fill, and return here.
                const expiredStudent = session && !session.isGuest ? session : null;
                if (expiredStudent) refreshStudentReturnHint(expiredStudent);
                setLoadError({
                    title: "세션을 확인하지 못했습니다",
                    body: "브라우저 쿠키가 차단되어 있거나 세션이 만료되었습니다. 새로고침해도 반복되면 처음 화면에서 다시 로그인해주세요.",
                    ...(expiredStudent && process.env.NODE_ENV !== "production"
                        ? { loginHref: buildStudentReturnLoginHref(currentPath, { reason: "expired" }) }
                        : {}),
                });
                return;
            }
            setLoadError(res.status === "not_found"
                ? {
                    title: "시험을 찾을 수 없습니다",
                    body: "링크가 잘못됐거나 선생님이 시험을 삭제했을 수 있습니다. 받은 링크를 다시 확인해주세요.",
                }
                : {
                    title: "시험을 불러올 수 없습니다",
                    body: "네트워크 상태를 확인한 뒤 잠시 후 다시 시도해주세요.",
                });
        };

        hydrateExam();
        });
        return () => { cancelled = true; };
    }, [applyLoadedExam, id, router]);

    // Show resume banner once after initial load
    useEffect(() => {
        if (hasResumed) {
            toast.info("임시저장 복원됨", "이전에 풀던 답안을 불러왔습니다.");
        }
    }, [hasResumed]);

    useEffect(() => {
        studentAnswersRef.current = studentAnswers;
        subQuestionAnswersRef.current = subQuestionAnswers;
        rawDrawingsRef.current = drawings;
        if (!submissionIdRef.current) submissionIdRef.current = createSubmissionId();
        latestDraftRef.current = {
            scopeBinding: DRAFT_KEY,
            answers: studentAnswers,
            subQuestionAnswers,
            drawings,
            drawingsRef: latestDraftRef.current?.drawingsRef,
            timeRemaining,
            startedAt,
            submissionId: submissionIdRef.current,
            savedAt: new Date().toISOString(),
        };
    }, [DRAFT_KEY, studentAnswers, subQuestionAnswers, drawings, timeRemaining, startedAt]);

    // The database revision is the cross-device source of truth. Only changed
    // answer snapshots are checkpointed; heartbeat renewals do not increment it.
    const reconcileDurableConflict = useCallback(async (current: DurableSolveAttempt) => {
        const result = await observeLatestAttemptSession(current.leaseToken, currentLeaseToken => (
            openDurableStudentAttemptSession({
                examId: id,
                attemptTicket: secureAttemptTicket,
                pin: pinRef.current || undefined,
                currentLeaseToken,
                requestedAssignmentId: assignmentId || undefined,
                requestedAssignmentRevision: assignmentRevision,
                requestedRetake: retakeConfig || undefined,
            })
        ));
        if (result.status === "active") {
            const next = {
                session: result.session,
                leaseToken: result.leaseToken,
                observedAtClientMs: Date.now(),
            };
            durableAttemptRef.current = next;
            setDurableAttempt(next);
            setLeaseConflict(null);
            return;
        }
        if (result.status === "lease_conflict") {
            setLeaseConflict({
                session: result.session,
                leaseToken: "",
                observedAtClientMs: Date.now(),
            });
            return;
        }
        if (result.status === "submitted") {
            const attemptId = result.session.submittedAttemptId;
            if (attemptId) navigateToReview(attemptId);
            return;
        }
        setDurableSyncError("다른 기기의 최신 응시 상태를 확인하지 못했습니다. 잠시 후 다시 시도해주세요.");
    }, [assignmentId, assignmentRevision, id, navigateToReview, retakeConfig, secureAttemptTicket]);

    useEffect(() => {
        if (!durableAttempt || !entryConfirmed || submittedRef.current) return;
        let cancelled = false;
        let timeoutId: number | null = null;
        const scheduleNext = () => {
            const current = durableAttemptRef.current;
            if (cancelled || !current) return;
            timeoutId = window.setTimeout(
                runCheckpoint,
                studentAttemptSyncDelayMs(current.session.sessionId, "checkpoint"),
            );
        };
        const runCheckpoint = async () => {
            try {
                const current = durableAttemptRef.current;
                if (
                    !current
                    || checkpointInFlightRef.current
                    || submittedRef.current
                ) return;
                const answerFingerprint = checkpointFingerprint(
                    studentAnswersRef.current,
                    subQuestionAnswersRef.current,
                );
                const activeCheckpointDrawings = compactDrawings(rawDrawingsRef.current || {});
                const handwritingFingerprint = handwritingCheckpointFingerprint(activeCheckpointDrawings);
                const answerChanged = answerFingerprint !== lastCheckpointFingerprintRef.current;
                const nowMs = Date.now();
                const handwritingDue = handwritingFingerprint !== lastHandwritingCheckpointFingerprintRef.current
                    && nowMs - lastHandwritingCheckpointAtRef.current >= STUDENT_ATTEMPT_HANDWRITING_CHECKPOINT_MS;
                if (!answerChanged && !handwritingDue) return;
                const progress = buildStudentAttemptProgressPayload(
                    currentQuestionIdRef.current,
                    activeCheckpointDrawings,
                    handwritingDue,
                );
                checkpointInFlightRef.current = true;
                checkpointStartedAtRef.current = Date.now();
                try {
                    const result = await checkpointDurableStudentAttemptSession({
                        sessionId: current.session.sessionId,
                        examId: current.session.examId,
                        assignmentId: current.session.assignmentId,
                        assignmentRevision: current.session.assignmentRevision,
                        expectedRevision: current.session.revision,
                        expectedLeaseEpoch: current.session.leaseEpoch,
                        leaseToken: current.leaseToken,
                        answers: studentAnswersRef.current,
                        subQuestionAnswers: subQuestionAnswersRef.current,
                        progressPayload: progress.payload,
                    });
                    const observedAtClientMs = Date.now();
                    lastCheckpointLeaseRenewedAtRef.current = leaseRenewedAtAfterSyncResult(
                        lastCheckpointLeaseRenewedAtRef.current,
                        result.status,
                        observedAtClientMs,
                    );
                    if (result.status === "active") {
                        const next = { ...current, session: result.session, observedAtClientMs };
                        durableAttemptRef.current = next;
                        setDurableAttempt(next);
                        if (answerChanged) lastCheckpointFingerprintRef.current = answerFingerprint;
                        if (handwritingDue) {
                            lastHandwritingCheckpointFingerprintRef.current = handwritingFingerprint;
                            lastHandwritingCheckpointAtRef.current = observedAtClientMs;
                        }
                        setDurableSyncError(progress.status === "too_large"
                            ? "필기량이 기기 전환 동기화 한도를 넘었습니다. 이 기기의 필기는 유지되지만 다른 기기에서는 마지막 안전 저장본까지만 복원됩니다."
                            : "");
                    } else if (result.status === "lease_conflict") {
                        await reconcileDurableConflict(current);
                    } else if (result.status === "expired") {
                        setTimeRemaining(0);
                        setDurableSyncError("응시 시간이 종료되어 서버가 세션을 닫았습니다.");
                    } else {
                        setDurableSyncError("답안 동기화가 중단되었습니다. 새로고침해 서버 답안을 다시 불러오세요.");
                    }
                } catch {
                    setDurableSyncError("네트워크 문제로 답안 동기화가 지연되고 있습니다. 이 화면을 닫지 마세요.");
                } finally {
                    checkpointInFlightRef.current = false;
                    checkpointStartedAtRef.current = null;
                }
            } finally {
                scheduleNext();
            }
        };
        scheduleNext();
        return () => {
            cancelled = true;
            if (timeoutId !== null) window.clearTimeout(timeoutId);
        };
    }, [durableAttempt, entryConfirmed, reconcileDurableConflict]);

    useEffect(() => {
        if (!durableAttempt || !entryConfirmed || submittedRef.current) return;
        let cancelled = false;
        let timeoutId: number | null = null;
        const scheduleNext = () => {
            const current = durableAttemptRef.current;
            if (cancelled || !current) return;
            timeoutId = window.setTimeout(
                runHeartbeat,
                studentAttemptSyncDelayMs(current.session.sessionId, "heartbeat"),
            );
        };
        const runHeartbeat = async () => {
            try {
                const current = durableAttemptRef.current;
                const nowMs = Date.now();
                if (
                    !current
                    || heartbeatInFlightRef.current
                    || submittedRef.current
                    || shouldDeferHeartbeatForCheckpoint(checkpointStartedAtRef.current, nowMs)
                    || !shouldSendStudentAttemptHeartbeat(lastCheckpointLeaseRenewedAtRef.current, nowMs)
                ) return;
                heartbeatInFlightRef.current = true;
                try {
                    const result = await heartbeatDurableStudentAttemptSession({
                        sessionId: current.session.sessionId,
                        examId: current.session.examId,
                        assignmentId: current.session.assignmentId,
                        assignmentRevision: current.session.assignmentRevision,
                        expectedLeaseEpoch: current.session.leaseEpoch,
                        leaseToken: current.leaseToken,
                    });
                    if (result.status === "active" && result.serverNow && result.deadlineAt) {
                        const observedAtClientMs = Date.now();
                        const next = {
                            ...current,
                            observedAtClientMs,
                            session: {
                                ...current.session,
                                revision: result.revision || current.session.revision,
                                leaseEpoch: result.leaseEpoch || current.session.leaseEpoch,
                                serverNow: result.serverNow,
                                deadlineAt: result.deadlineAt,
                            },
                        };
                        durableAttemptRef.current = next;
                        setDurableAttempt(next);
                        setTimeRemaining(remainingAttemptSeconds(
                            result.deadlineAt,
                            result.serverNow,
                            observedAtClientMs,
                            observedAtClientMs,
                        ));
                    } else if (result.status === "lease_conflict") {
                        await reconcileDurableConflict(current);
                    } else if (result.status === "expired") {
                        setTimeRemaining(0);
                    }
                } catch {
                    setDurableSyncError("서버 연결을 다시 확인하고 있습니다. 답안은 화면과 기기에 유지됩니다.");
                } finally {
                    heartbeatInFlightRef.current = false;
                }
            } finally {
                scheduleNext();
            }
        };
        scheduleNext();
        return () => {
            cancelled = true;
            if (timeoutId !== null) window.clearTimeout(timeoutId);
        };
    }, [durableAttempt, entryConfirmed, reconcileDurableConflict]);

    // Autosave draft every 3s. Keep this interval independent from the ticking timer.
    useEffect(() => {
        if (!DRAFT_KEY) return;
        if (!solveAllowed) return;

        const handleVisibilityChange = () => {
            if (document.visibilityState === "hidden") void saveDraftSnapshot();
        };
        const handlePageHide = () => {
            void saveDraftSnapshot();
        };

        const intervalId = window.setInterval(() => { void saveDraftSnapshot(); }, AUTOSAVE_INTERVAL_MS);
        window.addEventListener("pagehide", handlePageHide);
        window.addEventListener("visibilitychange", handleVisibilityChange);

        return () => {
            window.clearInterval(intervalId);
            window.removeEventListener("pagehide", handlePageHide);
            window.removeEventListener("visibilitychange", handleVisibilityChange);
        };
    }, [DRAFT_KEY, saveDraftSnapshot, solveAllowed]);

    // Warn on tab close if there are unsaved answers
    useEffect(() => {
        const onBeforeUnload = (e: BeforeUnloadEvent) => {
            if (submittedRef.current) return;
            if (Object.keys(studentAnswers).length === 0 && Object.keys(subQuestionAnswers).length === 0 && !hasDrawings(drawings)) return;
            e.preventDefault();
            e.returnValue = "";
        };
        window.addEventListener("beforeunload", onBeforeUnload);
        return () => window.removeEventListener("beforeunload", onBeforeUnload);
    }, [studentAnswers, subQuestionAnswers, drawings]);

    const handleAnswerClick = (qId: number, optionIndex: number, nowMs: number) => {
        if (submittedRef.current) return;
        beginQuestionVisit(qId, nowMs);
        const previousAnswers = studentAnswersRef.current;
        // Clicking the already-selected option clears it, so a mis-tap can be
        // returned to 미응답 (unanswered) — blank must stay distinct from wrong
        // for review, retake targeting and teacher analytics.
        const numeric = getQuestionById(qId)?.answerType === "numeric";
        const isUnmark = numeric ? optionIndex === 0 : previousAnswers[qId] === optionIndex;
        if (numeric && (previousAnswers[qId] ?? 0) === optionIndex) return;
        if (previousAnswers[qId] !== optionIndex || isUnmark) {
            const timing = ensureQuestionTiming(qId, nowMs);
            const stamp = { order: ++eventOrder.current, at: Math.round(nowMs) };
            recordSolutionEvent(timing, isUnmark ? { ...stamp, kind: "clear" } : { ...stamp, kind: "answer", value: optionIndex });
            timing.answerChangeCount += 1;
            timing.lastAnsweredAt = new Date(nowMs).toISOString();
        }

        let nextAnswers: Record<number, number>;
        if (isUnmark) {
            nextAnswers = { ...previousAnswers };
            delete nextAnswers[qId];
        } else {
            nextAnswers = { ...previousAnswers, [qId]: optionIndex };
        }
        const nextDraft: SolveDraft = {
            scopeBinding: DRAFT_KEY,
            answers: nextAnswers,
            subQuestionAnswers: subQuestionAnswersRef.current,
            drawings,
            drawingsRef: latestDraftRef.current?.drawingsRef,
            timeRemaining,
            startedAt,
            submissionId: submissionIdRef.current || createSubmissionId(),
            savedAt: new Date().toISOString(),
        };
        submissionIdRef.current = nextDraft.submissionId;
        studentAnswersRef.current = nextAnswers;
        latestDraftRef.current = nextDraft;
        setStudentAnswers(nextAnswers);
        void saveDraftSnapshot(nextDraft);
    };

    const handleSubQuestionAnswer = (questionId: number, subQuestionId: string, body: string, maxLength: number) => {
        if (submittedRef.current) return;
        const trimmedToLimit = body.slice(0, maxLength);
        const current = subQuestionAnswersRef.current;
        let questionAnswers = { ...(current[questionId] || {}) };
        if (trimmedToLimit.trim()) {
            questionAnswers = { ...questionAnswers, [subQuestionId]: {
                schemaVersion: 1,
                body: trimmedToLimit,
                answeredAt: new Date().toISOString(),
                reviewStatus: 'needs_review',
            } };
        } else {
            delete questionAnswers[subQuestionId];
        }
        const next = { ...current };
        if (Object.keys(questionAnswers).length > 0) next[questionId] = questionAnswers;
        else delete next[questionId];
        subQuestionAnswersRef.current = next;
        setSubQuestionAnswers(next);
    };

    const handleQuestionClick = (qId: number) => {
        beginQuestionVisit(qId);
        if (examData) {
            const activeQuestion = getActiveExamQuestions().find(q => q.id === qId);
            const q = activeQuestion || examData.questions.find(q => q.id === qId);
            // Keep the answer pane open when this question asks for a written
            // response; plain OMR questions still return focus to the PDF.
            setIsOMRCollapsed(true);
            if (q?.subQuestions?.length || q?.answerType === "numeric") setIsOMRCollapsed(false);
            const focusAnchor = q?.pdfLocation
                ? q.pdfLocation
                : q?.pdfRegion
                    ? {
                        page: q.pdfRegion.page,
                        x: q.pdfRegion.x + q.pdfRegion.width / 2,
                        y: q.pdfRegion.y + q.pdfRegion.height / 2,
                    }
                    : null;
            if (focusAnchor) {
                setPdfCurrentPage(focusAnchor.page);
                pdfFocusRequestIdRef.current += 1;
                setPdfFocusTarget({
                    page: focusAnchor.page,
                    x: focusAnchor.x,
                    y: focusAnchor.y,
                    key: pdfFocusRequestIdRef.current,
                });
            }
        }
    };

    const handleStudentPdfUpload = (file: File) => {
        rememberSolvePdf(id, file);
        setPdfFile(file);
    };

    const handleDrawingsChange = (page: number, newPaths: string[]) => {
        if (submittedRef.current) return;
        if (!handwritingNoticeShownRef.current && newPaths.length > 0 && !canArchiveHandwriting(currentPlan)) {
            handwritingNoticeShownRef.current = true;
            toast.info("필기는 임시로만 유지됩니다", "Free 플랜에서는 제출 후 필기 원본이 보관되지 않습니다. 답안 채점에는 영향이 없습니다.");
        }
        setDrawings(prev => ({ ...prev, [page]: newPaths }));
    };

    const toggleOMRPanel = useCallback(() => {
        setIsOMRCollapsed(prev => !prev);
    }, []);

    const createGuestSubmitter = useCallback(async (
        name: string,
        group?: ExamGuestEntryGroup | null,
    ): Promise<StudentSession | null> => {
        // Server-issued guest identity: reuses a valid guest cookie (keeping the
        // guestId stable) and refreshes its display name. Device-local id only
        // as the offline/dev fallback.
        let guestId = "";
        try {
            const issued = await issueGuestSession(name.trim() || undefined);
            if (issued.ok && issued.guestId) guestId = issued.guestId;
        } catch {
            // offline/dev — fall back to the device-local guest id
        }
        if (!guestId) guestId = getOrCreateGuestId();
        if (!guestId) {
            setEntryError("게스트 세션을 안전하게 시작하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요.");
            return null;
        }
        const submitter: StudentSession = {
            studentId: `guest:${guestId}`,
            loginId: guestLoginIdFor(guestId),
            name: name.trim() || DEFAULT_GUEST_NAME,
            isGuest: true,
            identityType: 'guest',
            guestId,
            groupId: group?.groupId,
            groupName: group?.groupName || 'Guest',
        };
        saveSession(submitter);
        setUser(submitter);
        localStorage.setItem("omr_guest_id", guestId);
        return submitter;
    }, []);

    const beginConfirmedEntry = useCallback(() => {
        if (!examData) return;
        setEntryError("");
        setEntryConfirmed(true);
        if (!hasResumed) {
            setStartedAt(new Date().toISOString());
        }
        const firstQuestionId = retakeConfig?.questionIds[0] || examData.questions[0]?.id;
        if (firstQuestionId) beginQuestionVisit(firstQuestionId);
    }, [beginQuestionVisit, examData, hasResumed, retakeConfig]);

    const applyDurableAttempt = useCallback((
        session: StudentAttemptSessionState,
        leaseToken: string,
        snapshotExam?: Exam,
    ) => {
        const observedAtClientMs = Date.now();
        const next = { session, leaseToken, observedAtClientMs };
        durableAttemptRef.current = next;
        setDurableAttempt(next);
        setLeaseConflict(null);
        try {
            const draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || "{}") as Partial<SolveDraft>;
            if (draft.scopeBinding === DRAFT_KEY && draft.timingSessionId === session.sessionId) {
                restoreTimings(draft, session.allowedQuestionIds);
            }
        } catch {
            // An unreadable local log must never interfere with authoritative answers.
        }
        studentAnswersRef.current = session.answers;
        subQuestionAnswersRef.current = session.subQuestionAnswers;
        const restoredDrawings = handwritingCheckpointDrawings(
            session.progressPayload.handwritingCheckpoint,
        ) || {};
        rawDrawingsRef.current = restoredDrawings;
        setStudentAnswers(session.answers);
        setSubQuestionAnswers(session.subQuestionAnswers);
        setDrawings(restoredDrawings);
        const allowedQuestionIds = new Set(session.allowedQuestionIds);
        setExamData(currentExam => {
            const sourceExam = snapshotExam || currentExam;
            if (!sourceExam) return currentExam;
            const scopedExam = {
                ...sourceExam,
                questions: sourceExam.questions.filter(question => allowedQuestionIds.has(question.id)),
            };
            examQuestionsRef.current = scopedExam.questions;
            return scopedExam;
        });
        setStartedAt(session.startedAt);
        setTimeRemaining(remainingAttemptSeconds(
            session.deadlineAt,
            session.serverNow,
            observedAtClientMs,
            observedAtClientMs,
        ));
        lastCheckpointFingerprintRef.current = checkpointFingerprint(
            session.answers,
            session.subQuestionAnswers,
        );
        lastHandwritingCheckpointFingerprintRef.current = handwritingCheckpointFingerprint(restoredDrawings);
        lastHandwritingCheckpointAtRef.current = observedAtClientMs;
        setHasResumed(
            Object.keys(session.answers).length > 0
            || Object.keys(session.subQuestionAnswers).length > 0
            || hasDrawings(restoredDrawings),
        );
        setDurableSyncError("");
    }, [DRAFT_KEY, restoreTimings]);

    const beginSecureEntry = async (submitter: StudentSession) => {
        if (!examData) return false;
        const result = await openStudentExam({
            examId: examData.id,
            assignmentId: assignmentId || undefined,
            assignmentRevision,
            pin: pinInput,
            retake: retakeConfig ? {
                sourceAttemptId: retakeConfig.sourceAttemptId,
                mode: retakeConfig.mode,
                questionIds: retakeConfig.questionIds,
            } : undefined,
            student: {
                studentId: submitter.studentId || submitter.guestId || persistId,
                studentName: submitter.name,
                identityType: submitter.identityType || (submitter.isGuest ? "guest" : "temporary"),
                groupId: submitter.groupId,
                groupName: submitter.groupName,
                guestId: submitter.guestId,
            },
        });
        if (result.status !== "allowed") {
            if (result.status === "pin_required") {
                setPinVerified(false);
                setPinError("PIN이 일치하지 않습니다.");
            } else {
                const message = result.status === "group_denied"
                    ? "현재 학생 또는 반 정보가 이 시험의 배포 대상과 일치하지 않습니다."
                    : result.status === "login_required"
                        ? "학생 로그인이 필요합니다."
                        : result.status === "invalid_questions"
                            ? "재시험 링크의 문항 범위가 올바르지 않습니다. 선생님에게 새 링크를 요청해주세요."
                        : result.status === "unsupported_retake"
                            ? "유사·선택 재시험은 아직 서버에서 지원되지 않습니다. 오답 재시험을 이용해주세요."
                        : result.status === "not_started"
                            ? "아직 응시 시작 전입니다."
                            : result.status === "ended"
                                ? "응시 기간이 종료되었습니다."
                                : result.status === "archived"
                                    ? "보관된 시험은 응시할 수 없습니다."
                                    : "시험 서버에 연결하지 못했습니다. 잠시 후 다시 시도해주세요.";
                setEntryError(message);
            }
            return false;
        }

        const safeExam = clientExamFromStudentSolveExam(result.exam);
        setExamData(safeExam);
        examQuestionsRef.current = safeExam.questions;
        saveLocalExam(safeExam);
        setSecureRequiresPin(result.exam.access.requiresPin);
        setPinVerified(true);
        setEntryError("");
        const actorId = submitter.studentId || submitter.guestId || persistId;
        const retakeSegment = retakeConfig
            ? `${retakeConfig.mode}:${retakeConfig.sourceAttemptId}:${retakeConfig.questionIds.join(",")}`
            : "base";
        const resumeKey = durableAttemptResumeKey({
            examId: result.exam.id,
            actorId,
            assignmentId: assignmentId || undefined,
            assignmentRevision,
            retakeSegment,
        });
        if (!resumeKey) {
            setEntryError("배정 정보를 확인할 수 없습니다. 선생님에게 새 링크를 요청해주세요.");
            return false;
        }
        durableResumeKeyRef.current = resumeKey;
        const storedResume = readDurableAttemptResumeCredential(window.sessionStorage, resumeKey);
        let attemptTicket = storedResume?.ticket || result.ticket;
        let durable = await openDurableStudentAttemptSession({
            examId: result.exam.id,
            attemptTicket,
            pin: pinInput,
            currentLeaseToken: storedResume?.leaseToken,
            requestedAssignmentId: assignmentId || undefined,
            requestedAssignmentRevision: assignmentRevision,
            requestedRetake: retakeConfig || undefined,
        });
        if (durable.status === "invalid" && storedResume) {
            clearDurableAttemptResumeCredential(window.sessionStorage, resumeKey);
            attemptTicket = result.ticket;
            durable = await openDurableStudentAttemptSession({
                examId: result.exam.id,
                attemptTicket,
                pin: pinInput,
                requestedAssignmentId: assignmentId || undefined,
                requestedAssignmentRevision: assignmentRevision,
                requestedRetake: retakeConfig || undefined,
            });
        }
        setSecureAttemptTicket(attemptTicket);
        if (durable.status === "submitted" && "session" in durable) {
            clearDurableAttemptResumeCredential(window.sessionStorage, resumeKey);
            const attemptId = durable.session.submittedAttemptId;
            if (attemptId) navigateToReview(attemptId);
            return false;
        }
        if (durable.status === "lease_conflict" && "session" in durable) {
            if ("exam" in durable) {
                const conflictExam = durable.exam as Exam;
                setExamData(conflictExam);
                examQuestionsRef.current = conflictExam.questions;
            }
            const conflictSession = durable.session as StudentAttemptSessionState;
            const conflict = {
                session: conflictSession,
                leaseToken: "",
                observedAtClientMs: Date.now(),
            };
            setLeaseConflict(conflict);
            return false;
        }
        if (durable.status !== "active") {
            setEntryError("서버 응시 세션을 시작하지 못했습니다. 잠시 후 다시 시도해주세요.");
            return false;
        }
        const durableExam = durable.exam as Exam;
        writeDurableAttemptResumeCredential(window.sessionStorage, resumeKey, {
            ticket: attemptTicket,
            leaseToken: durable.leaseToken,
        });
        applyDurableAttempt(durable.session, durable.leaseToken, durableExam);
        setEntryConfirmed(true);
        try {
            const ownerFingerprint = await secureSubmissionOwnerFingerprint(actorId);
            const queuedSubmission = await readSecureSubmission(durable.session.sessionId);
            if (
                queuedSubmission?.ownerFingerprint === ownerFingerprint
                && Date.parse(queuedSubmission.expiresAt) > Date.now()
            ) {
                submittedRef.current = true;
                setSubmissionProgress(queuedSubmission.state === "blocked"
                    ? queuedSubmission.blockReason === "answers_incomplete" ? "answers_incomplete" : "blocked"
                    : "queued");
            }
        } catch {
            // The secure outbox is checked again by the app-wide recovery loop.
        }
        const progressQuestionId = Number(durable.session.progressPayload.currentQuestionId);
        const firstQuestionId = durable.session.allowedQuestionIds.includes(progressQuestionId)
            ? progressQuestionId
            : durable.session.allowedQuestionIds[0] || safeExam.questions[0]?.id;
        if (firstQuestionId) beginQuestionVisit(firstQuestionId);
        return true;
    };

    const continueWithLeaseTakeover = async () => {
        const conflict = leaseConflict;
        if (!conflict || takeoverPending) return;
        setTakeoverPending(true);
        const result = await takeoverDurableStudentAttemptSession(
            takeoverRequestFromLatestSession(conflict.session),
        );
        setTakeoverPending(false);
        if (result.status !== "active") {
            setEntryError("다른 기기의 상태가 변경되었습니다. 시험 입장을 다시 시도해주세요.");
            setLeaseConflict(null);
            return;
        }
        if (durableResumeKeyRef.current && secureAttemptTicket) {
            writeDurableAttemptResumeCredential(window.sessionStorage, durableResumeKeyRef.current, {
                ticket: secureAttemptTicket,
                leaseToken: result.leaseToken,
            });
        }
        applyDurableAttempt(result.session, result.leaseToken);
        setEntryConfirmed(true);
        const progressQuestionId = Number(result.session.progressPayload.currentQuestionId);
        const firstQuestionId = result.session.allowedQuestionIds.includes(progressQuestionId)
            ? progressQuestionId
            : result.session.allowedQuestionIds[0] || examQuestionsRef.current[0]?.id;
        if (firstQuestionId) beginQuestionVisit(firstQuestionId);
    };

    const continueEntryAsStudent = async () => {
        if (!examData || !user || user.isGuest) return;
        if (secureRemoteMode) {
            await beginSecureEntry(user);
            return;
        }
        const decision = evaluateExamAccess(examData, { session: user, pinVerified });
        if (decision.status !== "allowed") {
            setEntryError("현재 학생 정보가 이 시험의 대상과 맞지 않습니다. 학생 홈에서 다시 로그인하거나 게스트로 입장하세요.");
            return;
        }
        beginConfirmedEntry();
    };

    const continueEntryAsGuest = async () => {
        if (!examData) return;
        const isGroupExam = examData.accessConfig?.type === "group";
        const requestedGroupCode = entryGroupCode || linkClassCode;
        const guestGroup = isGroupExam
            ? secureRemoteMode
                ? requestedGroupCode.trim()
                    ? { groupId: requestedGroupCode.trim(), groupName: requestedGroupCode.trim() }
                    : null
                : resolveExamGuestGroup(examData, requestedGroupCode, true)
            : null;

        if (isGroupExam && !guestGroup) {
            setEntryError("반 코드가 이 시험의 배포 대상과 일치하지 않습니다.");
            return;
        }

        const submitter = await createGuestSubmitter(entryGuestName, guestGroup);
        if (!submitter) return;
        if (secureRemoteMode) {
            await beginSecureEntry(submitter);
            return;
        }
        const decision = evaluateExamAccess(examData, { session: submitter, pinVerified });
        if (decision.status !== "allowed") {
            const copy = accessDecisionCopy(decision);
            setEntryError(copy.body);
            return;
        }
        beginConfirmedEntry();
    };

    // A logged-in student who already chose this exam one screen earlier — the
    // dashboard "시작" button, a login whose next= was this exam, or a retake
    // link from their own review — skips the entry-confirm dialog: re-asking
    // "학생으로 시험 보기" is pure friction. Entry still goes through
    // continueEntryAsStudent, i.e. openStudentExam on the server or
    // evaluateExamAccess locally; a failure falls back to the dialog with the
    // error. PIN exams never reach this point before the PIN screen passes.
    // A direct link with no recorded intent keeps the dialog, so a shared
    // device cannot silently attribute the exam to whoever is logged in.
    const isOwnRetakeEntry = (session: StudentSession): boolean => {
        const retakeFrom = new URLSearchParams(window.location.search).get("retakeFrom") || "";
        if (!retakeFrom || retakeFrom.includes(":")) return false;
        const sourceAttempt = readLocalAttempts().find(candidate => candidate.id === retakeFrom);
        return !!sourceAttempt && attemptBelongsToSession(sourceAttempt, session);
    };
    const autoEntryEligible = !entryConfirmed && !!examData && !!user && !user.isGuest && solveAccess === "ok";
    const autoEntryTarget = autoEntryEligible && examData && user
        ? { examId: examData.id, assignmentId: assignmentId || undefined, studentId: user.studentId }
        : null;
    const autoEntryCandidate = autoEntryState === "idle" && !!autoEntryTarget && !!user
        && (isOwnRetakeEntry(user) || hasSolveEntryIntent(autoEntryTarget));
    const autoEntryAttemptedRef = useRef(false);
    useEffect(() => {
        if (autoEntryAttemptedRef.current || !autoEntryCandidate || !autoEntryTarget) return;
        autoEntryAttemptedRef.current = true;
        const target = autoEntryTarget;
        queueMicrotask(() => {
            setAutoEntryState("entering");
            void continueEntryAsStudent()
                .catch(() => {
                    setEntryError("시험을 여는 중 문제가 생겼습니다. 다시 시도해주세요.");
                })
                .finally(() => {
                    // One-shot: burn the intent only now, so no render in
                    // between can see "no intent" while entry is still running.
                    consumeSolveEntryIntent(target);
                    setAutoEntryState("settled");
                });
        });
    });

    const switchToAnotherStudent = async () => {
        if (switchingStudent) return;
        setSwitchingStudent(true);
        // Clear the signed cookie first: with it still present the login page
        // restores this student and redirects straight back here.
        let cleared = false;
        try {
            cleared = (await clearStudentServerSession()).ok;
        } catch {
            cleared = false;
        }
        if (!cleared) {
            setSwitchingStudent(false);
            setEntryError("로그아웃하지 못했습니다. 네트워크를 확인한 뒤 다시 시도해주세요.");
            return;
        }
        // "내가 아니에요" also forgets the remembered name/class on this device.
        clearStudentReturnHint();
        clearSession();
        router.push(currentSolvePath
            ? `/?role=student&next=${encodeURIComponent(currentSolvePath)}`
            : "/?role=student");
    };

    const handleSubmitInternal = async (autoSubmitted = false, overrideSubmitter?: StudentSession) => {
        if (!examData) return;
        if (submittedRef.current) return;

        let submitter = overrideSubmitter || user;
        if (solveAccess !== "ok") {
            if (solveAccess === "login_required") {
                toast.error("로그인 필요", "이 시험은 지정된 반 학생만 응시할 수 있습니다.");
                router.push(buildStudentLoginHref());
                return;
            }
            const copy = accessDecisionCopy({ status: solveAccess } as ExamAccessDecision);
            toast.error(copy.title, copy.body);
            return;
        }

        if (!submitter) {
            if (autoSubmitted) {
                submitter = await createGuestSubmitter(DEFAULT_GUEST_NAME);
                if (!submitter) return;
            } else {
                setGuestName("");
                setGuestSubmitPending({ autoSubmitted });
                return;
            }
        }

        submittedRef.current = true;
        setSubmissionDelayed(false);
        setSubmissionProgress("submitting");

        const resetFailedSubmission = () => {
            submissionConfirmationRetryRef.current = null;
            submittedRef.current = false;
            setSubmissionProgress(null);
            setSubmissionDelayed(false);
        };

        // A timer submission can happen while the page is still hidden. Flush
        // before building either server or local attempt metadata, and use the
        // synchronously derived count instead of waiting for React state.
        const submissionAwayCount = completeActiveAwaySession(Date.now(), true);
        const activeExamQuestions = getActiveExamQuestions();
        const questionTimings = buildQuestionTimingSnapshot(activeExamQuestions);
        const submissionAnswers = { ...studentAnswersRef.current };
        const submissionSubQuestionAnswers = Object.fromEntries(
            Object.entries(subQuestionAnswersRef.current).map(([questionId, answers]) => [
                questionId,
                Object.fromEntries(
                    Object.entries(answers).map(([subQuestionId, answer]) => [subQuestionId, { ...answer }]),
                ),
            ]),
        ) as SubQuestionAnswers;
        const submissionQuestionTimings = questionTimings.map(timing => ({ ...timing }));
        const submissionFocusLossEvents = focusLossEventsRef.current.map(event => ({ ...event }));
        const submissionPin = pinRef.current || undefined;

        const submissionId = submissionIdRef.current || createSubmissionId();
        submissionIdRef.current = submissionId;
        const attemptId = submissionId;
        const activeDrawings = compactDrawings(drawings);
        const activeDrawingStrokeCount = drawingStrokeCount(activeDrawings);
        const activeDrawingPageCount = Object.keys(activeDrawings).length;
        const questionDrawings = summarizeQuestionDrawings(examData.questions, activeDrawings);
        const canStoreHandwriting = canArchiveHandwriting(currentPlan);

        if (secureRemoteMode) {
            if (!secureAttemptTicket) {
                resetFailedSubmission();
                toast.error("응시 세션 만료", "시험 입장 정보를 다시 확인해주세요.");
                return;
            }
            let result: Awaited<ReturnType<typeof submitDurableStudentAttemptSession>>;
            const current = durableAttemptRef.current;
            const ownerId = submitter.studentId || submitter.guestId || "";
            if (!current || !ownerId) {
                resetFailedSubmission();
                await saveDraftSnapshot();
                toast.error("제출 보관 실패", "안전한 응시 세션을 확인하지 못했습니다. 시험에 다시 입장한 뒤 제출해주세요.");
                return;
            }
            let durablyQueued = false;
            try {
                const submissionProgress = buildStudentAttemptProgressPayload(
                    currentQuestionIdRef.current,
                    activeDrawings,
                );
                const ownerFingerprint = await secureSubmissionOwnerFingerprint(ownerId);
                const queued = await queueSecureSubmission(
                    ownerFingerprint,
                    {
                        sessionId: current.session.sessionId,
                        examId: current.session.examId,
                        assignmentId: current.session.assignmentId,
                        assignmentRevision: current.session.assignmentRevision,
                        expectedRevision: current.session.revision,
                        expectedLeaseEpoch: current.session.leaseEpoch,
                        leaseToken: current.leaseToken,
                        answers: submissionAnswers,
                        subQuestionAnswers: submissionSubQuestionAnswers,
                        progressPayload: submissionProgress.payload,
                        autoSubmitted,
                        tabFociLostCount: submissionAwayCount,
                        questionTimings: submissionQuestionTimings,
                        focusLossEvents: submissionFocusLossEvents,
                        finishedAt: new Date().toISOString(),
                    },
                );
                if (queued.status !== "queued") {
                    resetFailedSubmission();
                    await saveDraftSnapshot();
                    const detail = queued.status === "record_too_large"
                        ? "답안 크기가 안전한 보관 한도를 초과했습니다. 답안은 잠금 해제되었으며 선생님에게 문의해주세요."
                        : queued.status === "capacity_exceeded"
                            ? "이 기기의 제출 재시도 보관함이 가득 찼습니다. 기존 대기 제출을 확인한 뒤 다시 시도해주세요."
                            : queued.status === "conflict"
                                ? "이미 보관된 제출 답안과 현재 답안이 다릅니다. 기존 제출 상태를 먼저 확인해주세요."
                                : "답안을 안전하게 보관하지 못했습니다. 브라우저 저장 공간을 확인한 뒤 다시 제출해주세요.";
                    toast.error("제출 보관 실패", detail);
                    return;
                }
                durablyQueued = true;
                setSubmissionProgress("queued");
                secureSubmissionReplayOwnedRef.current = true;
                const replay = await withSubmissionTimeout(replaySecureSubmissionsForOwner(
                    ownerFingerprint,
                    {
                        resolveLegacyScope: resolveLegacyDurableStudentAttemptSessionScope,
                        checkpoint: checkpointDurableStudentAttemptSession,
                        submit: submitDurableStudentAttemptSession,
                    },
                    { sessionId: current.session.sessionId },
                ));
                if (replay.status === "blocked") {
                    const blocked = await readSecureSubmission(current.session.sessionId);
                    const incomplete = blocked?.blockReason === "answers_incomplete";
                    setSubmissionProgress(incomplete ? "answers_incomplete" : "blocked");
                    if (!incomplete) toast.error("제출 확인 필요", "응시 세션 상태가 달라 자동으로 가져오지 않았습니다. 직접 다시 시도하거나 선생님에게 문의해주세요.");
                    return;
                }
                if (replay.status !== "submitted" || !replay.submitted[0]) {
                    setSubmissionProgress("queued");
                    toast.info("제출 재시도 대기", "답안은 이 기기에 안전하게 보관되었고 온라인 복귀 시 자동으로 다시 시도합니다.");
                    return;
                }
                result = { status: "submitted", receipt: replay.submitted[0] };
                lastCheckpointFingerprintRef.current = checkpointFingerprint(
                    submissionAnswers,
                    submissionSubQuestionAnswers,
                );
                lastHandwritingCheckpointFingerprintRef.current = handwritingCheckpointFingerprint(activeDrawings);
                lastHandwritingCheckpointAtRef.current = Date.now();
            } catch {
                if (durablyQueued) {
                    setSubmissionProgress("queued");
                    toast.info("제출 재시도 대기", "답안은 이 기기에 안전하게 보관되었고 온라인 복귀 시 자동으로 다시 시도합니다.");
                } else {
                    resetFailedSubmission();
                    await saveDraftSnapshot();
                    toast.error("제출 보관 실패", "답안을 안전하게 보관하지 못했습니다. 브라우저 저장 공간을 확인한 뒤 다시 제출해주세요.");
                }
                return;
            } finally {
                secureSubmissionReplayOwnedRef.current = false;
            }
            if (result.status !== "submitted") {
                setSubmissionProgress("queued");
                return;
            }

            const shouldArchiveDrawings = hasDrawings(activeDrawings) && canStoreHandwriting;
            let handwritingUpload: Awaited<ReturnType<typeof uploadStudentAttemptHandwriting>> | null = null;
            if (shouldArchiveDrawings) {
                setSubmissionProgress("saving_handwriting");
                let recoveryManifest: HandwritingUploadRecoveryManifest | null = null;
                let recoverySourceRef: StoredDataRef | undefined;
                try {
                    const serializedDrawings = JSON.stringify(activeDrawings);
                    const handwritingByteSize = new TextEncoder().encode(serializedDrawings).byteLength;
                    const recoverySessionId = durableAttemptRef.current?.session.sessionId;
                    const recoveryOwnerId = submitter.studentId || submitter.guestId || persistId;
                    if (
                        handwritingByteSize > 0
                        && handwritingByteSize <= HANDWRITING_UPLOAD_MAX_BYTES
                        && recoverySessionId
                        && examData.id
                        && recoveryOwnerId
                    ) {
                        const sourceKey = handwritingUploadSourceKey(result.receipt.attemptId);
                        const ownerFingerprint = await fingerprintHandwritingUploadOwner({
                            examId: examData.id,
                            ownerId: recoveryOwnerId,
                        });
                        recoverySourceRef = {
                            store: "indexeddb",
                            key: sourceKey,
                            mimeType: "application/json",
                            size: handwritingByteSize,
                            updatedAt: new Date().toISOString(),
                        };
                        recoveryManifest = persistHandwritingUploadRecovery(window.localStorage, {
                            attemptId: result.receipt.attemptId,
                            sessionId: recoverySessionId,
                            ownerFingerprint,
                            sourceRef: recoverySourceRef,
                        });
                        if (recoveryManifest) {
                            const savedSource = await withSubmissionTimeout(saveJsonRecord(sourceKey, activeDrawings));
                            if (!savedSource) {
                                await clearHandwritingUploadRecovery(window.localStorage, recoveryManifest, deleteStoredData);
                                recoveryManifest = null;
                                recoverySourceRef = undefined;
                            }
                        }
                    }
                    handwritingUpload = await runHandwritingUploadRecovery(result.receipt.attemptId,
                        () => withSubmissionTimeout(uploadStudentAttemptHandwriting({
                            sessionId: recoverySessionId,
                            attemptId: result.receipt.attemptId,
                            drawings: activeDrawings,
                        })),
                        {
                            onProgress: progress => {
                                if (!recoveryManifest) return;
                                recoveryManifest = updateHandwritingUploadRecovery(window.localStorage, recoveryManifest, {
                                    retryCount: Math.min(progress.attempt, 3),
                                    nextRetryAt: progress.phase === "waiting"
                                        ? new Date(Date.now() + progress.delayMs).toISOString()
                                        : null,
                                    failureCategory: progress.phase === "failed" ? progress.status : recoveryManifest.failureCategory,
                                });
                            },
                        },
                    );
                    if (handwritingUpload.status === "uploaded") {
                        if (recoveryManifest) {
                            await clearHandwritingUploadRecovery(window.localStorage, recoveryManifest, deleteStoredData);
                        } else if (recoverySourceRef) {
                            await deleteStoredData(recoverySourceRef);
                        }
                    } else if (
                        recoveryManifest
                        && shouldDeleteHandwritingUploadRecovery(handwritingUpload.status)
                    ) {
                        await clearHandwritingUploadRecovery(window.localStorage, recoveryManifest, deleteStoredData);
                    }
                } catch (error) {
                    console.error("Student handwriting upload failed after answer submission", error);
                }
            }
            const officialResultCache = localResultCacheFromServerReceipt(result.receipt, {
                examTitle: examData.title,
                studentName: submitter.name,
                studentId: submitter.studentId || submitter.guestId || persistId,
                groupId: submitter.groupId,
                groupName: submitter.groupName,
                identityType: submitter.identityType || (submitter.isGuest ? "guest" : "temporary"),
            });
            const cachedAttempt: Attempt = {
                id: result.receipt.attemptId,
                examId: result.receipt.examId,
                assignmentId: result.receipt.assignmentId,
                assignmentRevision: result.receipt.assignmentRevision,
                examTitle: examData.title,
                studentName: submitter.name,
                studentId: submitter.studentId || submitter.guestId || persistId,
                groupId: submitter.groupId,
                groupName: submitter.groupName,
                identityType: submitter.identityType || (submitter.isGuest ? "guest" : "temporary"),
                guestId: submitter.guestId,
                startedAt,
                finishedAt: result.receipt.finishedAt,
                score: result.receipt.score,
                totalScore: result.receipt.totalScore,
                answers: officialResultCache.answers,
                questionResults: officialResultCache.questionResults,
                status: "completed",
                autoSubmitted,
                tabFociLostCount: submissionAwayCount,
                questionTimings: submissionQuestionTimings,
                focusLossEvents: submissionFocusLossEvents,
                drawingsRef: handwritingUpload?.status === "uploaded" ? handwritingUpload.ref : undefined,
                handwritingArchived: handwritingUpload?.status === "uploaded",
                handwritingPlan: currentPlan,
                questionDrawings,
                retake: retakeConfig ? { ...retakeConfig, createdAt: new Date().toISOString() } : undefined,
            };
            let deviceConfirmationDurable = false;
            try {
                const localSaved = await withSubmissionTimeout(saveLocalAttempt(cachedAttempt));
                deviceConfirmationDurable = localSaved && await withSubmissionTimeout(persistSubmissionReceipt({
                    attemptId: cachedAttempt.id,
                    status: "confirmed",
                    updatedAt: new Date().toISOString(),
                }));
            } catch (error) {
                console.error("Secure submission receipt persistence failed", error);
            }
            const devicePersistenceBlocksCompletion = shouldBlockSubmissionCompletion({
                source: "server",
                receiptStatus: "confirmed",
                durable: deviceConfirmationDurable,
            });
            if (devicePersistenceBlocksCompletion) {
                resetFailedSubmission();
                toast.error("제출 저장 실패", "답안 또는 재시도 정보를 안전하게 저장하지 못했습니다. 저장 공간을 확인한 뒤 다시 제출해주세요.");
                return;
            }
            if (!shouldArchiveDrawings || handwritingUpload?.status === "uploaded") {
                try { localStorage.removeItem(DRAFT_KEY); } catch {}
                try { localStorage.removeItem(LEGACY_DRAFT_KEY); } catch {}
            }
            const completionNotice = submissionCompletionNotice({
                autoSubmitted,
                handwritingUploadFailed: shouldArchiveDrawings && handwritingUpload?.status !== "uploaded",
                deviceCacheFailed: !deviceConfirmationDurable,
            });
            if (completionNotice) {
                toast.info(completionNotice.title, completionNotice.detail);
            } else {
                toast.success("서버 제출 완료", "서버에서 채점하고 공식 결과를 저장했습니다.");
            }
            if (durableResumeKeyRef.current) {
                clearDurableAttemptResumeCredential(window.sessionStorage, durableResumeKeyRef.current);
                durableResumeKeyRef.current = "";
            }
            setSubmissionProgress("opening_review");
            navigateToReview(result.receipt.attemptId);
            return;
        }

        let drawingsRef: Attempt["drawingsRef"] | undefined = undefined;
        if (hasDrawings(activeDrawings) && canStoreHandwriting) {
            try {
                const stored = await withSubmissionTimeout(saveJsonRecord(`attempt:${attemptId}:drawings`, activeDrawings));
                drawingsRef = stored;
            } catch (e) {
                console.error("Failed to save drawings to IndexedDB", e);
            }
            if (!drawingsRef) {
                resetFailedSubmission();
                toast.error(
                    "필기 저장 실패",
                    "답안 제출 전 필기 저장에 실패했습니다. 답안과 임시저장은 유지되며 잠시 후 다시 제출할 수 있습니다.",
                );
                return;
            }
        }
        if (hasDrawings(activeDrawings) && !canStoreHandwriting) {
            toast.info("필기 보관은 Pro 기능입니다", "답안은 저장됐고 필기 원본은 장기 보관되지 않습니다.");
        }

        const activeSubmitter = submitter;
        const handwriting: Attempt["handwriting"] = {
            schemaVersion: 1,
            status: !hasDrawings(activeDrawings)
                ? 'none'
                : drawingsRef
                    ? 'saved'
                    : 'plan_required',
            strokesRef: drawingsRef,
            plan: currentPlan,
            summary: {
                pageCount: activeDrawingPageCount,
                strokeCount: activeDrawingStrokeCount,
                questionCount: questionDrawings.length,
            },
            questions: questionDrawingsById(questionDrawings),
        };
        const submitInput: SubmitAttemptInput = {
            examId: id,
            submissionId,
            answers: submissionAnswers,
            subQuestionAnswers: submissionSubQuestionAnswers,
            startedAt,
            autoSubmitted,
            tabFociLostCount: submissionAwayCount,
            questionTimings: submissionQuestionTimings,
            focusLossEvents: submissionFocusLossEvents,
            drawings: canStoreHandwriting && hasDrawings(activeDrawings) ? activeDrawings : undefined,
            drawingsRef,
            handwriting,
            handwritingArchived: !!drawingsRef,
            handwritingPlan: currentPlan,
            drawingPageCount: activeDrawingPageCount,
            drawingStrokeCount: activeDrawingStrokeCount,
            questionDrawings,
            retake: retakeConfig ? {
                ...retakeConfig,
                createdAt: new Date().toISOString(),
            } : undefined,
        };

        // Degraded/offline fallback — grades on-device with the full local exam.
        // Never used for a server-sourced session (its payload has no answers).
        const buildLocalGradedAttempt = async (input: SubmitAttemptInput): Promise<Attempt | null> => {
            const weightedQuestions = withOriginalWeights(activeExamQuestions, examData.questions.length, input.retake?.mode);
            const graded = gradeAttempt(weightedQuestions, input.answers);
            const finishedAt = new Date().toISOString();
            const safeSubQuestionAnswers = sanitizeSubQuestionAnswersForQuestions(activeExamQuestions, input.subQuestionAnswers, finishedAt);
            const missingRequired = findMissingRequiredSubQuestions(activeExamQuestions, safeSubQuestionAnswers);
            if (!input.autoSubmitted && missingRequired.length > 0) return null;
            const attemptData: Attempt = {
                id: attemptId,
                examId: id,
                examTitle: examData.title,
                studentName: activeSubmitter.name,
                studentId: activeSubmitter.studentId || activeSubmitter.guestId || persistId,
                groupId: activeSubmitter.groupId,
                groupName: activeSubmitter.groupName,
                regionId: activeSubmitter.regionId,
                regionName: activeSubmitter.regionName,
                identityType: activeSubmitter.identityType || (activeSubmitter.isGuest ? 'guest' : 'temporary'),
                guestId: activeSubmitter.guestId,
                startedAt: input.startedAt,
                finishedAt,
                score: graded.earnedScore,
                totalScore: graded.totalScore,
                answers: input.answers,
                subQuestionAnswers: Object.keys(safeSubQuestionAnswers).length > 0 ? safeSubQuestionAnswers : undefined,
                missingRequiredSubQuestions: input.autoSubmitted && missingRequired.length > 0 ? missingRequired : undefined,
                drawings: input.drawings,
                drawingsRef: input.drawingsRef,
                handwriting: input.handwriting,
                handwritingArchived: input.handwritingArchived,
                handwritingPlan: input.handwritingPlan,
                drawingPageCount: input.drawingPageCount,
                drawingStrokeCount: input.drawingStrokeCount,
                questionDrawings: input.questionDrawings,
                status: 'completed' as const,
                autoSubmitted: input.autoSubmitted,
                tabFociLostCount: input.tabFociLostCount,
                questionTimings: input.questionTimings,
                focusLossEvents: input.focusLossEvents,
                retake: input.retake,
            };
            attemptData.questionResults = buildQuestionResults(
                { ...examData, questions: weightedQuestions },
                attemptData,
            );
            return await saveLocalAttempt(attemptData) ? attemptData : null;
        };

        let res: Awaited<ReturnType<typeof submitAttemptClient>>;
        try {
            res = await runSubmissionWithConfirmationRetry(
                () => submitAttemptClient(submitInput, submissionPin, {
                    server: (input, pin) => submitAttempt(input, pin),
                    localFallback: buildLocalGradedAttempt,
                    allowLocalFallback: examSource === "local",
                }),
                waitForSubmissionConfirmation,
            );
        } catch (error) {
            console.error("Student submission failed before confirmation", error);
            resetFailedSubmission();
            await saveDraftSnapshot();
            toast.error(
                "제출 임시저장 실패",
                "브라우저 저장소를 사용할 수 없습니다. 답안은 화면에 유지되며 저장 공간을 확인한 뒤 다시 제출할 수 있습니다.",
            );
            return;
        }

        if (res.status !== "ok" || !res.attempt) {
            resetFailedSubmission();
            // A PIN rejection is only meaningful on the server path — the local
            // grading path never checks a PIN, so treating a local-session
            // pin_required as a PIN failure would re-gate against a stale local
            // PIN and loop. Only the server path re-opens the PIN dialog.
            if ((res.status === "pin_required" || res.status === "pin_rate_limited") && examSource === "server") {
                setSolveStatus("pin_required");
                toast.error(
                    "PIN 확인 필요",
                    res.status === "pin_rate_limited"
                        ? "PIN 시도 횟수를 초과했습니다. 5분 후 다시 제출해주세요."
                        : "시험 PIN을 다시 입력한 뒤 제출해주세요.",
                );
            } else if (res.status === "ended" || res.status === "not_started" || res.status === "archived") {
                const copy = accessDecisionCopy({ status: res.status } as ExamAccessDecision);
                toast.error(copy.title, "제출이 저장되지 않았습니다. 선생님에게 문의해주세요.");
            } else {
                toast.error("제출 실패", "네트워크 상태를 확인한 뒤 다시 제출해주세요. 답안은 이 기기에 임시저장되어 있습니다.");
            }
            return;
        }

        let serverAttemptCached = true;
        if (res.source === "server") {
            // Local echo so review/history/dashboard local caches see it immediately.
            try {
                serverAttemptCached = await withSubmissionTimeout(saveLocalServerConfirmedAttempt(res.attempt));
            } catch (error) {
                serverAttemptCached = false;
                console.error("Server-confirmed attempt cache failed", error);
            }
        }

        const receiptStatus = res.receiptStatus || "local_only";
        let durability: StudentSubmissionDurabilityResult;
        try {
            durability = await withSubmissionTimeout(persistStudentSubmissionDisposition({
                attemptId: res.attempt.id,
                receiptStatus,
                input: submitInput,
                requiresPin: receiptStatus === "pending" && !!submissionPin,
            }));
        } catch (error) {
            console.error("Submission receipt persistence timed out", error);
            durability = {
                durable: false,
                error: "제출 재시도 정보를 제시간에 저장하지 못했습니다. 브라우저 저장 공간을 확인한 뒤 다시 제출해주세요.",
            };
        }
        const durabilityBlocksCompletion = shouldBlockSubmissionCompletion({
            source: res.source,
            receiptStatus,
            durable: durability.durable,
        });
        if (durabilityBlocksCompletion && !durability.durable) {
            resetFailedSubmission();
            await saveDraftSnapshot();
            toast.error("제출 재시도 저장 실패", durability.error);
            return;
        }

        // Clean up draft
        try { localStorage.removeItem(DRAFT_KEY); } catch {}
        try { localStorage.removeItem(LEGACY_DRAFT_KEY); } catch {}

        const completionNotice = submissionCompletionNotice({
            autoSubmitted,
            handwritingUploadFailed: false,
            deviceCacheFailed: res.source === "server" && (!serverAttemptCached || !durability.durable),
        });
        if (completionNotice) {
            toast.info(completionNotice.title, completionNotice.detail);
        }
        setSubmissionProgress("opening_review");
        navigateToReview(res.attempt.id);
    };

    const handleAutoSubmit = useEffectEvent(() => {
        void handleSubmitInternal(true);
    });

    // Tick timer every second when examData has duration. Keeping this effect
    // after the submit implementation gives every expiry callback the current
    // authorization/submission closure without a forward-reference escape hatch.
    useEffect(() => {
        if (timeRemaining === null || submittedRef.current) return;
        if (!solveAllowed) return;
        if (timeRemaining <= 0) {
            let cancelled = false;
            queueMicrotask(() => {
                if (!cancelled) handleAutoSubmit();
            });
            return () => { cancelled = true; };
        }
        const timerId = setTimeout(() => setTimeRemaining(value => (
            value === null ? null : value - 1
        )), 1000);
        return () => clearTimeout(timerId);
    }, [timeRemaining, solveAllowed]);

    // Capture the first valid duration before painting the progress bar. This
    // guarded state adjustment avoids an effect followed by a cascading render.
    if (timeRemaining !== null && initialTimeLimitSec === null && timeRemaining > 0) {
        const totalSec = examData?.durationMin && examData.durationMin > 0
            ? examData.durationMin * 60
            : timeRemaining;
        setInitialTimeLimitSec(totalSec);
    }

    // Low-time milestone notifications (5m, 1m warnings)
    useEffect(() => {
        if (timeRemaining === null || submittedRef.current) return;
        if (timeRemaining <= 300 && timeRemaining > 270 && !notified5MinRef.current) {
            notified5MinRef.current = true;
            setTimeMilestoneAlert({
                type: "5min",
                title: "시험 종료 5분 전입니다",
                message: "남은 시간을 확인하고 답안 마킹을 전체적으로 점검해 주세요.",
            });
            try {
                navigator.vibrate?.([80, 40, 80]);
            } catch {}
        } else if (timeRemaining <= 60 && timeRemaining > 30 && !notified1MinRef.current) {
            notified1MinRef.current = true;
            setTimeMilestoneAlert({
                type: "1min",
                title: "시험 종료 1분 전입니다!",
                message: "곧 시험이 종료되며 작성된 답안이 자동으로 제출됩니다.",
            });
            try {
                navigator.vibrate?.([150, 80, 150]);
            } catch {}
        }
    }, [timeRemaining]);

    // Auto dismiss milestone alert after 7 seconds
    useEffect(() => {
        if (!timeMilestoneAlert) return;
        const alertDismissTimer = setTimeout(() => {
            setTimeMilestoneAlert(null);
        }, 7000);
        return () => clearTimeout(alertDismissTimer);
    }, [timeMilestoneAlert]);

    // Close focus warning modal on Enter or Escape
    useEffect(() => {
        if (!showFocusWarning) return;
        const handleFocusWarningKeyDown = (e: KeyboardEvent) => {
            if (e.key === "Escape" || e.key === "Enter") {
                e.preventDefault();
                setShowFocusWarning(false);
            }
        };
        window.addEventListener("keydown", handleFocusWarningKeyDown);
        return () => window.removeEventListener("keydown", handleFocusWarningKeyDown);
    }, [showFocusWarning]);

    const totalExamDurationSec = (examData?.durationMin && examData.durationMin > 0)
        ? examData.durationMin * 60
        : (initialTimeLimitSec || timeRemaining);

    const timeRemainingRatio = (totalExamDurationSec && totalExamDurationSec > 0 && timeRemaining !== null)
        ? Math.max(0, Math.min(1, timeRemaining / totalExamDurationSec))
        : null;

    const timeRemainingPercent = timeRemainingRatio !== null
        ? Math.max(0, Math.min(100, Math.round(timeRemainingRatio * 100)))
        : null;

    const handleSubmit = () => {
        if (!examData) return;
        const activeExamQuestions = getActiveExamQuestions();
        const missingRequired = findMissingRequiredSubQuestions(activeExamQuestions, subQuestionAnswers);
        if (missingRequired.length > 0) {
            const first = activeExamQuestions.find(question => question.id === missingRequired[0].questionId);
            if (first) beginQuestionVisit(first.id);
            setIsOMRCollapsed(false);
            toast.error('필수 심화 응답 확인', `${first?.number || ''}번 문항부터 필수 하위 질문 ${missingRequired.length}개를 작성해 주세요.`);
            return;
        }
        const totalQ = activeExamQuestions.length;
        const blankQuestions = activeExamQuestions.filter(q => {
            const answer = studentAnswers[q.id];
            return answer === undefined || answer === null || answer === 0;
        });
        setSubmitConfirm({
            unanswered: blankQuestions.length,
            total: totalQ,
            unansweredNumbers: blankQuestions.map(q => q.number),
            firstUnansweredQuestionId: blankQuestions[0]?.id ?? null,
        });
    };

    const goToFirstUnansweredQuestion = () => {
        const firstBlankId = submitConfirm?.firstUnansweredQuestionId ?? null;
        setSubmitConfirm(null);
        if (firstBlankId === null) return;
        beginQuestionVisit(firstBlankId);
        setIsOMRCollapsed(false);
        // Wait for the dialog to unmount and the sheet to expand before moving
        // focus onto the blank question's number button.
        window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
                document
                    .querySelector<HTMLElement>('.q-card-select-button[aria-current="true"]')
                    ?.focus({ preventScroll: true });
            });
        });
    };

    const confirmSubmit = () => {
        setSubmitConfirm(null);
        void handleSubmitInternal(false);
    };

    const submitGuestName = async () => {
        const pending = guestSubmitPending;
        const trimmedName = guestName.trim();
        if (!pending || !trimmedName) return;
        const submitter = await createGuestSubmitter(trimmedName);
        if (!submitter) return;
        setGuestSubmitPending(null);
        setGuestName("");
        void handleSubmitInternal(pending.autoSubmitted, submitter);
    };

    const toggleTeacherMode = async (checked: boolean) => {
        if (checked) {
            setTeacherIdentifier("");
            setTeacherPassword("");
            setTeacherAuthError("");
            setTeacherAuthOpen(true);
        } else {
            setIsTeacherMode(false);
        }
    };

    const submitTeacherPassword = async () => {
        const identifier = teacherIdentifier.trim();
        const password = teacherPassword.trim();
        if (!identifier || !password) {
            setTeacherAuthError("아이디와 비밀번호를 모두 입력해주세요.");
            return;
        }
        setIsTeacherAuthing(true);
        setTeacherAuthError("");
        try {
            const res = await verifyTeacherPassword(identifier, password);
            if (res.success && res.token) {
                const saved = res.session
                    ? saveTeacherSessionSnapshot(res.session)
                    : saveTeacherSessionWithIdentity(res.token, res.teacher);
                if (!saved) {
                    setTeacherAuthError("브라우저 세션 저장을 사용할 수 없습니다.");
                    setIsTeacherMode(false);
                    return;
                }
                setIsTeacherMode(true);
                setTeacherAuthOpen(false);
                setTeacherIdentifier("");
                setTeacherPassword("");
                toast.success("선생님 모드 켜짐", "정답/해설 PDF를 확인할 수 있습니다.");
                // Student payloads no longer carry the answer-key PDF; recover it
                // from the teacher-side full exam after teacher auth succeeds.
                if (examSource === "server" && !answerFile) {
                    void (async () => {
                        try {
                            const fullExam = await loadPersistedExam(id);
                            if (!fullExam) return;
                            const answerPdf = await storedDataUrlToFile("answer_key.pdf", fullExam.answerKeyPdf, fullExam.answerKeyPdfRef);
                            if (answerPdf) setAnswerFile(answerPdf);
                        } catch {
                            // teacher can still upload the PDF manually
                        }
                    })();
                }
            } else {
                setTeacherAuthError(res.error || "비밀번호가 틀렸습니다.");
                setIsTeacherMode(false);
            }
        } catch {
            setTeacherAuthError("인증 오류가 발생했습니다. 잠시 후 다시 시도해주세요.");
            setIsTeacherMode(false);
        } finally {
            setIsTeacherAuthing(false);
        }
    };

    useEffect(() => {
        if (!examData || !solveAllowed || currentQuestionId !== null) return;
        const firstQuestionId = retakeConfig?.questionIds[0] || examData.questions[0]?.id;
        if (firstQuestionId) beginQuestionVisit(firstQuestionId);
    }, [beginQuestionVisit, currentQuestionId, examData, retakeConfig, solveAllowed]);

    if (!examData && loadError) {
        return <SolveLoadErrorCard error={loadError} />;
    }

    const downloadLegacyDraftRecovery = () => {
        if (!legacyDraftRecoveryExport) return;
        if (!isCurrentLegacyStudentDraftRecovery(
            legacyDraftRecoveryExport,
            getSession(),
            getStudentSessionGeneration(),
            getStudentSharedIdentityEpoch(),
            id,
        )) {
            setLegacyDraftRecoveryExport(null);
            toast.info("복구 파일 보호", "학생 로그인 정보가 변경되어 이전 복구 파일을 숨겼습니다.");
            return;
        }
        const blob = new Blob([legacyDraftRecoveryExport.json], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = legacyDraftRecoveryExport.fileName;
        anchor.click();
        URL.revokeObjectURL(url);
    };

    const submitPin = async () => {
        if (secureRemoteMode) {
            // The compatibility gateway verifies the PIN together with the
            // selected student/guest identity when the entry button is pressed.
            setPinVerified(true);
            setPinError("");
            return;
        }
        // Local exams verify the on-device PIN; server exams re-request the
        // payload with the PIN and let the server decide.
        if (examSource === "local" && examData) {
            if (!verifyExamPin(examData, pinInput)) {
                setPinError("PIN이 일치하지 않습니다.");
                return;
            }
            pinRef.current = pinInput;
            setPinVerified(true);
            setPinError("");
            return;
        }
        const res = await loadExamForSolvingClient(id, pinInput, {
            server: (examId, pin) => loadExamForSolving(
                examId,
                pin,
                typeof window === "undefined" ? undefined : readExamEntryInviteHandoff(
                    window.sessionStorage,
                    examId,
                    Date.now(),
                    user && !user.isGuest ? user.studentId : undefined,
                ) || undefined,
                typeof window === "undefined"
                    ? undefined
                    : new URLSearchParams(window.location.search).get("assignment") || undefined,
                typeof window === "undefined"
                    ? undefined
                    : Number(new URLSearchParams(window.location.search).get("assignmentRevision")) || undefined,
            ),
            readLocalExam,
            evaluateLocalAccess: (exam) => {
                const decision = evaluateExamAccess(exam, { session: user, pinVerified: verifyExamPin(exam, pinInput) });
                return decision.status === "allowed" ? "ok" : decision.status;
            },
        });
        if (res.status === "ok" && res.exam) {
            pinRef.current = pinInput;
            setPinError("");
            if (res.source === "server") {
                setSecureRemoteMode(true);
                setSecureRequiresPin(true);
            }
            // The PIN just passed — tell applyLoadedExam not to re-gate a local exam.
            await applyLoadedExam(
                res.exam as Exam,
                res.source,
                user,
                res.source === "local",
                assignmentId,
                assignmentRevision,
            );
            return;
        }
        setPinError(
            res.status === "pin_rate_limited"
                ? "PIN 시도 횟수를 초과했습니다. 5분 후 다시 시도해주세요."
                : res.status === "error" || res.status === "not_found"
                    // Request itself failed — don't imply the PIN was wrong.
                    ? "확인 중 문제가 발생했습니다. 잠시 후 다시 시도해주세요."
                    : "PIN이 일치하지 않습니다.",
        );
    };

    if (solveAccess === "pin_required") {
        return (
            <div className="layout-main solve-page" style={{
                background: 'var(--background)',
                minHeight: 'var(--app-viewport-height, 100dvh)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1rem',
            }}>
                <ExamPinDialog
                    examTitle={examData?.title || "이 시험"}
                    value={pinInput}
                    error={pinError}
                    onChange={(next) => {
                        setPinInput(next);
                        if (pinError) setPinError("");
                    }}
                    onSubmit={() => { void submitPin(); }}
                    onExit={() => router.push("/")}
                />
            </div>
        );
    }

    const canOfferGroupGuestEntry = !!examData
        && examData.accessConfig?.type === "group"
        && (solveAccess === "login_required" || solveAccess === "group_denied");

    if (solveAccess !== "ok" && solveAccess !== "loading" && !canOfferGroupGuestEntry) {
        return (
            <div className="layout-main solve-page" style={{
                background: 'var(--background)',
                minHeight: 'var(--app-viewport-height, 100dvh)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1rem',
            }}>
                <ExamAccessBlockedDialog
                    decision={{ status: solveAccess } as ExamAccessDecision}
                    onExit={() => router.push(
                        solveAccess === "login_required" ? buildStudentLoginHref() : "/student/dashboard"
                    )}
                />
            </div>
        );
    }

    if (!examData) {
        return (
            <div style={{ padding: '2rem', textAlign: 'center' }}>
                <h2>시험을 불러오는 중...</h2>
                <Link href="/" className="btn btn-secondary">홈으로 돌아가기</Link>
            </div>
        );
    }

    const isGroupEntryExam = examData.accessConfig?.type === "group";
    const resolvedLinkGuestGroup = isGroupEntryExam
        ? secureRemoteMode
            ? (entryGroupCode || linkClassCode).trim()
                ? {
                    groupId: (entryGroupCode || linkClassCode).trim(),
                    groupName: (entryGroupCode || linkClassCode).trim(),
                }
                : null
            : resolveExamGuestGroup(examData, entryGroupCode || linkClassCode, true)
        : null;
    const canUseStudentEntry = !!user && !user.isGuest && solveAccess === "ok";
    const canShowEntryConfirm = !entryConfirmed && (solveAccess === "ok" || canOfferGroupGuestEntry);
    const studentLoginHref = currentSolvePath
        ? `/?role=student&next=${encodeURIComponent(currentSolvePath)}`
        : "/?role=student";

    if (leaseConflict) {
        return (
            <div className="layout-main solve-page" style={{ minHeight: 'var(--app-viewport-height, 100dvh)' }}>
                <LeaseTakeoverDialog
                    busy={takeoverPending}
                    onTakeover={() => { void continueWithLeaseTakeover(); }}
                    onCancel={() => router.push("/student/dashboard")}
                />
            </div>
        );
    }

    const exitEntry = () => router.push(user && !user.isGuest ? "/student/dashboard" : "/?role=student");

    if (canShowEntryConfirm && (autoEntryCandidate || autoEntryState === "entering")) {
        return (
            <div className="layout-main solve-page" style={{
                background: 'var(--background)',
                minHeight: 'var(--app-viewport-height, 100dvh)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1rem',
            }}>
                <p role="status" aria-live="polite" className="solve-auto-entry-status" style={{ color: 'var(--muted)', fontSize: 'var(--type-body-sm)' }}>
                    시험을 여는 중…
                </p>
            </div>
        );
    }

    if (canShowEntryConfirm) {
        return (
            <div className="layout-main solve-page" style={{
                background: 'var(--background)',
                minHeight: 'var(--app-viewport-height, 100dvh)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1rem',
            }}>
                <ExamEntryConfirmDialog
                    examTitle={examData.title}
                    questionCount={examData.questions.length}
                    durationMin={examData.durationMin}
                    user={user}
                    canUseStudent={canUseStudentEntry}
                    guestName={entryGuestName}
                    groupCode={entryGroupCode}
                    needsGroupCode={!!isGroupEntryExam && !resolvedLinkGuestGroup}
                    suggestedGroupName={resolvedLinkGuestGroup?.groupName || ""}
                    error={entryError}
                    studentLoginHref={studentLoginHref}
                    onGuestNameChange={(next) => {
                        setEntryGuestName(next);
                        if (entryError) setEntryError("");
                    }}
                    onGroupCodeChange={(next) => {
                        setEntryGroupCode(next);
                        if (entryError) setEntryError("");
                    }}
                    switchingStudent={switchingStudent}
                    onContinueStudent={() => { void continueEntryAsStudent(); }}
                    onContinueGuest={() => { void continueEntryAsGuest(); }}
                    onSwitchStudent={() => { void switchToAnotherStudent(); }}
                    onExit={exitEntry}
                />
            </div>
        );
    }

    if (solveAccess !== "ok") {
        return (
            <div className="layout-main solve-page" style={{
                background: 'var(--background)',
                minHeight: 'var(--app-viewport-height, 100dvh)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1rem',
            }}>
                <ExamAccessBlockedDialog
                    decision={{ status: solveAccess } as ExamAccessDecision}
                    onExit={() => router.push(
                        solveAccess === "login_required" ? buildStudentLoginHref() : "/student/dashboard"
                    )}
                />
            </div>
        );
    }

    const activeExamQuestions = getActiveExamQuestions();
    const unansweredQuestions = activeExamQuestions.filter(q => {
        const answer = studentAnswers[q.id];
        return answer === undefined || answer === null || answer === 0;
    });
    const totalQuestions = activeExamQuestions.length;
    const unansweredCount = unansweredQuestions.length;
    const answeredCount = totalQuestions - unansweredCount;
    const nextUnansweredQuestion = unansweredQuestions[0];
    const progress = totalQuestions > 0 ? (answeredCount / totalQuestions) * 100 : 0;
    const activeDrawingStrokeCount = drawingStrokeCount(drawings);
    const activeDrawingPageCount = Object.values(drawings).filter(paths => paths.length > 0).length;
    const activeQuestionDrawings = summarizeQuestionDrawings(activeExamQuestions, drawings);
    const activeQuestionDrawingCount = activeQuestionDrawings.length;
    const hasActiveDrawings = activeDrawingStrokeCount > 0;
    const handwritingArchiveEnabled = canArchiveHandwriting(currentPlan);
    const handwritingStatusDetail = activeQuestionDrawingCount > 0
        ? `${activeQuestionDrawingCount}문항 · ${activeDrawingStrokeCount}획`
        : `${activeDrawingStrokeCount}획`;
    const currentQuestion = activeExamQuestions.find(q => q.id === currentQuestionId) || null;
    const requiredSubProgress = requiredSubQuestionProgress(activeExamQuestions, subQuestionAnswers);
    const quickAnswerQuestion = currentQuestion || nextUnansweredQuestion || activeExamQuestions[0] || null;
    const quickAnswerChoiceCount = quickAnswerQuestion
        ? questionChoiceCount(quickAnswerQuestion, DEFAULT_CHOICE_COUNT)
        : DEFAULT_CHOICE_COUNT;
    const quickAnswerValue = quickAnswerQuestion ? studentAnswers[quickAnswerQuestion.id] : undefined;
    const nextQuickTarget = nextUnansweredQuestion && nextUnansweredQuestion.id !== quickAnswerQuestion?.id
        ? nextUnansweredQuestion
        : null;

    const viewerPdfFile = activeTab === 'problem' ? pdfFile : answerFile;
    const studentPdfOpenOffered = shouldOfferStudentPdfOpen(examData);
    const compactEmptyPdf = !isTeacherMode && !viewerPdfFile && studentPdfOpenOffered;
    const saveStatusChip = solveSaveStatusChip({ saveState: draftSaveState, online: isOnline });
    const retryPdfPane = () => {
        setFailedPdfFile(null);
        setPdfPaneAttempt(attempt => attempt + 1);
    };

    return (
        <div className="layout-main solve-page" data-away-count={tabFociLostCount} style={{
            background: 'var(--background)',
            height: 'var(--app-viewport-height, 100dvh)',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column'
        }}>
            {/* Header */}
            {durableSyncError && (
                <div role="alert" style={{ padding: '0.55rem 1rem', background: 'rgba(245,158,11,0.14)', color: 'var(--warning)', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.75rem', fontSize: '0.78rem', fontWeight: 750 }}>
                    <span>{durableSyncError}</span>
                    <button type="button" className="btn btn-secondary" onClick={() => window.location.reload()} style={{ minHeight: 32, padding: '0.3rem 0.65rem' }}>
                        서버 상태 다시 불러오기
                    </button>
                </div>
            )}
            {legacyDraftRecoveryExport && legacyDraftRecoveryExport.examId === id && (
                <div role="alert" style={{ padding: '0.55rem 1rem', background: 'rgba(245,158,11,0.14)', color: 'var(--warning)', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.75rem', fontSize: '0.78rem', fontWeight: 750 }}>
                    <span>범위를 확인할 수 없는 이전 임시저장은 자동 복원하지 않고 이 브라우저에 보관했습니다.</span>
                    <button type="button" className="btn btn-secondary" onClick={downloadLegacyDraftRecovery} style={{ minHeight: 32, padding: '0.3rem 0.65rem' }}>
                        이전 임시저장 내보내기
                    </button>
                </div>
            )}
            <header className="header solve-header" style={{
                flexShrink: 0,
                height: 'auto',
                padding: '0.75rem 1.5rem',
                position: 'relative'
            }}>
                {/* Time Progress Gauge Bar */}
                {timeRemaining !== null && (
                    <div
                        className="solve-time-gauge-track"
                        role="progressbar"
                        aria-label="시험 남은 시간 비율"
                        aria-valuenow={timeRemainingPercent ?? 0}
                        aria-valuemin={0}
                        aria-valuemax={100}
                    >
                        <div
                            className="solve-time-gauge-fill"
                            data-urgency={timeRemaining <= 60 ? "critical" : timeRemaining <= 300 ? "warning" : "normal"}
                            style={{
                                width: `${timeRemainingPercent ?? 0}%`,
                            }}
                        />
                    </div>
                )}
                <div className="container header-content solve-header-content" style={{ gap: '1rem' }}>
                    <div className="solve-title-group" style={{ display: 'flex', alignItems: 'center', gap: '1rem', minWidth: 0, flex: 1 }}>
                        <BrandLogo compact markOnly priorityLabel="OMR Maker" className="solve-brand" style={{ fontSize: '1rem' }} />
                        <div className="solve-divider" style={{
                            height: '22px',
                            width: '1px',
                            background: 'var(--border)',
                            flexShrink: 0
                        }} />
                        <span className="solve-title" title={`${examData.title}${retakeConfig ? ` · 재시험 ${retakeConfig.questionIds.length}문항` : ''}`} style={{
                            fontSize: '0.9rem',
                            fontWeight: 700,
                            color: 'var(--foreground)',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap'
                        }}>
                            {examData.title}
                            {retakeConfig ? ` · 재시험 ${retakeConfig.questionIds.length}문항` : ''}
                        </span>
                    </div>

                    <div className="solve-status-row">
                    {/* Timer */}
                    {timeRemaining !== null && (
                        (() => {
                            const mm = Math.floor(Math.max(0, timeRemaining) / 60).toString().padStart(2, "0");
                            const ss = (Math.max(0, timeRemaining) % 60).toString().padStart(2, "0");
                            const isCritical1Min = timeRemaining <= 60;
                            const isCritical5Min = timeRemaining <= 300;
                            return (
                                <div className="solve-timer" style={{
                                    display: 'flex', alignItems: 'center', gap: '0.4rem',
                                    padding: '0.35rem 0.75rem',
                                    background: isCritical1Min
                                        ? 'rgba(239, 68, 68, 0.14)'
                                        : isCritical5Min
                                        ? 'rgba(245, 158, 11, 0.12)'
                                        : 'var(--background)',
                                    border: `1px solid ${
                                        isCritical1Min
                                            ? 'rgba(239, 68, 68, 0.6)'
                                            : isCritical5Min
                                            ? 'rgba(245, 158, 11, 0.5)'
                                            : 'var(--border)'
                                    }`,
                                    borderRadius: 'var(--radius-full)',
                                    color: isCritical1Min
                                        ? '#ef4444'
                                        : isCritical5Min
                                        ? 'var(--warning, #d97706)'
                                        : 'var(--foreground)',
                                    flexShrink: 0,
                                    boxShadow: isCritical1Min
                                        ? '0 0 12px rgba(239, 68, 68, 0.35)'
                                        : isCritical5Min
                                        ? '0 0 8px rgba(245, 158, 11, 0.2)'
                                        : undefined,
                                    animation: isCritical1Min
                                        ? 'urgentBorderPulse 1.2s ease-in-out infinite'
                                        : isCritical5Min
                                        ? 'warningBorderPulse 2s ease-in-out infinite'
                                        : undefined,
                                    transition: 'all 0.3s ease'
                                }}>
                                    {isCritical1Min ? (
                                        <AlertTriangle size={13} style={{ animation: 'pulse 1s infinite' }} />
                                    ) : (
                                        <Clock size={13} />
                                    )}
                                    <span style={{ fontSize: '0.82rem', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                                        {mm}:{ss}
                                    </span>
                                    {timeRemainingPercent !== null && (
                                        <span style={{
                                            fontSize: '0.7rem',
                                            opacity: 0.8,
                                            fontWeight: 600,
                                            marginLeft: '0.1rem',
                                            paddingLeft: '0.35rem',
                                            borderLeft: `1px solid ${
                                                isCritical1Min
                                                    ? 'rgba(239,68,68,0.35)'
                                                    : isCritical5Min
                                                    ? 'rgba(245,158,11,0.35)'
                                                    : 'var(--border)'
                                            }`
                                        }}>
                                            {timeRemainingPercent}%
                                        </span>
                                    )}
                                </div>
                            );
                        })()
                    )}

                    {/* Progress indicator */}
                    <div className="solve-progress" style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '0.75rem',
                        padding: '0.35rem 0.85rem',
                        background: 'var(--background)',
                        border: '1px solid var(--border)',
                        borderRadius: 'var(--radius-full)',
                        flexShrink: 0
                    }}>
                        <div className="solve-progress-bar" style={{
                            width: '90px',
                            height: '4px',
                            background: 'var(--border)',
                            borderRadius: 'var(--radius-full)',
                            overflow: 'hidden'
                        }}>
                            <div className="solve-progress-fill" style={{
                                width: `${progress}%`,
                                height: '100%',
                                background: 'linear-gradient(90deg, var(--primary), var(--secondary))',
                                transition: 'width 0.3s'
                            }} />
                        </div>
                        <span style={{
                            fontSize: '0.82rem',
                            fontWeight: 700,
                            color: 'var(--foreground)',
                            fontVariantNumeric: 'tabular-nums'
                        }}>
                            {answeredCount}/{totalQuestions}
                        </span>
                        {requiredSubProgress.total > 0 && (
                            <span style={{ fontSize: '0.72rem', fontWeight: 800, color: requiredSubProgress.completed === requiredSubProgress.total ? 'var(--success)' : 'var(--warning)', whiteSpace: 'nowrap' }}>
                                필수 심화 {requiredSubProgress.completed}/{requiredSubProgress.total}
                            </span>
                        )}
                    </div>

                    {/* Save status: stays mounted so aria-live announces changes. */}
                    <span
                        className="solve-save-status"
                        data-state={saveStatusChip?.kind ?? "idle"}
                        aria-live="polite"
                        aria-atomic="true"
                        title={lastSavedAt ? `마지막 저장: ${lastSavedAt.toLocaleTimeString('ko-KR')}` : undefined}
                    >
                        {saveStatusChip && (
                            <StatusPill
                                size="sm"
                                tone={saveStatusChip.tone}
                                label={saveStatusChip.label}
                                compactLabel={saveStatusChip.compactLabel}
                                icon={saveStatusChip.kind === "failed"
                                    ? <AlertTriangle size={11} aria-hidden="true" />
                                    : saveStatusChip.kind === "offline"
                                    ? <WifiOff size={11} aria-hidden="true" />
                                    : <Save size={11} aria-hidden="true" />}
                            />
                        )}
                    </span>
                    {(hasActiveDrawings || handwritingArchiveEnabled) && (
                        <span
                            className="solve-autosave solve-handwriting-status"
                            title={handwritingArchiveEnabled
                                ? `${getPlanLabel(currentPlan)} 플랜: 제출 후 필기 보관 · ${activeDrawingPageCount}p · ${handwritingStatusDetail}`
                                : "Free 플랜: 제출 후 필기 원본 미보관"}
                            style={{
                                display: 'inline-flex', alignItems: 'center', gap: '0.3rem',
                                fontSize: '0.72rem', color: handwritingArchiveEnabled ? 'var(--primary)' : '#f59e0b',
                                fontWeight: 700, flexShrink: 0
                            }}>
                            <PenLine size={11} />
                            {handwritingArchiveEnabled
                                ? `필기 보관${hasActiveDrawings ? ` ${handwritingStatusDetail}` : ''}`
                                : '필기 임시'}
                        </span>
                    )}
                    </div>

                    <div className="solve-controls" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexShrink: 0 }}>
                        <details className="solve-tools-disclosure">
                            <summary className="btn btn-secondary" aria-label="풀이 도구">도구</summary>
                            <div className="solve-tools-panel">
                                {(teacherPreviewOffered || isTeacherMode) && (
                                    <label className="solve-teacher-toggle">
                                        <input
                                            type="checkbox"
                                            aria-label="선생님 모드"
                                            checked={isTeacherMode}
                                            onChange={(e) => toggleTeacherMode(e.target.checked)}
                                        />
                                        <span className="solve-teacher-toggle-label">선생님 모드</span>
                                    </label>
                                )}

                                {isTeacherMode ? (
                                    <div className="solve-tab-toggle">
                                        <button className="solve-tab-button" onClick={() => setActiveTab('problem')} aria-pressed={activeTab === 'problem'}>문제지</button>
                                        <button className="solve-tab-button" onClick={() => setActiveTab('answer')} aria-pressed={activeTab === 'answer'}>정답/해설</button>
                                    </div>
                                ) : studentPdfOpenOffered ? (
                                    <button
                                        type="button"
                                        className="btn btn-secondary solve-pdf-button"
                                        onClick={() => studentPdfUploadInputRef.current?.click()}
                                    >
                                        PDF 열기
                                    </button>
                                ) : null}
                                {/* Kept mounted: PDFViewer's empty state opens this input by id. */}
                                <input
                                    ref={studentPdfUploadInputRef}
                                    id="pdf-upload-input"
                                    type="file"
                                    accept=".pdf"
                                    onChange={(e) => e.target.files && handleStudentPdfUpload(e.target.files[0])}
                                    style={{ display: 'none' }}
                                />
                                <ThemeToggle />
                            </div>
                        </details>

                        <button
                            onClick={toggleOMRPanel}
                            className="btn btn-secondary solve-collapse-button"
                            style={{
                                padding: '0.45rem 0.75rem',
                                fontSize: '0.8rem',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '0.35rem'
                            }}
                            title={isOMRCollapsed ? '답안지 펼치기' : '답안지 접기'}
                            aria-label={isOMRCollapsed ? '답안지 펼치기' : '답안지 접기'}
                            aria-expanded={!isOMRCollapsed}
                            aria-controls="solve-omr-pane"
                        >
                            {isOMRCollapsed ? <PanelRightOpen size={14} /> : <PanelRightClose size={14} />}
                        </button>

                        <button className="btn btn-primary solve-submit-button" style={{ padding: '0.5rem 1rem', fontSize: '0.85rem' }} onClick={handleSubmit} disabled={submissionProgress !== null}>
                            {submissionProgress ? "제출 중" : "제출하기"}
                        </button>
                    </div>
                </div>
            </header>

            {/* Offline banner: mounted always so aria-live announces it. */}
            <div className="solve-offline-banner-region" aria-live="polite" aria-atomic="true">
                {!isOnline && (
                    <p className="solve-offline-banner">
                        <WifiOff size={14} aria-hidden="true" />
                        <span>{OFFLINE_SOLVE_BANNER_COPY}</span>
                    </p>
                )}
            </div>

            {/* Time Milestone Alert (5m / 1m warning) */}
            {timeMilestoneAlert && (
                <aside
                    className="solve-time-alert-banner"
                    role="alert"
                    aria-live="assertive"
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.75rem',
                        padding: '0.85rem 1.15rem',
                        borderRadius: 'var(--radius-lg, 12px)',
                        background: timeMilestoneAlert.type === '1min'
                            ? 'color-mix(in srgb, var(--grade-red, #ef4444) 14%, var(--surface, #ffffff))'
                            : 'color-mix(in srgb, var(--warning, #f59e0b) 14%, var(--surface, #ffffff))',
                        border: `1.5px solid ${
                            timeMilestoneAlert.type === '1min'
                                ? 'rgba(239, 68, 68, 0.65)'
                                : 'rgba(245, 158, 11, 0.55)'
                        }`,
                        color: timeMilestoneAlert.type === '1min'
                            ? 'var(--grade-red, #dc2626)'
                            : 'var(--warning, #d97706)',
                        boxShadow: timeMilestoneAlert.type === '1min'
                            ? '0 14px 34px -4px rgba(239, 68, 68, 0.35), 0 4px 12px rgba(0,0,0,0.1)'
                            : '0 14px 34px -4px rgba(245, 158, 11, 0.25), 0 4px 12px rgba(0,0,0,0.06)',
                        backdropFilter: 'blur(12px)',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                        <span style={{ fontSize: '1.35rem', flexShrink: 0 }}>
                            {timeMilestoneAlert.type === '1min' ? '🚨' : '⏰'}
                        </span>
                        <div>
                            <strong style={{ display: 'block', fontSize: '0.92rem', lineHeight: 1.3, color: 'var(--foreground)' }}>
                                {timeMilestoneAlert.title}
                            </strong>
                            <span style={{ fontSize: '0.82rem', color: 'var(--muted)', lineHeight: 1.4, marginTop: '0.15rem', display: 'block' }}>
                                {timeMilestoneAlert.message}
                            </span>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => setTimeMilestoneAlert(null)}
                        style={{
                            background: 'transparent',
                            border: 'none',
                            color: 'var(--foreground)',
                            padding: '0.35rem 0.6rem',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontWeight: 700,
                            fontSize: '0.8rem',
                            flexShrink: 0,
                            opacity: 0.8,
                        }}
                        aria-label="알림 닫기"
                    >
                        확인
                    </button>
                </aside>
            )}

            {/* Body */}
            <div className={`solve-body${compactEmptyPdf ? ` ${noPdfLayout.withoutPdf}` : ""}`} style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
                {/* PDF Area (Left, larger) */}
                <div className="solve-pdf-pane" style={{
                    flex: 1,
                    borderRight: '1px solid var(--border)',
                    background: '#2a2d31',
                    position: 'relative',
                    display: 'flex',
                    flexDirection: 'column',
                    minWidth: 0
                }}>
                    {compactEmptyPdf && (
                        <div className={noPdfLayout.emptyPdfAction} role="region" aria-label="종이 문제지로 답안 작성">
                            <p>종이 문제지를 보며 답안을 작성하세요.</p>
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => studentPdfUploadInputRef.current?.click()}
                            >
                                문제지 PDF 열기
                            </button>
                        </div>
                    )}
                    {isTeacherMode && activeTab === 'answer' && !answerFile && (
                        <div className="solve-upload-overlay" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10, pointerEvents: 'none' }}>
                            <label className="btn btn-primary" style={{ pointerEvents: 'auto', cursor: 'pointer', boxShadow: '0 4px 10px rgba(0,0,0,0.3)' }}>
                                해설/정답 PDF 업로드
                                <input type="file" accept=".pdf" onChange={(e) => e.target.files && setAnswerFile(e.target.files[0])} style={{ display: 'none' }} />
                            </label>
                        </div>
                    )}

                    {isTeacherMode && activeTab === 'problem' && !pdfFile && (
                        <div className="solve-upload-overlay" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10, pointerEvents: 'none' }}>
                            <label className="btn btn-secondary" style={{ pointerEvents: 'auto', cursor: 'pointer', boxShadow: '0 4px 10px rgba(0,0,0,0.3)' }}>
                                문제지 PDF 업로드
                                <input type="file" accept=".pdf" onChange={(e) => e.target.files && handleStudentPdfUpload(e.target.files[0])} style={{ display: 'none' }} />
                            </label>
                        </div>
                    )}

                    {viewerPdfFile && failedPdfFile === viewerPdfFile ? (
                        <PdfPaneErrorCard onRetry={retryPdfPane} />
                    ) : (
                        <PdfPaneBoundary onRetry={retryPdfPane}>
                            <PDFViewer
                                key={pdfPaneAttempt}
                                file={viewerPdfFile}
                                onLoadSuccess={() => { }}
                                onLoadError={() => setFailedPdfFile(viewerPdfFile)}
                                onRenderError={() => setFailedPdfFile(viewerPdfFile)}
                                onFileDrop={activeTab === 'problem' ? handleStudentPdfUpload : setAnswerFile}
                                enableDrawing={activeTab === 'problem'}
                                allowWritingZone={!isTeacherMode && activeTab === 'problem'}
                                emptyStateAudience={isTeacherMode ? "editor" : "student"}
                                drawings={drawings}
                                recordStrokeTime
                                onDrawingsChange={handleDrawingsChange}
                                forcePage={activeTab === 'problem' ? pdfCurrentPage : undefined}
                                focusTarget={activeTab === 'problem' ? pdfFocusTarget : null}
                                markers={(activeTab === 'problem' && examData.questions)
                                    ? activeExamQuestions
                                        .filter((q: Question) => q.pdfLocation || q.pdfRegion)
                                        .map((q: Question) => {
                                            const anchor = q.pdfLocation || q.pdfRegion!;
                                            return {
                                                page: anchor.page,
                                                x: anchor.x,
                                                y: anchor.y,
                                                label: q.number,
                                                color: currentQuestionId === q.id ? '#6366f1' : '#ef4444',
                                                onClick: () => handleQuestionClick(q.id),
                                                questionId: q.id,
                                                currentAnswer: studentAnswers[q.id],
                                                onAnswer: (opt: number) => handleAnswerClick(
                                                    q.id,
                                                    opt,
                                                    performance.timeOrigin + performance.now(),
                                                ),
                                                answerType: q.answerType,
                                                optionsCount: questionChoiceCount(q, DEFAULT_CHOICE_COUNT),
                                            };
                                        })
                                    : []}
                            />
                        </PdfPaneBoundary>
                    )}
                </div>

                <div
                    className={`solve-omr-rail ${isOMRCollapsed ? 'is-collapsed' : ''}`}
                    aria-label="빠른 답안 레일"
                    style={{
                        backdropFilter: 'var(--solve-omr-rail-backdrop, none)',
                        WebkitBackdropFilter: 'var(--solve-omr-rail-backdrop, none)'
                    }}
                >
                    <button
                        type="button"
                        className={`solve-omr-rail-button ${isOMRCollapsed ? 'is-collapsed' : ''}`}
                        onClick={toggleOMRPanel}
                        title={isOMRCollapsed ? '답안지 펼치기' : '답안지 접기'}
                        aria-label={`${isOMRCollapsed ? '답안지 펼치기' : '답안지 접기'} · ${answeredCount}/${totalQuestions} · 미답 ${unansweredCount}개`}
                        aria-expanded={!isOMRCollapsed}
                        aria-controls="solve-omr-pane"
                    >
                        {isOMRCollapsed ? <PanelRightOpen size={18} /> : <PanelRightClose size={18} />}
                        <span className="solve-omr-rail-text">답안</span>
                        <span className={`solve-omr-rail-count ${unansweredCount === 0 ? 'is-complete' : ''}`}>{answeredCount}/{totalQuestions}</span>
                        {unansweredCount > 0 && (
                            <span className="solve-omr-rail-missing">{unansweredCount}미답</span>
                        )}
                    </button>
                    {isOMRCollapsed && quickAnswerQuestion && (
                        <div className="solve-omr-quick-card" aria-label={`${quickAnswerQuestion.number}번 빠른 답안`}>
                            <button
                                type="button"
                                className="solve-omr-quick-question"
                                onClick={() => handleQuestionClick(quickAnswerQuestion.id)}
                                title={`${quickAnswerQuestion.number}번 문항으로 이동`}
                            >
                                {quickAnswerQuestion.number}
                            </button>
                            <div className="solve-omr-quick-bubbles" aria-label={`${quickAnswerQuestion.number}번 보기 선택`}>
                                {quickAnswerQuestion.answerType === "numeric" ? <NumericAnswer compact number={quickAnswerQuestion.number}
                                    value={quickAnswerValue} onChange={(value, timeStamp) => handleAnswerClick(quickAnswerQuestion.id, value, performance.timeOrigin + timeStamp)} />
                                    : Array.from({ length: quickAnswerChoiceCount }, (_, index) => {
                                    const optionNumber = index + 1;
                                    const isMarked = quickAnswerValue === optionNumber;
                                    return (
                                        <button
                                            key={optionNumber}
                                            type="button"
                                            className={`solve-omr-quick-bubble ${isMarked ? 'is-marked' : ''}`}
                                            onClick={(event) => handleAnswerClick(
                                                quickAnswerQuestion.id,
                                                optionNumber,
                                                performance.timeOrigin + event.timeStamp,
                                            )}
                                            aria-label={`${quickAnswerQuestion.number}번 보기 ${optionNumber}`}
                                            aria-pressed={isMarked}
                                        >
                                            {optionNumber}
                                        </button>
                                    );
                                })}
                            </div>
                            {hasActiveDrawings && (
                                <span
                                    className={`solve-omr-quick-handwriting ${handwritingArchiveEnabled ? '' : 'is-temporary'}`}
                                    title={handwritingArchiveEnabled ? "필기 보관" : "필기 임시"}
                                >
                                    <PenLine size={11} aria-hidden="true" />
                                    {activeDrawingStrokeCount}
                                </span>
                            )}
                            {nextQuickTarget && (
                                <button
                                    type="button"
                                    className="solve-omr-quick-next"
                                    onClick={() => handleQuestionClick(nextQuickTarget.id)}
                                    title={`${nextQuickTarget.number}번 미답 문항으로 이동`}
                                >
                                    미답
                                </button>
                            )}
                        </div>
                    )}
                </div>

                {/* OMR Sheet (Right, responsive card view) */}
                <div id="solve-omr-pane" className={`solve-omr-pane ${isOMRCollapsed ? 'is-collapsed' : ''}`} style={{
                    width: isOMRCollapsed ? '0' : '440px',
                    maxWidth: isOMRCollapsed ? '0' : '40vw',
                    flexShrink: 0,
                    transition: 'width 0.24s, max-width 0.24s, flex-basis 0.24s',
                    background: 'var(--background)',
                    backdropFilter: 'var(--solve-omr-pane-backdrop, none)',
                    WebkitBackdropFilter: 'var(--solve-omr-pane-backdrop, none)',
                    display: 'flex',
                    flexDirection: 'column'
                }} aria-hidden={isOMRCollapsed} inert={isOMRCollapsed}>
                    <div className="solve-omr-pane-header">
                        <div className="solve-omr-pane-title">
                            <span>OMR 답안</span>
                            <strong>{answeredCount}/{totalQuestions}</strong>
                            {hasActiveDrawings && (
                                <div
                                    className={`solve-omr-pane-handwriting ${handwritingArchiveEnabled ? '' : 'is-temporary'}`}
                                    title={handwritingArchiveEnabled
                                        ? `${getPlanLabel(currentPlan)} 플랜: 제출 후 필기 보관 · ${activeDrawingPageCount}p · ${handwritingStatusDetail}`
                                        : "Free 플랜: 제출 후 필기 원본 미보관"}
                                >
                                    <PenLine size={12} aria-hidden="true" />
                                    <span>{handwritingArchiveEnabled ? '필기 보관' : '필기 임시'} {handwritingStatusDetail}</span>
                                </div>
                            )}
                        </div>
                        <div className="solve-omr-pane-actions">
                            <button
                                type="button"
                                className="solve-omr-next-button"
                                onClick={() => nextUnansweredQuestion && handleQuestionClick(nextUnansweredQuestion.id)}
                                disabled={!nextUnansweredQuestion}
                                title={nextUnansweredQuestion ? `${nextUnansweredQuestion.number}번 미답 문항으로 이동` : "모든 문제 표기 완료"}
                            >
                                {nextUnansweredQuestion ? `${nextUnansweredQuestion.number}번 미답` : "완료"}
                            </button>
                            <button
                                type="button"
                                className="solve-omr-pane-close"
                                onClick={toggleOMRPanel}
                                title="답안지 접기"
                                aria-label="답안지 접기"
                            >
                                <PanelRightClose size={16} />
                            </button>
                        </div>
                    </div>
                    <div style={{ flex: 1, overflowY: 'auto' }} className="scroll-custom solve-omr-scroll">
                        {currentQuestion?.subQuestions?.length ? (
                            <section aria-label={`${currentQuestion.number}번 심화 응답`} style={{ margin: '0.75rem', padding: '0.75rem', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', background: 'var(--surface)', display: 'grid', gap: '0.7rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem' }}>
                                    <strong style={{ fontSize: '0.82rem' }}>{currentQuestion.number}번 심화 응답</strong>
                                    <span style={{ fontSize: '0.68rem', color: 'var(--muted)' }}>점수에는 반영되지 않습니다</span>
                                </div>
                                {currentQuestion.subQuestions.map((subQuestion, index) => {
                                    const maxLength = subQuestion.maxLength || 300;
                                    const value = subQuestionAnswers[currentQuestion.id]?.[subQuestion.id]?.body || '';
                                    return (
                                        <label key={subQuestion.id} style={{ display: 'grid', gap: '0.3rem', fontSize: '0.76rem', fontWeight: 800 }}>
                                            <span>{String.fromCharCode(65 + index)}. {subQuestion.prompt} {subQuestion.required && <em style={{ color: 'var(--error)', fontStyle: 'normal' }}>(필수)</em>}</span>
                                            <textarea
                                                data-question-id={currentQuestion.id}
                                                data-sub-question-id={subQuestion.id}
                                                value={value}
                                                maxLength={maxLength}
                                                onChange={event => handleSubQuestionAnswer(currentQuestion.id, subQuestion.id, event.target.value, maxLength)}
                                                placeholder="생각이나 근거를 짧게 적어주세요."
                                                className="input-field"
                                                style={{ minHeight: 72, resize: 'vertical', padding: '0.55rem', fontSize: '0.8rem', lineHeight: 1.5 }}
                                            />
                                            <span style={{ justifySelf: 'end', color: 'var(--muted)', fontSize: '0.66rem', fontWeight: 600 }}>{value.length}/{maxLength}</span>
                                        </label>
                                    );
                                })}
                            </section>
                        ) : null}
                        <OMRCardView
                            title={examData.title}
                            questions={activeExamQuestions}
                            userAnswers={studentAnswers}
                            selectedQuestionId={currentQuestionId}
                            onAnswerClick={(questionId, optionIndex) => handleAnswerClick(
                                questionId,
                                optionIndex,
                                performance.timeOrigin + performance.now(),
                            )}
                            onQuestionClick={handleQuestionClick}
                            mode="solve"
                            questionDrawings={activeQuestionDrawings}
                        />
                    </div>
                </div>
            </div>

            {submitConfirm && (
                <SubmitConfirmDialog
                    state={submitConfirm}
                    onClose={() => {
                        setSubmitConfirm(null);
                        window.requestAnimationFrame(() => {
                            document.querySelector<HTMLElement>('.solve-submit-button')?.focus();
                        });
                    }}
                    onConfirm={confirmSubmit}
                    onGoToFirstBlank={goToFirstUnansweredQuestion}
                />
            )}

            {submissionProgress && (
                <SubmissionProgressOverlay
                    phase={submissionProgress}
                    delayed={submissionDelayed}
                    onRetry={retryUncertainSubmission}
                    onCorrectAnswers={recoverIncompleteSubmission}
                />
            )}

            {guestSubmitPending && (
                <GuestNameDialog
                    value={guestName}
                    onChange={setGuestName}
                    onClose={() => {
                        setGuestSubmitPending(null);
                        setGuestName("");
                    }}
                    onSubmit={submitGuestName}
                />
            )}

            {teacherAuthOpen && (
                <TeacherPasswordDialog
                    identifier={teacherIdentifier}
                    password={teacherPassword}
                    error={teacherAuthError}
                    isChecking={isTeacherAuthing}
                    onIdentifierChange={setTeacherIdentifier}
                    onPasswordChange={setTeacherPassword}
                    onClose={() => {
                        setTeacherAuthOpen(false);
                        setTeacherIdentifier("");
                        setTeacherPassword("");
                        setTeacherAuthError("");
                        setIsTeacherMode(false);
                    }}
                    onSubmit={submitTeacherPassword}
                />
            )}

            {/* Factual away-session notice */}
            {showFocusWarning && (
                <div style={{
                    position: 'fixed',
                    inset: 0,
                    backgroundColor: 'rgba(15, 23, 42, 0.82)',
                    backdropFilter: 'blur(12px)',
                    zIndex: 9999,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '1.5rem',
                    animation: 'fadeIn 0.2s ease-out',
                }}>
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="solve-focus-warning-title"
                        style={{
                            background: 'var(--background, white)',
                            border: '1.5px solid rgba(239, 68, 68, 0.45)',
                            borderRadius: '20px',
                            padding: '2.5rem 2rem',
                            maxWidth: '480px',
                            width: '100%',
                            textAlign: 'center',
                            boxShadow: '0 25px 60px -15px rgba(239, 68, 68, 0.28), 0 0 0 1px rgba(239, 68, 68, 0.12)',
                            animation: 'slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
                        }}
                    >
                        {/* Pulse Ring Caution Badge */}
                        <div style={{
                            width: 76,
                            height: 76,
                            borderRadius: '50%',
                            background: 'rgba(239, 68, 68, 0.1)',
                            border: '1px solid rgba(239, 68, 68, 0.25)',
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            margin: '0 auto 1.25rem',
                            animation: 'cautionPulseRing 2s infinite ease-out',
                        }}>
                            <AlertTriangle size={38} color="#ef4444" />
                        </div>
                        <h2 id="solve-focus-warning-title" style={{
                            fontSize: '1.35rem',
                            fontWeight: 850,
                            color: '#ef4444',
                            marginBottom: '0.65rem',
                            letterSpacing: '-0.02em',
                        }}>
                            시험 화면 이탈 안내
                        </h2>
                        <p style={{
                            fontSize: '0.95rem',
                            color: 'var(--foreground)',
                            lineHeight: 1.65,
                            marginBottom: '1.25rem',
                            wordBreak: 'keep-all',
                        }}>
                            {focusWarningMessage}
                        </p>
                        <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            background: 'rgba(239, 68, 68, 0.08)',
                            border: '1px solid rgba(239, 68, 68, 0.2)',
                            borderRadius: '10px',
                            padding: '0.75rem 1rem',
                            marginBottom: '1rem',
                            fontSize: '0.9rem',
                            color: '#ef4444',
                        }}>
                            <span style={{ fontWeight: 600 }}>화면 이탈 기록</span>
                            <span style={{ fontWeight: 800, fontSize: '1.05rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                                <span style={{
                                    display: 'inline-block',
                                    width: 8,
                                    height: 8,
                                    borderRadius: '50%',
                                    background: '#ef4444',
                                    animation: 'pulse 1s infinite',
                                }} />
                                현재 {tabFociLostCount}회 기록됨
                            </span>
                        </div>
                        <div style={{
                            background: 'var(--surface-sunken, rgba(0,0,0,0.02))',
                            borderRadius: '8px',
                            padding: '0.6rem 0.85rem',
                            marginBottom: '1.75rem',
                            fontSize: '0.82rem',
                            color: 'var(--muted)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '0.45rem',
                            border: '1px solid var(--border)',
                        }}>
                            <span>🔒</span>
                            <span>작성 중이던 모든 답안은 안전하게 보존되어 있습니다.</span>
                        </div>
                        <button
                            autoFocus
                            onClick={() => setShowFocusWarning(false)}
                            style={{
                                background: '#ef4444',
                                color: 'white',
                                border: 'none',
                                borderRadius: '10px',
                                padding: '0.85rem 2rem',
                                fontWeight: 700,
                                fontSize: '0.95rem',
                                cursor: 'pointer',
                                transition: 'all 0.2s ease',
                                minHeight: '44px',
                                width: '100%',
                                boxShadow: '0 4px 14px rgba(239, 68, 68, 0.35)',
                            }}
                            onMouseOver={(e) => {
                                e.currentTarget.style.background = '#dc2626';
                                e.currentTarget.style.transform = 'translateY(-1px)';
                            }}
                            onMouseOut={(e) => {
                                e.currentTarget.style.background = '#ef4444';
                                e.currentTarget.style.transform = 'translateY(0)';
                            }}
                        >
                            확인하고 시험으로 돌아가기
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
