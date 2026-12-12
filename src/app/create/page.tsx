"use client";

import { useAnswerKeyDetection } from "./useAnswerKeyDetection";
import CsatImportPanel from "./CsatImportPanel";
import { isCsatNumeric, pdfTextItems } from "@/lib/csatImport";
import { withEvidenceCoordinates } from "@/lib/questionResultBuilder";
import NumericAnswer from "@/components/NumericAnswer";
import ExamSetupPanel from "./ExamSetupPanel";
import { applyExamSetupPreset, applyMixedPointScores, ambiguousQuestionPages, EXAM_SETUP_PRESETS, invalidateChangedPdfAnalyses, mergeQuestionPdfPlacements, parseNumberSelection, questionIdentity, questionPdfSourceChanged, type ExamSetupPreset } from "./examSetup";
import { normalizeExamAuthoringSettings } from "@/lib/examAuthoringSettings";
import BrandLogo from "@/components/BrandLogo";
import OMRCardView from "@/components/OMRCardView";
import OMRPreview from "@/components/OMRPreview";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import type { PDFDocumentLoadingTask } from "pdfjs-dist";
import { loadPdfJs, PDF_CMAP_OPTIONS } from "@/lib/pdfjsRuntime";
import TeacherLogoutButton from "@/components/TeacherLogoutButton";
import TeacherSessionChip from "@/components/TeacherSessionChip";
import ThemeToggle from "@/components/ThemeToggle";
import CreatePdfUploadPlaceholder from "@/components/CreatePdfUploadPlaceholder";
import { useDialogFocus } from "@/hooks/useDialogFocus";
import { useUnsavedChangesWarning } from "@/hooks/useUnsavedChangesWarning";
import { useEditorDraftAutosave } from "./useEditorDraftAutosave";
import { activateFilePicker } from "@/lib/activateFilePicker";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "@/components/Toast";
import {
    finalizeTeacherExamAssetUpload,
    getTeacherRemoteAssetUrl,
    prepareTeacherExamAssetUpload,
} from "@/app/actions/remoteAssets";
import {
    getTeacherExamEntryInviteMetadata,
    loadTeacherCanonicalExam,
    revokeTeacherExamEntryInvite,
    rotateTeacherExamEntryInvite,
    saveTeacherCanonicalExam,
} from "@/app/actions/teacherExam";
import {
    clearTeacherIndividualAssignment,
    loadTeacherIndividualAssignment,
    saveTeacherIndividualAssignment,
} from "@/app/actions/teacherAssignment";
import { ArrowUpToLine, BrainCircuit, ChevronDown, Crosshair, Eye, FileText, FolderOpen, Loader2, Maximize2, Minimize2, PanelRightClose, PanelRightOpen, RefreshCw, Redo2, RotateCcw, Save, Settings2, Unlink, Undo2, UploadCloud, X, ZoomIn, ZoomOut } from "lucide-react";

function PdfViewerLoading() {
    return (
        <div className="pdf-viewer-scroll scroll-custom" style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#525659' }}>
            <div className="pdf-upload-empty pdf-upload-empty--loading" aria-live="polite">
                <div className="pdf-upload-empty-icon">
                    <UploadCloud size={30} aria-hidden="true" />
                </div>
                <p>PDF 뷰어 준비 중</p>
                <span>문제지나 답지를 업로드하면 이 영역에서 바로 확인합니다.</span>
                <strong>문제지 · 답지 PDF</strong>
            </div>
        </div>
    );
}

const PDFViewer = dynamic(() => import("@/components/PDFViewer"), {
    ssr: false,
    loading: PdfViewerLoading,
});
const ExamContentAnalysisPanel = dynamic(() => import("@/components/ExamContentAnalysisPanel"), { ssr: false });
const AnswerImportModal = dynamic(() => import("@/components/AnswerImportModal"), { ssr: false });
const DistributeModal = dynamic(() => import("@/components/DistributeModal"), { ssr: false });
import { Suspense, useState, useEffect, useLayoutEffect, useId, useRef, useCallback, useMemo, useSyncExternalStore, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { DEFAULT_CHOICE_COUNT, questionChoiceCount, type Exam, type Question, type QuestionSubQuestion, type QuestionSubQuestionTemplateId } from "@/types/omr";
import type { ParsedAnswer } from "@/services/answerParser";
import { applyReviewedExamContentAnalysis, discardDraftExamContentAnalysis, invalidateQuestionAnalysisForPdfChange } from "@/lib/examContentAnalysis";
import { deleteStoredData, saveFileDataUrl, storedDataUrlToFile } from "@/utils/blobStore";
import { secureRandomId } from "@/utils/ids";
import { isPdfFileByMagic, uploadTeacherPdfDirect } from "@/lib/directTeacherAssetUpload.client";
import { createEditorRouteGenerationController } from "@/lib/editorRouteGeneration";
import { validateExamDraft } from "@/lib/examValidation";
import { applyFastAnswers, parseFastAnswerInput } from "@/lib/fastAnswerInput";
import { buildSolveShareUrl, isShareUrlReachableByStudents } from "@/lib/shareLink";
import type { DistributionShareResultLike } from "@/lib/distributionInviteRotation";
import type {
    ExamEntryInviteMetadata,
    ExamEntryInviteRawUrlState,
} from "@/lib/examEntryInviteLifecycle";
import { buildExamServiceReadiness, type ExamServiceReadinessLevel } from "@/lib/examServiceReadiness";
import { readStoredExamDefaults } from "@/lib/appSettings";
import {
    MAX_QUESTION_COUNT,
    MIN_QUESTION_COUNT,
    QUESTION_COUNT_CLAMPED_NOTICE,
    resolveQuestionCountInput,
} from "@/lib/questionCount";
import { readLocalExam, saveExam, saveLocalExam } from "@/lib/omrPersistence";
import { attachInferredQuestionPdfRegions } from "@/lib/handwritingAnalytics";
import {
    detectQuestionLocationsFromText,
    findMissingExpectedQuestionNumbers,
    isBetterDetectedQuestionPlacement,
    type DetectedQuestionPlacement,
} from "@/lib/pdfQuestionDetection";
import {
    attachInferredPassageRegions,
    attachInferredPassageSources,
    detectPassageGroupsFromPdfText,
    selectPassageGroupsForQuestions,
    type PdfPageTextItems,
} from "@/lib/pdfPassageGrouping";
import { summarizePersistenceWrite } from "@/lib/persistenceFeedback";
import { hasPlanEntitlement } from "@/utils/plans";
import { useServerPlan } from "@/lib/useServerPlan";
import { readActiveWorkspaceContext } from "@/lib/workspaceContext";
import {
    buildQuestionLabelCandidates,
    EMPTY_QUESTION_LABEL_SETTINGS,
    hideQuestionLabelCandidate,
    questionLabelSettingsStorageKey,
    questionLabelUsageValues,
    readQuestionLabelSettings,
    recordQuestionLabelSettingUsage,
    restoreHiddenQuestionLabelCandidates,
    writeQuestionLabelSettings,
    type QuestionLabelCandidate,
    type QuestionLabelCandidateSource,
    type QuestionLabelSettingUsageInput,
    type QuestionLabelSettings,
} from "@/lib/questionLabelSettings";
import {
    addSubQuestionToTargets,
    createSubQuestion,
    estimateSubQuestionSeconds,
    MAX_SUB_QUESTIONS_PER_QUESTION,
    normalizeSubQuestionMaxLength,
    SUB_QUESTION_TEMPLATES,
} from "@/lib/subQuestions";
import {
    clearNewExamPublishTarget,
    deleteScopedDraftPdfAssets,
    getOrCreateNewExamPublishTarget,
    getOrCreatePdfUploadAttemptNonce,
    isEditDraftNewerThanExam,
    isNewExamDraftDirty,
    initialCreateWorkspacePanel,
    isLoadedExamCurrentForEdit,
    mergePdfHydrationFailures,
    rotatePdfUploadAttemptNonce,
    recoverableDraftPdfAssets,
    retryPendingScopedDraftPdfCleanup,
    resolvePdfHydrationPairSequentially,
    resolveExamEditorLoad,
    runPdfAssetUploadsSequentially,
    safeBrowserStorage,
    scopedExamDraftStorageKey,
    shouldApplyAutoDetectOutcome,
    shouldApplyPdfHydrationOutcome,
    shouldUploadExamPdf,
    withExclusiveExamPublishLock,
    type ExamPublishLockManager,
} from "./createPageHelpers";

type CreatePdfMenuProps = {
    problemFileName?: string;
    answerFileName?: string;
    onChooseProblem: () => void;
    onChooseAnswer: () => void;
};

function CreatePdfMenu({ problemFileName, answerFileName, onChooseProblem, onChooseAnswer }: CreatePdfMenuProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [activeItemIndex, setActiveItemIndex] = useState(0);
    const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0, width: 272 });
    const rootRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
    const menuId = useId();

    const updateMenuPosition = useCallback(() => {
        const trigger = triggerRef.current;
        if (!trigger) return;
        const rect = trigger.getBoundingClientRect();
        const edgeGap = 8;
        const width = Math.min(272, window.innerWidth - edgeGap * 2);
        const left = Math.min(Math.max(edgeGap, rect.left), window.innerWidth - width - edgeGap);
        setMenuPosition({ top: rect.bottom + 7, left, width });
    }, []);

    const focusMenuItem = useCallback((index: number) => {
        setActiveItemIndex(index);
        requestAnimationFrame(() => itemRefs.current[index]?.focus());
    }, []);

    const openMenu = useCallback((focusIndex = 0) => {
        updateMenuPosition();
        setIsOpen(true);
        focusMenuItem(focusIndex);
    }, [focusMenuItem, updateMenuPosition]);

    useEffect(() => {
        if (!isOpen) return;

        const handlePointerDown = (event: PointerEvent) => {
            const target = event.target as Node;
            if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setIsOpen(false);
        };
        const handleFocusIn = (event: FocusEvent) => {
            const target = event.target as Node | null;
            if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setIsOpen(false);
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") {
                event.preventDefault();
                setIsOpen(false);
                triggerRef.current?.focus();
                return;
            }
            if (event.key === "Tab" && menuRef.current?.contains(document.activeElement)) {
                event.preventDefault();
                setIsOpen(false);
                requestAnimationFrame(() => triggerRef.current?.focus());
                return;
            }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
            const items = itemRefs.current.filter((item): item is HTMLButtonElement => Boolean(item));
            if (items.length === 0 || !menuRef.current?.contains(document.activeElement)) return;
            event.preventDefault();
            const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
            let nextIndex = 0;
            if (event.key === "End") nextIndex = items.length - 1;
            else if (event.key === "Home") nextIndex = 0;
            else if (currentIndex < 0) nextIndex = event.key === "ArrowDown" ? 0 : items.length - 1;
            else if (event.key === "ArrowDown") nextIndex = (currentIndex + 1) % items.length;
            else nextIndex = (currentIndex - 1 + items.length) % items.length;
            focusMenuItem(nextIndex);
        };
        const handleViewportChange = () => updateMenuPosition();

        document.addEventListener("pointerdown", handlePointerDown);
        document.addEventListener("focusin", handleFocusIn);
        document.addEventListener("keydown", handleKeyDown);
        window.addEventListener("resize", handleViewportChange);
        window.addEventListener("scroll", handleViewportChange, true);
        return () => {
            document.removeEventListener("pointerdown", handlePointerDown);
            document.removeEventListener("focusin", handleFocusIn);
            document.removeEventListener("keydown", handleKeyDown);
            window.removeEventListener("resize", handleViewportChange);
            window.removeEventListener("scroll", handleViewportChange, true);
        };
    }, [focusMenuItem, isOpen, updateMenuPosition]);

    const chooseFile = (choose: () => void) => {
        setIsOpen(false);
        choose();
    };

    const handleFocusLeave = (relatedTarget: EventTarget | null) => {
        const nextTarget = relatedTarget as Node | null;
        if (!rootRef.current?.contains(nextTarget) && !menuRef.current?.contains(nextTarget)) setIsOpen(false);
    };

    const menu = isOpen && typeof document !== "undefined" ? createPortal(
        <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label="PDF 관리"
            className="create-pdf-menu"
            style={menuPosition}
            onBlur={event => handleFocusLeave(event.relatedTarget)}
        >
            <button
                ref={element => { itemRefs.current[0] = element; }}
                type="button"
                role="menuitem"
                tabIndex={activeItemIndex === 0 ? 0 : -1}
                aria-label="문제지 PDF 선택"
                onClick={() => chooseFile(onChooseProblem)}
            >
                <FileText size={17} aria-hidden="true" />
                <span><strong>문제지 PDF</strong><small>{problemFileName || "파일 선택"}</small></span>
            </button>
            <button
                ref={element => { itemRefs.current[1] = element; }}
                type="button"
                role="menuitem"
                tabIndex={activeItemIndex === 1 ? 0 : -1}
                aria-label="답지 PDF 선택"
                onClick={() => chooseFile(onChooseAnswer)}
            >
                <FileText size={17} aria-hidden="true" />
                <span><strong>답지 PDF</strong><small>{answerFileName || "파일 선택"}</small></span>
            </button>
        </div>,
        document.body,
    ) : null;

    return (
        <>
        <div
            ref={rootRef}
            className="create-pdf-menu-root"
            onBlur={event => handleFocusLeave(event.relatedTarget)}
        >
            <button
                ref={triggerRef}
                type="button"
                className="btn btn-secondary create-pdf-menu-trigger"
                aria-label="PDF 관리"
                aria-haspopup="menu"
                aria-expanded={isOpen}
                aria-controls={menuId}
                onClick={() => {
                    if (isOpen) setIsOpen(false);
                    else openMenu(0);
                }}
                onKeyDown={(event) => {
                    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                    event.preventDefault();
                    openMenu(event.key === "ArrowDown" ? 0 : 1);
                }}
            >
                <UploadCloud size={16} aria-hidden="true" />
                <span>PDF 관리</span>
                <ChevronDown size={14} aria-hidden="true" />
            </button>
        </div>
        {menu}
        </>
    );
}

// ─── Autosave + history constants ────────────────────────────────────
const AUTOSAVE_INTERVAL_MS = 2000;
const HISTORY_LIMIT = 20;
const PDF_PANE_MIN_WIDTH = 200;
const PDF_PANE_DEFAULT_WIDTH = 600;
const SETTINGS_SIDEBAR_MIN_WIDTH = 250;
const SETTINGS_SIDEBAR_DEFAULT_WIDTH = 360;
const SETTINGS_SIDEBAR_COMFORT_WIDTH = 500;
const PREVIEW_PANE_MIN_WIDTH = 260;
const PREVIEW_SCALE_REFERENCE_WIDTH = 460;
const PREVIEW_SCALE_MIN = PREVIEW_PANE_MIN_WIDTH / PREVIEW_SCALE_REFERENCE_WIDTH;
const PREVIEW_RAIL_WIDTH = 64;
const DESKTOP_RESIZER_TOTAL_WIDTH = 12;
const PDF_PANE_EXPANDED_MIN_WIDTH = 300;
const SETTINGS_ZOOM_MIN = 0.9;
const SETTINGS_ZOOM_MAX = 1.18;
const SETTINGS_ZOOM_STEP = 0.08;
const AUTO_DETECT_TIMEOUT_MS = 90_000;
type QuestionDifficulty = NonNullable<NonNullable<Question["tags"]>["difficulty"]>;
type CreateWorkspacePanel = 'pdf' | 'settings' | 'preview';

function buildDefaultQuestions(count: number, choices: 4 | 5, score: number): Question[] {
    return Array.from({ length: count }, (_, index) => ({
        id: index + 1,
        number: index + 1,
        choices,
        score,
    }));
}

function clampLayoutWidth(value: number, min: number, max: number): number {
    const safeMax = Math.max(min, max);
    return Math.max(min, Math.min(value, safeMax));
}

const DIFFICULTY_OPTIONS: Array<{ value: QuestionDifficulty; label: string; tone: string }> = [
    { value: "easy", label: "기초", tone: "#10b981" },
    { value: "medium", label: "표준", tone: "#6366f1" },
    { value: "hard", label: "심화", tone: "#f59e0b" },
    { value: "killer", label: "킬러", tone: "#ef4444" },
];

const COGNITIVE_LEVEL_OPTIONS: Array<{ value: NonNullable<Question["tags"]>["cognitiveLevel"]; label: string }> = [
    { value: "recall", label: "암기" },
    { value: "understanding", label: "이해" },
    { value: "application", label: "적용" },
    { value: "reasoning", label: "추론" },
];

const DEFAULT_LABEL_PRESETS = ["문법", "독해", "어휘", "듣기", "추론"];
const DEFAULT_MISTAKE_TYPES = ["개념 부족", "계산 실수", "시간 부족", "지문 오독", "선택지 함정"];
const DURATION_PRESETS = [20, 30, 45, 50, 60, 90];
const PDF_ACCEPT = "application/pdf,.pdf";
const SCHEDULE_PRESETS = [
    { key: "now", label: "지금" },
    { key: "today-19", label: "오늘 19:00" },
    { key: "tomorrow-09", label: "내일 09:00" },
    { key: "tomorrow-19", label: "내일 19:00" },
] as const;

function labelCandidateSourceLabel(source: QuestionLabelCandidateSource): string {
    if (source === "current") return "현재";
    if (source === "recent") return "최근";
    return "기본";
}

function labelSettingsUsageFromQuestions(questions: Question[]): QuestionLabelSettingUsageInput {
    return {
        labels: questions.map(question => question.label),
        units: questions.map(question => question.tags?.unit),
        concepts: questions.map(question => question.tags?.concept),
    };
}

function uniqueUsageCount(usage: QuestionLabelSettingUsageInput): number {
    const values = [
        ...(usage.labels || []),
        ...(usage.units || []),
        ...(usage.concepts || []),
    ]
        .map(value => typeof value === "string" ? value.trim() : "")
        .filter(Boolean);
    return new Set(values).size;
}

interface EditorDraftAssets {
    pdfData?: string;
    pdfDataRef?: Exam["pdfDataRef"];
    answerKeyPdf?: string;
    answerKeyPdfRef?: Exam["answerKeyPdfRef"];
}

interface EditorDraft extends EditorDraftAssets {
    authoringSettings?: Exam["authoringSettings"];
    title: string;
    questionsCount: number;
    columns: number;
    questions: Question[];
    defaultChoices: 4 | 5;
    durationMin: number | "";
    startAt: string;
    endAt: string;
    savedAt: string;
}

interface HistorySnapshot {
    authoringSettings?: Exam["authoringSettings"];
    title: string;
    questionsCount: number;
    columns: number;
    questions: Question[];
    defaultChoices: 4 | 5;
    durationMin: number | "";
    startAt: string;
    endAt: string;
}

interface LabelBatchState {
    start: number;
    end: number;
    label: string;
    unit: string;
    concept: string;
    difficulty: QuestionDifficulty | "";
}

type SubQuestionBatchTarget = 'all' | 'range' | 'specific';

type CreateConfirmState =
    | { kind: "setup"; title: string; body: string; apply: () => void }
    | { kind: "restoreDraft"; draft: EditorDraft }
    | { kind: "shrinkQuestions"; nextCount: number; losing: number }
    | { kind: "fourChoices"; losing: number }
    | { kind: "expandImportedAnswers"; maxQuestion: number; answers: ParsedAnswer[] };

function CreateConfirmDialog({
    state,
    onCancel,
    onConfirm,
    onDismiss,
}: {
    state: CreateConfirmState;
    onCancel: () => void;
    onConfirm: () => void;
    onDismiss: () => void;
}) {
    // Backdrop / Escape must never be the destructive path (esp. deleting a
    // recovered draft): they resolve to the safe, non-destructive action.
    const titleId = useId();
    const dialogRef = useDialogFocus(
        true,
        onDismiss,
        state.kind === "restoreDraft" ? "[data-restore-draft]" : undefined,
    );
    const copy = (() => {
        if (state.kind === "setup") return { title: state.title, body: state.body, cancel: "취소", confirm: "확인하고 적용", tone: "var(--primary)" };
        if (state.kind === "restoreDraft") {
            return {
                title: "임시 초안 복원",
                body: "저장된 임시 초안이 있습니다. 복원하면 이전에 작업하던 문항과 설정을 이어서 편집합니다.",
                cancel: "초안 삭제",
                confirm: "복원",
                tone: "var(--primary)",
            };
        }
        if (state.kind === "shrinkQuestions") {
            return {
                title: "문항 수 줄이기",
                body: `${state.losing}개 문항의 정답이 함께 삭제됩니다. 문항 수를 ${state.nextCount}개로 줄일까요?`,
                cancel: "유지",
                confirm: "줄이기",
                tone: "var(--error)",
            };
        }
        if (state.kind === "fourChoices") {
            return {
                title: "4지선다로 변경",
                body: `5번으로 지정된 정답 ${state.losing}개가 비워집니다. 4지선다로 바꿀까요?`,
                cancel: "유지",
                confirm: "변경",
                tone: "var(--error)",
            };
        }
        return {
            title: "문항 수 늘리기",
            body: `가져온 정답이 ${state.maxQuestion}번까지 있습니다. 문항 수를 ${state.maxQuestion}개로 늘리고 모두 적용할까요?`,
            cancel: "현재 문항까지만",
            confirm: "늘리고 적용",
            tone: "var(--primary)",
        };
    })();

    return (
        <div
            role="presentation"
            onClick={onDismiss}
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 1200,
                background: 'rgba(15,23,42,0.58)',
                backdropFilter: 'blur(8px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1rem',
            }}
        >
            <div
                ref={dialogRef}
                className="balanced-dialog-panel"
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                onClick={(e) => e.stopPropagation()}
                style={{
                    width: '100%',
                    maxWidth: 430,
                    background: 'var(--surface)',
                    color: 'var(--foreground)',
                    border: '1px solid var(--border)',
                    borderRadius: 'var(--radius-lg)',
                    boxShadow: '0 24px 60px rgba(0,0,0,0.28)',
                    padding: '1.5rem',
                }}
            >
                <h2 id={titleId} style={{ fontSize: '1.15rem', fontWeight: 800, marginBottom: '0.65rem' }}>
                    {copy.title}
                </h2>
                <p style={{ color: 'var(--muted)', lineHeight: 1.7, fontSize: '0.95rem', wordBreak: 'keep-all', marginBottom: '1.25rem' }}>
                    {copy.body}
                </p>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <button
                        type="button"
                        onClick={onCancel}
                        style={{ padding: '0.7rem 1rem', background: 'var(--surface)', color: 'var(--foreground)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)', fontWeight: 700, fontSize: '0.9rem' }}
                    >
                        {copy.cancel}
                    </button>
                    <button
                        type="button"
                        onClick={onConfirm}
                        data-restore-draft={state.kind === "restoreDraft" ? "" : undefined}
                        style={{ padding: '0.7rem 1rem', background: copy.tone, color: 'white', borderRadius: 'var(--radius-md)', fontWeight: 800, fontSize: '0.9rem' }}
                    >
                        {copy.confirm}
                    </button>
                </div>
            </div>
        </div>
    );
}

function safeSetLocal(key: string, value: string): boolean {
    try {
        localStorage.setItem(key, value);
        return true;
    } catch {
        toast.error("저장 공간 부족", "오래된 시험을 정리하거나 용량을 확인하세요.");
        return false;
    }
}

function splitTagInput(value: string): string[] {
    return value
        .split(",")
        .map(item => item.trim())
        .filter(Boolean);
}

function toLocalDateTimeInput(date: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function addMinutesToLocalInput(value: string, minutes: number): string {
    if (!value || !Number.isFinite(minutes)) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return toLocalDateTimeInput(new Date(date.getTime() + minutes * 60 * 1000));
}

function joinTagInput(value?: string[]): string {
    return value?.join(", ") || "";
}

function formatRegionPercent(value: number): string {
    return `${Math.round(value * 100)}%`;
}

// One signal grammar for every 설계 체크 status surface:
// text = theme-tuned --text-* token, dot/accent = raw status token,
// background = 10% token over surface, border = 28% token over border.
function readinessTone(level: ExamServiceReadinessLevel): { color: string; accent: string; background: string; border: string } {
    const token = level === "ready" ? "success" : level === "warning" ? "warning" : "error";
    return {
        color: `var(--text-${token})`,
        accent: `var(--${token})`,
        background: `color-mix(in srgb, var(--${token}) 10%, var(--surface))`,
        border: `color-mix(in srgb, var(--${token}) 28%, var(--border))`,
    };
}

function CreateEditorLoadingShell() {
    return (
        <div
            aria-busy="true"
            aria-label="시험 편집기를 불러오는 중"
            style={{
                minHeight: 'var(--app-viewport-height, 100dvh)',
                background: 'var(--background)',
                display: 'grid',
                gridTemplateRows: '72px 1fr',
            }}
        >
            <div style={{ borderBottom: '1px solid var(--border)', padding: '1rem 1.5rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                <div className="animate-pulse" style={{ width: 160, height: 36, borderRadius: 'var(--radius-full)', background: 'rgba(148,163,184,0.18)' }} />
                <div className="animate-pulse" style={{ marginLeft: 'auto', width: 220, height: 40, borderRadius: 'var(--radius-full)', background: 'rgba(148,163,184,0.18)' }} />
            </div>
            <div style={{ padding: '1rem', display: 'grid', gridTemplateColumns: 'minmax(240px, 0.8fr) minmax(0, 1.7fr)', gap: '1rem' }}>
                <div className="animate-pulse" style={{ borderRadius: 'var(--radius-lg)', background: 'rgba(148,163,184,0.14)' }} />
                <div className="animate-pulse" style={{ borderRadius: 'var(--radius-lg)', background: 'rgba(148,163,184,0.1)' }} />
            </div>
            <span className="sr-only" role="status" aria-live="polite">시험 편집기를 준비하고 있습니다.</span>
        </div>
    );
}

// Cache browser storage snapshots between storage notifications. Reading in
// the subscription keeps SSR deterministic and gives React one external-state
// transition instead of a chain of mount effects updating editor state.
function createEditorStorageStore(editId: string | null, slot: string, retryGeneration: number) {
        const read = () => {
            const context = readActiveWorkspaceContext(safeBrowserStorage(() => window.sessionStorage));
            let key = "";
            try {
                if (context.organizationId && context.actorUserId) {
                    key = scopedExamDraftStorageKey(editId, context.organizationId, context.actorUserId);
                }
            } catch { /* An incomplete scope must never use a shared key. */ }
            const local = safeBrowserStorage(() => window.localStorage);
            const labelKey = questionLabelSettingsStorageKey(context.organizationId);
            return {
                slot, retryGeneration, key, labelKey,
                labelScope: context.actorLabel ? `${context.actorLabel} 최근` : "이 브라우저 최근",
                labels: readQuestionLabelSettings(local, labelKey),
                draft: key ? local.getItem(key) : null,
                cleanupPending: Boolean(key && local.getItem(`${key}:cleanupPending`)),
            };
        };
        let snapshot: ReturnType<typeof read> | null = null;
        return {
            getSnapshot: () => snapshot,
            subscribe: (notify: () => void) => {
                const refresh = () => {
                    const next = read();
                    if (JSON.stringify(next) === JSON.stringify(snapshot)) return;
                    snapshot = next;
                    notify();
                };
                window.addEventListener("storage", refresh);
                refresh();
                return () => window.removeEventListener("storage", refresh);
            },
        };
}

function useEditorStoredState(editId: string | null, slot: string, retryGeneration: number) {
    const store = useMemo(() => createEditorStorageStore(editId, slot, retryGeneration), [editId, slot, retryGeneration]);
    return useSyncExternalStore(store.subscribe, store.getSnapshot, () => null);
}

export default function CreateOMRPage() {
    return (
        <Suspense fallback={<CreateEditorLoadingShell />}>
            <CreateOMRPageInner />
        </Suspense>
    );
}

function CreateOMRPageInner() {
    const searchParams = useSearchParams();
    const router = useRouter();
    const editId = searchParams?.get('edit') || null;
    const editorDraftSlot = editId || "new";
    const editorRouteStateRef = useRef(createEditorRouteGenerationController(editorDraftSlot));
    useLayoutEffect(() => {
        editorRouteStateRef.current.commit(editorDraftSlot);
    }, [editorDraftSlot]);
    const isEditorRouteGenerationCurrent = (generation: number) => (
        editorRouteStateRef.current.isCurrent(generation)
    );
    const [draftStorageScope, setDraftStorageScope] = useState({ slot: "", key: "" });
    const [draftCleanupRetryGeneration, setDraftCleanupRetryGeneration] = useState(0);
    const storedEditorState = useEditorStoredState(editId, editorDraftSlot, draftCleanupRetryGeneration);
    const [appliedStoredEditorState, setAppliedStoredEditorState] = useState(storedEditorState);
    const [draftPromptScope, setDraftPromptScope] = useState("");
    const draftStorageKey = draftStorageScope.slot === editorDraftSlot
        ? draftStorageScope.key
        : "";
    // UI State
    const [isSaving, setIsSaving] = useState(false);
    const draftSaveInFlight = useRef(false);
    const [isDraftSaving, setIsDraftSaving] = useState(false);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [isDistributeModalOpen, setIsDistributeModalOpen] = useState(false);
    const distributeTriggerRef = useRef<HTMLButtonElement | null>(null);
    const [confirmState, setConfirmState] = useState<CreateConfirmState | null>(null);
    const [isAdvancedDesignOpen, setIsAdvancedDesignOpen] = useState(false);
    const [isSubQuestionOpen, setIsSubQuestionOpen] = useState(false);
    const [bulkSubQuestionId, setBulkSubQuestionId] = useState<string | null>(null);
    const [subQuestionBatchTarget, setSubQuestionBatchTarget] = useState<SubQuestionBatchTarget>('all');
    const [subQuestionBatchRange, setSubQuestionBatchRange] = useState({ start: 1, end: 20 });
    const [subQuestionSpecific, setSubQuestionSpecific] = useState('');
    const { plan: currentPlan } = useServerPlan();

    const [targetTotalScore, setTargetTotalScore] = useState<number | "">("");
    const [pdfPageRange, setPdfPageRange] = useState("");
    const [mappingWarning, setMappingWarning] = useState("");
    const authoringSettings = useMemo(() => normalizeExamAuthoringSettings({ targetTotalScore, pdfPageRange }), [targetTotalScore, pdfPageRange]);

    // OMR Data State
    const [title, setTitle] = useState("기말고사 OMR");
    const [questionsCount, setQuestionsCount] = useState(20);
    const [questionCountInput, setQuestionCountInput] = useState("20");
    // Inline explanation when an over-limit count was clamped to the maximum.
    const [questionCountNotice, setQuestionCountNotice] = useState("");
    const [columns, setColumns] = useState(2);
    const [questions, setQuestions] = useState<Question[]>(() => buildDefaultQuestions(20, DEFAULT_CHOICE_COUNT, 5));
    const [initialDefaultsReady, setInitialDefaultsReady] = useState(false);
    const [savedNewDraftState, setSavedNewDraftState] = useState<{
        slot: string; signature: string; problemFile: File | null; answerFile: File | null;
    } | null>(null);

    // Interaction State
    const [selectedQuestionId, setSelectedQuestionId] = useState<number | null>(null);
    const [customLabel, setCustomLabel] = useState("");
    const [labelBatch, setLabelBatch] = useState<LabelBatchState>({
        start: 1,
        end: 20,
        label: "",
        unit: "",
        concept: "",
        difficulty: "",
    });
    const [labelSettings, setLabelSettings] = useState<QuestionLabelSettings>(EMPTY_QUESTION_LABEL_SETTINGS);
    const [labelSettingsKey, setLabelSettingsKey] = useState("");
    const [labelSettingsScopeLabel, setLabelSettingsScopeLabel] = useState("이 브라우저 최근");

    // Validation
    const [fastAnswerState, setFastAnswerState] = useState({ slot: editorDraftSlot, value: "", appliedLength: 0 });
    const fastAnswer = fastAnswerState.slot === editorDraftSlot ? fastAnswerState.value : "";
    const fastAnswerResult = parseFastAnswerInput(fastAnswer, questions);
    const fastAnswerError = fastAnswerResult.ok ? "" : fastAnswerResult.message;
    const setFastAnswer = useCallback((value: string) => {
        setFastAnswerState({ slot: editorDraftSlot, value, appliedLength: 0 });
    }, [editorDraftSlot]);

    // Layout Sizing
    const [pdfWidth, setPdfWidth] = useState(PDF_PANE_DEFAULT_WIDTH);
    const [measuredWorkspaceWidth, setMeasuredWorkspaceWidth] = useState(0);
    const [sidebarWidth, setSidebarWidth] = useState(SETTINGS_SIDEBAR_DEFAULT_WIDTH);
    const [settingsZoom, setSettingsZoom] = useState(1);
    const [isPreviewCollapsed, setIsPreviewCollapsed] = useState(false);
    const [mobileWorkspacePanel, setMobileWorkspacePanel] = useState<CreateWorkspacePanel>(() => initialCreateWorkspacePanel(editId));
    const [activeResizer, setActiveResizer] = useState<'pdf' | 'sidebar' | null>(null);
    const createWorkspaceRef = useRef<HTMLDivElement>(null);
    const settingsSidebarRef = useRef<HTMLElement>(null);
    const previewPaneRef = useRef<HTMLElement>(null);

    useEffect(() => {
        const previewPane = previewPaneRef.current;
        if (!previewPane) return;

        const syncPreviewScale = () => {
            setMeasuredWorkspaceWidth(createWorkspaceRef.current?.clientWidth ?? 0);
            const paneWidth = previewPane.clientWidth;
            const scale = Math.max(
                PREVIEW_SCALE_MIN,
                Math.min(1, paneWidth / PREVIEW_SCALE_REFERENCE_WIDTH),
            );
            previewPane.style.setProperty("--create-preview-scale", scale.toFixed(5));
            previewPane.style.setProperty("--create-preview-content-width", `${(100 / scale).toFixed(5)}%`);
        };

        syncPreviewScale();
        if (typeof ResizeObserver === "undefined") {
            window.addEventListener("resize", syncPreviewScale);
            return () => window.removeEventListener("resize", syncPreviewScale);
        }
        const observer = new ResizeObserver(syncPreviewScale);
        observer.observe(previewPane);
        // The collapsed preview stays 64px wide even when its workspace changes.
        if (createWorkspaceRef.current) observer.observe(createWorkspaceRef.current);
        return () => observer.disconnect();
    }, []);

    const getWorkspaceLayoutWidth = useCallback(() => {
        if (createWorkspaceRef.current) {
            return createWorkspaceRef.current.getBoundingClientRect().width;
        }
        return typeof window === "undefined" ? 0 : window.innerWidth;
    }, []);

    const fitSidebarWidth = useCallback((targetWidth: number, reclaimPdfSpace = false, workspaceWidthOverride?: number) => {
        const previewWidth = isPreviewCollapsed ? PREVIEW_RAIL_WIDTH : PREVIEW_PANE_MIN_WIDTH;
        const workspaceWidth = workspaceWidthOverride ?? getWorkspaceLayoutWidth();
        const minPdfWidth = isPreviewCollapsed ? PDF_PANE_MIN_WIDTH : PDF_PANE_EXPANDED_MIN_WIDTH;
        const sharedPaneWidth = Math.max(
            minPdfWidth + SETTINGS_SIDEBAR_MIN_WIDTH,
            workspaceWidth - previewWidth - DESKTOP_RESIZER_TOTAL_WIDTH
        );
        const maxSidebarWidth = Math.max(
            SETTINGS_SIDEBAR_MIN_WIDTH,
            reclaimPdfSpace
                ? sharedPaneWidth - minPdfWidth
                : isPreviewCollapsed
                    ? sharedPaneWidth - PDF_PANE_MIN_WIDTH
                    : workspaceWidth - pdfWidth - previewWidth - DESKTOP_RESIZER_TOTAL_WIDTH
        );
        const nextSidebarWidth = clampLayoutWidth(targetWidth, SETTINGS_SIDEBAR_MIN_WIDTH, maxSidebarWidth);
        setSidebarWidth(nextSidebarWidth);
        if (reclaimPdfSpace || isPreviewCollapsed) {
            const nextPdfWidth = clampLayoutWidth(
                sharedPaneWidth - nextSidebarWidth,
                minPdfWidth,
                Math.max(minPdfWidth, sharedPaneWidth - SETTINGS_SIDEBAR_MIN_WIDTH)
            );
            setPdfWidth(nextPdfWidth);
        }
    }, [getWorkspaceLayoutWidth, isPreviewCollapsed, pdfWidth]);

    const applyPdfWidth = useCallback((targetWidth: number, workspaceWidthOverride?: number) => {
        const previewWidth = isPreviewCollapsed ? PREVIEW_RAIL_WIDTH : PREVIEW_PANE_MIN_WIDTH;
        const workspaceWidth = workspaceWidthOverride ?? getWorkspaceLayoutWidth();
        const sharedPaneWidth = Math.max(
            PDF_PANE_MIN_WIDTH + SETTINGS_SIDEBAR_MIN_WIDTH,
            workspaceWidth - previewWidth - DESKTOP_RESIZER_TOTAL_WIDTH
        );
        const minPdfWidth = isPreviewCollapsed ? PDF_PANE_MIN_WIDTH : PDF_PANE_EXPANDED_MIN_WIDTH;
        const maxPdfWidth = Math.max(
            minPdfWidth,
            isPreviewCollapsed
                ? sharedPaneWidth - SETTINGS_SIDEBAR_MIN_WIDTH
                : workspaceWidth - sidebarWidth - previewWidth - DESKTOP_RESIZER_TOTAL_WIDTH
        );
        const nextPdfWidth = clampLayoutWidth(targetWidth, minPdfWidth, maxPdfWidth);
        setPdfWidth(nextPdfWidth);
        if (isPreviewCollapsed) {
            setSidebarWidth(sharedPaneWidth - nextPdfWidth);
        }
    }, [getWorkspaceLayoutWidth, isPreviewCollapsed, sidebarWidth]);

    const resizePanelWithKeyboard = (
        event: React.KeyboardEvent<HTMLDivElement>,
        currentWidth: number,
        defaultWidth: number,
        applyWidth: (width: number) => void,
    ) => {
        const step = event.shiftKey ? 50 : 20;
        if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            applyWidth(currentWidth + (event.key === "ArrowRight" ? step : -step));
        } else if (event.key === "Home") {
            event.preventDefault();
            applyWidth(defaultWidth);
        }
    };

    // Shared pointer-drag lifecycle for the two panel resizers: caches the workspace
    // width once (avoids a layout read per pointermove) and coalesces updates to one
    // per animation frame so panel edges track the cursor smoothly instead of
    // fighting the panels' own width/flex-basis CSS transition.
    const beginPanelDrag = useCallback((
        e: React.PointerEvent<HTMLDivElement>,
        resizerId: 'pdf' | 'sidebar',
        startWidth: number,
        onDrag: (nextWidth: number, workspaceWidth: number) => void,
    ) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const target = e.currentTarget;
        const pointerId = e.pointerId;
        const startX = e.clientX;
        const workspaceWidth = getWorkspaceLayoutWidth();
        try {
            // Best-effort: keeps the drag tracking correctly even if the
            // pointer momentarily leaves the 6px hit area or the browser
            // window. Listeners below are on `document`, so the drag still
            // works fine if capture isn't available.
            target.setPointerCapture(pointerId);
        } catch {
            // no-op
        }
        setActiveResizer(resizerId);

        let rafId = 0;
        let latestClientX = startX;
        const applyPending = () => {
            rafId = 0;
            onDrag(startWidth + (latestClientX - startX), workspaceWidth);
        };
        const onPointerMove = (moveEvent: PointerEvent) => {
            latestClientX = moveEvent.clientX;
            if (!rafId) rafId = requestAnimationFrame(applyPending);
        };
        const stopDragging = () => {
            if (rafId) {
                // A pending frame means the last pointermove hasn't been applied
                // yet; flush it now so release doesn't drop the final position.
                cancelAnimationFrame(rafId);
                applyPending();
            }
            if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
            document.removeEventListener('pointermove', onPointerMove);
            document.removeEventListener('pointerup', stopDragging);
            document.removeEventListener('pointercancel', stopDragging);
            setActiveResizer(null);
        };
        document.addEventListener('pointermove', onPointerMove);
        document.addEventListener('pointerup', stopDragging);
        document.addEventListener('pointercancel', stopDragging);
    }, [getWorkspaceLayoutWidth]);

    const adjustSettingsZoom = useCallback((delta: number) => {
        setSettingsZoom(prev => {
            const next = Math.round((prev + delta) * 100) / 100;
            return Math.max(SETTINGS_ZOOM_MIN, Math.min(SETTINGS_ZOOM_MAX, next));
        });
    }, []);

    const scrollSettingsToTop = useCallback(() => {
        settingsSidebarRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    }, []);

    // 설계 체크 metrics jump to the editor section where the count can be fixed.
    const scrollSettingsToAnchor = useCallback((anchorId: string) => {
        const sidebar = settingsSidebarRef.current;
        const target = sidebar?.querySelector<HTMLElement>(`#${anchorId}`);
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, []);

    const toggleComfortSidebarWidth = useCallback(() => {
        const nextWidth = sidebarWidth >= SETTINGS_SIDEBAR_COMFORT_WIDTH - 24
            ? SETTINGS_SIDEBAR_DEFAULT_WIDTH
            : SETTINGS_SIDEBAR_COMFORT_WIDTH;
        fitSidebarWidth(nextWidth, true);
    }, [fitSidebarWidth, sidebarWidth]);

    // PDF State
    const [pdfFile, setPdfFile] = useState<File | null>(null);
    const [answerKeyPdf, setAnswerKeyPdf] = useState<File | null>(null); // Teacher reference answer key
    const problemPdfFileRef = useRef<File | null>(null);
    const answerKeyPdfFileRef = useRef<File | null>(null);
    const answerUploadGeneration = useRef(0);
    const answerDetection = useAnswerKeyDetection(answerKeyPdf);
    const problemPdfInputRef = useRef<HTMLInputElement>(null);
    const answerKeyPdfInputRef = useRef<HTMLInputElement>(null);
    const problemPdfReplacedRef = useRef(false);
    const answerKeyPdfReplacedRef = useRef(false);
    const assetHydrationGenerationRef = useRef(0);
    const draftAssetsRef = useRef<EditorDraftAssets>({});
    const pendingPdfReadyToastRef = useRef<{ kind: 'problem' | 'answer'; name: string } | null>(null);
    const [activeViewTab, setActiveViewTab] = useState<'problem' | 'answer'>('problem');
    const activePdfFile = activeViewTab === 'problem' ? pdfFile : answerKeyPdf;
    const [isDetectingLocation, setIsDetectingLocation] = useState(false);
    const autoDetectGenerationRef = useRef(0);
    const autoDetectRunRef = useRef<{
        cancelled: boolean;
        generation: number;
        questionIdentity: string;
        abortController: AbortController;
        timeoutId: ReturnType<typeof setTimeout> | null;
    } | null>(null);

    // Schedule fields
    const [durationMin, setDurationMin] = useState<number | "">(50);
    const [startAt, setStartAt] = useState<string>(""); // datetime-local string
    const [endAt, setEndAt] = useState<string>(""); // datetime-local string

    // Exam-level default choice count (4 or 5)
    const [defaultChoices, setDefaultChoices] = useState<4 | 5>(DEFAULT_CHOICE_COUNT);
    const [defaultScorePerQuestion, setDefaultScorePerQuestion] = useState(5);
    const [autosaveIntervalMs, setAutosaveIntervalMs] = useState(AUTOSAVE_INTERVAL_MS);

    // Edit mode: load existing exam snapshot + carry through on save.
    const [loadedExam, setLoadedExam] = useState<Exam | null>(null);
    const [loadedExamIsCanonical, setLoadedExamIsCanonical] = useState(false);
    const publishedRouteHandoffRef = useRef<{
        exam: Exam;
        canonical: boolean;
    } | null>(null);
    const [publishedShareHandoff, setPublishedShareHandoff] = useState<{
        examId: string;
        shareUrl: string;
        expiresAt?: string;
    } | null>(null);
    const [distributionInviteRawUrl, setDistributionInviteRawUrl] = useState<ExamEntryInviteRawUrlState | null>(null);
    const [isAssetHydrating, setIsAssetHydrating] = useState(false);
    const [assetHydrationFailures, setAssetHydrationFailures] = useState({ problem: false, answer: false });
    const assetHydrationFailed = assetHydrationFailures.problem || assetHydrationFailures.answer;

    const [distributionExamId, setDistributionExamId] = useState(editId);
    if (distributionExamId !== editId) {
        setDistributionExamId(editId);
        if (distributionInviteRawUrl?.examId !== editId) setDistributionInviteRawUrl(null);
    }

    const selectedQuestion = useMemo(
        () => questions.find(q => q.id === selectedQuestionId) || null,
        [questions, selectedQuestionId],
    );
    const currentLabelValues = useMemo(
        () => questions.flatMap(q => [q.label, q.tags?.concept]),
        [questions],
    );
    const knownLabelCandidates = useMemo(() => buildQuestionLabelCandidates({
        currentLabels: currentLabelValues,
        defaultLabels: DEFAULT_LABEL_PRESETS,
        settings: labelSettings,
        limit: 18,
    }), [currentLabelValues, labelSettings]);
    const knownLabels = useMemo(
        () => knownLabelCandidates.map(candidate => candidate.label),
        [knownLabelCandidates],
    );
    const recentUnitOptions = useMemo(
        () => questionLabelUsageValues(labelSettings.recentUnits, 8),
        [labelSettings.recentUnits],
    );
    const recentConceptOptions = useMemo(
        () => questionLabelUsageValues(labelSettings.recentConcepts, 8),
        [labelSettings.recentConcepts],
    );
    const advancedQuestionDesignEnabled = hasPlanEntitlement(currentPlan, 'advancedQuestionDesign');
    const selectedSubQuestions = selectedQuestion?.subQuestions || [];
    const subQuestionEstimatedMinutes = Math.max(0, Math.ceil(estimateSubQuestionSeconds(questions) / 60));
    const hasSelectedAdvancedDesign = Boolean(
        selectedQuestion?.tags?.unit ||
        selectedQuestion?.tags?.concept ||
        selectedQuestion?.tags?.difficulty ||
        selectedQuestion?.tags?.cognitiveLevel ||
        selectedQuestion?.tags?.expectedTimeSec ||
        selectedQuestion?.tags?.source ||
        selectedQuestion?.tags?.mistakeTypes?.length ||
        selectedQuestion?.explanation,
    );
    const hasProblemPdfForValidation = !!pdfFile || !!loadedExam?.pdfData || !!loadedExam?.pdfDataRef;
    const hasAnswerKeyPdfForValidation = !!answerKeyPdf || !!loadedExam?.answerKeyPdf || !!loadedExam?.answerKeyPdfRef;

    const designSummary = useMemo(() => {
        const answered = questions.filter(q => typeof q.answer === "number").length;
        const conceptTagged = questions.filter(q => q.tags?.concept || q.label).length;
        const highDifficulty = questions.filter(q => q.tags?.difficulty === "hard" || q.tags?.difficulty === "killer").length;
        const pdfLinked = questions.filter(q => q.pdfLocation || q.pdfRegion).length;
        const pdfRegionLinked = questions.filter(q => q.pdfRegion).length;
        const passageQuestionLinked = questions.filter(q => q.passagePdfRegions?.length).length;
        const passageGroupCount = new Set(
            questions
                .filter(q => q.passagePdfRegions?.length)
                .map(q => q.tags?.source)
                .filter(Boolean),
        ).size;
        const totalExpectedSec = questions.reduce((sum, q) => sum + (q.tags?.expectedTimeSec || 0), 0);
        const conceptCount = new Set(
            questions
                .map(q => q.tags?.concept || q.label)
                .filter(Boolean)
        ).size;

        return {
            answered,
            conceptTagged,
            highDifficulty,
            pdfLinked,
            pdfRegionLinked,
            passageQuestionLinked,
            passageGroupCount,
            totalExpectedMin: totalExpectedSec > 0 ? Math.round(totalExpectedSec / 60) : 0,
            conceptCount,
        };
    }, [questions]);

    const validationSummary = useMemo(() => validateExamDraft({
        title,
        questions,
        durationMin,
        startAt,
        endAt,
        hasProblemPdf: hasProblemPdfForValidation,
        targetTotalScore,
    }), [title, questions, durationMin, startAt, endAt, hasProblemPdfForValidation, targetTotalScore]);
    const hasValidationIssues = validationSummary.errors.length > 0 || validationSummary.warnings.length > 0;
    const serviceReadiness = useMemo(() => buildExamServiceReadiness({
        title,
        validation: validationSummary,
        hasProblemPdf: hasProblemPdfForValidation,
        hasAnswerKeyPdf: hasAnswerKeyPdfForValidation,
        accessConfig: loadedExam?.accessConfig,
    }), [title, validationSummary, hasProblemPdfForValidation, hasAnswerKeyPdfForValidation, loadedExam?.accessConfig]);
    const serviceReadinessTone = useMemo(() => readinessTone(serviceReadiness.level), [serviceReadiness.level]);
    const compactReadinessItems = serviceReadiness.items.map(item => item).filter(item =>
        item.key === "answers" || item.key === "problem_pdf" || item.key === "distribution"
    );
    const validationTooltip = [...validationSummary.errors, ...validationSummary.warnings]
        .slice(0, 3)
        .map(item => item.message)
        .join("\n");
    const answeredPercent = questionsCount > 0
        ? Math.min(100, Math.round((designSummary.answered / questionsCount) * 100))
        : 0;
    const selectedQuestionStatus = selectedQuestion
        ? `${selectedQuestion.number}번`
        : "미선택";
    const selectedAnswerStatus = selectedQuestion
        ? (typeof selectedQuestion.answer === "number" ? `${selectedQuestion.answer}번` : "미입력")
        : "미선택";
    const selectedPdfStatus = selectedQuestion?.pdfRegion
        ? "영역 저장"
        : selectedQuestion?.pdfLocation
            ? "위치 저장"
            : "미연결";
    const hasNumeric = questions.some(question => question.answerType === "numeric");
    const selectedQuestionChoiceCount = selectedQuestion
        ? questionChoiceCount(selectedQuestion, defaultChoices)
        : defaultChoices;
    const problemPdfMarkers = useMemo(() => {
        const questionMarkers = questions
            .filter(q => q.pdfLocation || q.pdfRegion)
            .map(q => {
                const region = q.pdfRegion;
                const anchor = q.pdfLocation || (region
                    ? {
                        page: region.page,
                        x: region.x + region.width / 2,
                        y: region.y + region.height / 2,
                    }
                    : undefined);
                if (!anchor) return null;
                return {
                    page: anchor.page,
                    x: anchor.x,
                    y: anchor.y,
                    label: q.number,
                    kind: 'question' as const,
                    color: selectedQuestionId === q.id ? '#6366f1' : '#ef4444',
                    region: region
                        ? { x: region.x, y: region.y, width: region.width, height: region.height }
                        : undefined,
                    onClick: () => setSelectedQuestionId(q.id),
                };
            })
            .filter((marker): marker is NonNullable<typeof marker> => !!marker);
        const seenPassageRegions = new Set<string>();
        const passageMarkers = questions.flatMap(question => {
            const source = question.tags?.source;
            if (!source || !question.passagePdfRegions?.length) return [];
            const rangeLabel = source.match(/\((\d+-\d+)번\)/)?.[1] || source;
            return question.passagePdfRegions.flatMap(region => {
                const key = `${source}:${region.page}:${region.x}:${region.y}:${region.width}:${region.height}`;
                if (seenPassageRegions.has(key)) return [];
                seenPassageRegions.add(key);
                return [{
                    page: region.page,
                    x: region.x + 0.025,
                    y: region.y + 0.014,
                    label: `지문 ${rangeLabel}`,
                    kind: 'passage' as const,
                    color: '#0f766e',
                    region: { x: region.x, y: region.y, width: region.width, height: region.height },
                    onClick: () => setSelectedQuestionId(question.id),
                }];
            });
        });
        return [...passageMarkers, ...questionMarkers];
    }, [questions, selectedQuestionId]);

    // Undo/Redo + autosave refs
    const historyRef = useRef<HistorySnapshot[]>([]);
    const redoRef = useRef<HistorySnapshot[]>([]);
    const suppressHistoryRef = useRef(false);
    const hasHydratedRef = useRef(false);
    const lastSnapshotRef = useRef<HistorySnapshot | null>(null);
    const [newExamInitialSignature, setNewExamInitialSignature] = useState<{ slot: string; signature: string } | null>(null);

    // Helpers to convert ISO <-> datetime-local ("YYYY-MM-DDTHH:mm")
    const isoToLocalInput = (iso?: string): string => {
        if (!iso) return "";
        const d = new Date(iso);
        if (isNaN(d.getTime())) return "";
        const pad = (n: number) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    const localInputToIso = (v: string): string | undefined => {
        if (!v) return undefined;
        const d = new Date(v);
        if (isNaN(d.getTime())) return undefined;
        return d.toISOString();
    };

    // Signatures of the round-trippable editor fields, used to tell whether the
    // edit-mode editor has diverged from the last saved exam. Keeping edit-mode
    // autosave/restore gated on real changes avoids re-persisting the loaded
    // snapshot as a spurious "newer" draft.
    const currentEditorSignature = useMemo(() => JSON.stringify({
        title,
        questions,
        durationMin: typeof durationMin === "number" ? durationMin : "",
        startAt,
        endAt,
        authoringSettings,
    }), [title, questions, durationMin, startAt, endAt, authoringSettings]);
    const loadedExamSignature = useMemo(() => {
        if (!loadedExam) return null;
        return JSON.stringify({
            title: loadedExam.title ?? "",
            questions: loadedExam.questions ?? [],
            durationMin: typeof loadedExam.durationMin === "number" ? loadedExam.durationMin : "",
            startAt: isoToLocalInput(loadedExam.startAt),
            endAt: isoToLocalInput(loadedExam.endAt),
            authoringSettings: normalizeExamAuthoringSettings(loadedExam.authoringSettings),
        });
    }, [loadedExam]);
    const isEditDirty = Boolean(editId && loadedExam && loadedExamSignature !== currentEditorSignature);
    const currentDraftSignature = useMemo(() => JSON.stringify({ title, questionsCount, columns, questions, defaultChoices, durationMin, startAt, endAt, authoringSettings }), [title, questionsCount, columns, questions, defaultChoices, durationMin, startAt, endAt, authoringSettings]);
    const isNewExamDirty = isNewExamDraftDirty({
        isEditing: Boolean(editId),
        isReady: initialDefaultsReady,
        slot: editorDraftSlot,
        baseline: newExamInitialSignature,
        currentSignature: currentDraftSignature,
        hasAttachments: Boolean(pdfFile || answerKeyPdf),
        matchesSavedDraft: savedNewDraftState?.slot === editorDraftSlot
            && savedNewDraftState.signature === currentDraftSignature
            && savedNewDraftState.problemFile === pdfFile
            && savedNewDraftState.answerFile === answerKeyPdf,
    });
    const hasUnsavedEditorChanges = isEditDirty || isNewExamDirty || Boolean(fastAnswerError);
    const durationValue = typeof durationMin === 'number' && durationMin > 0 ? durationMin : 50;
    const setDurationAndSyncEnd = (minutes: number) => {
        const safeMinutes = Math.max(1, Math.floor(minutes));
        setDurationMin(safeMinutes);
        if (startAt) setEndAt(addMinutesToLocalInput(startAt, safeMinutes));
    };
    const setStartAndSyncEnd = (value: string) => {
        setStartAt(value);
        if (value) {
            setEndAt(addMinutesToLocalInput(value, durationValue));
        }
    };
    const applySchedulePreset = (preset: typeof SCHEDULE_PRESETS[number]["key"]) => {
        const date = new Date();
        if (preset === "today-19") {
            date.setHours(19, 0, 0, 0);
        } else if (preset === "tomorrow-09") {
            date.setDate(date.getDate() + 1);
            date.setHours(9, 0, 0, 0);
        } else if (preset === "tomorrow-19") {
            date.setDate(date.getDate() + 1);
            date.setHours(19, 0, 0, 0);
        } else {
            date.setSeconds(0, 0);
        }
        setStartAndSyncEnd(toLocalDateTimeInput(date));
    };
    const clearSchedule = () => {
        setStartAt("");
        setEndAt("");
    };

    if (storedEditorState && storedEditorState !== appliedStoredEditorState) {
        setAppliedStoredEditorState(storedEditorState);
        setDraftStorageScope({ slot: storedEditorState.slot, key: storedEditorState.key });
        setLabelSettingsKey(storedEditorState.labelKey);
        setLabelSettingsScopeLabel(storedEditorState.labelScope);
        setLabelSettings(storedEditorState.labels);
    }

    const createDefaultQuestion = useCallback((index: number): Question => ({
        id: index + 1,
        number: index + 1,
        choices: defaultChoices,
        score: defaultScorePerQuestion,
    }), [defaultChoices, defaultScorePerQuestion]);

    // Load exam from localStorage when ?edit=<id> is present.
    useEffect(() => {
        if (typeof window === 'undefined') return;
        let cancelled = false;
        const routeGeneration = editorRouteStateRef.current.generation();
        const isCurrentRoute = () => editorRouteStateRef.current.isCurrent(routeGeneration);
        const matchingPublishedRouteHandoff = editId && publishedRouteHandoffRef.current?.exam.id === editId
            ? publishedRouteHandoffRef.current
            : null;
        if (matchingPublishedRouteHandoff) {
            // The first publish changes URL ownership, but it is still the same
            // in-memory exam and the share result must remain visible.
            publishedRouteHandoffRef.current = null;
            setLoadedExam(matchingPublishedRouteHandoff.exam);
            setLoadedExamIsCanonical(matchingPublishedRouteHandoff.canonical);
            setIsAssetHydrating(false);
            setInitialDefaultsReady(true);
            return;
        }
        const runGeneration = ++assetHydrationGenerationRef.current;
        autoDetectGenerationRef.current += 1;
        const activeAutoDetect = autoDetectRunRef.current;
        if (activeAutoDetect) {
            activeAutoDetect.cancelled = true;
            activeAutoDetect.abortController.abort();
            if (activeAutoDetect.timeoutId) clearTimeout(activeAutoDetect.timeoutId);
            autoDetectRunRef.current = null;
        }
        setIsDetectingLocation(false);
        const routeDefaults = readStoredExamDefaults();
        setAutosaveIntervalMs(routeDefaults.autosaveSec > 0 ? routeDefaults.autosaveSec * 1000 : 0);
        setNewExamInitialSignature({
            slot: editorDraftSlot,
            signature: JSON.stringify({
                title: "기말고사 OMR",
                questionsCount: routeDefaults.questions,
                columns: 2,
                questions: buildDefaultQuestions(routeDefaults.questions, routeDefaults.choices, routeDefaults.scorePerQ),
                defaultChoices: routeDefaults.choices,
                durationMin: routeDefaults.duration,
                startAt: "",
                endAt: "",
            }),
        });
        setLoadedExam(null);
        setSavedNewDraftState(null);
        setLoadedExamIsCanonical(false);
        problemPdfFileRef.current = null;
        answerKeyPdfFileRef.current = null;
        problemPdfReplacedRef.current = false;
        answerKeyPdfReplacedRef.current = false;
        draftAssetsRef.current = {};
        setPdfFile(null);
        setAnswerKeyPdf(null);
        setAssetHydrationFailures({ problem: false, answer: false });
        setIsAssetHydrating(Boolean(editId));
        setDraftPromptScope("");
        setConfirmState(null);
        setIsImportModalOpen(false);
        setIsDistributeModalOpen(false);
        distributeTriggerRef.current = null;
        setIsSaving(false);
        setIsAdvancedDesignOpen(false);
        setIsSubQuestionOpen(false);
        setBulkSubQuestionId(null);
        setSubQuestionBatchTarget('all');
        setSubQuestionBatchRange({ start: 1, end: routeDefaults.questions });
        setSubQuestionSpecific('');
        setSelectedQuestionId(null);
        setCustomLabel("");
        setLabelBatch({
            start: 1,
            end: routeDefaults.questions,
            label: "",
            unit: "",
            concept: "",
            difficulty: "",
        });
        setFastAnswer("");
        setActiveViewTab('problem');
        setMobileWorkspacePanel(initialCreateWorkspacePanel(editId));
        setActiveResizer(null);
        pendingPdfReadyToastRef.current = null;
        historyRef.current = [];
        redoRef.current = [];
        lastSnapshotRef.current = null;
        setTargetTotalScore("");
        setPdfPageRange("");
        setMappingWarning("");
        setTitle("기말고사 OMR");
        setQuestionsCount(routeDefaults.questions);
        setQuestionCountInput(String(routeDefaults.questions));
        setColumns(2);
        setQuestions(buildDefaultQuestions(routeDefaults.questions, routeDefaults.choices, routeDefaults.scorePerQ));
        setDefaultChoices(routeDefaults.choices);
        setDefaultScorePerQuestion(routeDefaults.scorePerQ);
        setDurationMin(routeDefaults.duration);
        setStartAt("");
        setEndAt("");
        setInitialDefaultsReady(!editId);
        if (!editId) return;
        const loadExistingExam = async () => {
            try {
                const serverExam = await loadTeacherCanonicalExam(editId);
                const sessionStore = safeBrowserStorage(() => window.sessionStorage);
                const workspace = readActiveWorkspaceContext(sessionStore);
                const resolved = await resolveExamEditorLoad(
                    serverExam,
                    editId,
                    workspace.organizationId,
                    async examId => readLocalExam(examId),
                );
                if (cancelled || !isCurrentRoute()) return;
                if (!resolved) {
                    toast.error(
                        serverExam.status === "service_unavailable" ? '시험 서버 연결 실패' : '시험을 찾을 수 없습니다',
                        serverExam.status === "service_unavailable" ? '네트워크를 확인한 뒤 다시 시도해주세요.' : editId,
                    );
                    return;
                }
                const parsed = resolved.exam;
                setLoadedExam(parsed);
                setLoadedExamIsCanonical(resolved.canonical);
                draftAssetsRef.current = {
                    pdfData: parsed.pdfData,
                    pdfDataRef: parsed.pdfDataRef,
                    answerKeyPdf: parsed.answerKeyPdf,
                    answerKeyPdfRef: parsed.answerKeyPdfRef,
                };
                if (parsed.title) setTitle(parsed.title);
                if (Array.isArray(parsed.questions) && parsed.questions.length > 0) {
                    setQuestionsCount(parsed.questions.length);
                    setQuestions(parsed.questions);
                }
                const setup = normalizeExamAuthoringSettings(parsed.authoringSettings);
                setTargetTotalScore(setup?.targetTotalScore ?? "");
                setPdfPageRange(setup?.pdfPageRange ?? "");
                if (typeof parsed.durationMin === 'number') setDurationMin(parsed.durationMin);
                if (parsed.startAt) setStartAt(isoToLocalInput(parsed.startAt));
                if (parsed.endAt) setEndAt(isoToLocalInput(parsed.endAt));
                setInitialDefaultsReady(true);
                const materializePdf = async (
                    fallbackName: string,
                    inlineData: string | undefined,
                    ref: Exam["pdfDataRef"],
                ) => {
                    const remoteAsset = ref?.store === "remote"
                        ? await getTeacherRemoteAssetUrl(ref)
                        : null;
                    if (ref?.store === "remote" && remoteAsset?.status !== "signed") {
                        throw new Error("Remote PDF hydration failed");
                    }
                    return storedDataUrlToFile(
                        fallbackName,
                        remoteAsset?.status === "signed" ? remoteAsset.signedUrl : inlineData,
                        ref?.store === "remote" ? undefined : ref,
                    );
                };
                const hydration = await resolvePdfHydrationPairSequentially({
                    problem: () => materializePdf("problem.pdf", parsed.pdfData, parsed.pdfDataRef),
                    answer: () => materializePdf("answer_key.pdf", parsed.answerKeyPdf, parsed.answerKeyPdfRef),
                });
                if (cancelled || !isCurrentRoute()) return;
                const applyProblem = shouldApplyPdfHydrationOutcome({
                    runGeneration,
                    currentGeneration: assetHydrationGenerationRef.current,
                    replaced: problemPdfReplacedRef.current,
                });
                const applyAnswer = shouldApplyPdfHydrationOutcome({
                    runGeneration,
                    currentGeneration: assetHydrationGenerationRef.current,
                    replaced: answerKeyPdfReplacedRef.current,
                });
                const hydrationFailures = {
                    problem: applyProblem && hydration.problem.status === "failed",
                    answer: applyAnswer && hydration.answer.status === "failed",
                };
                setAssetHydrationFailures(previous => mergePdfHydrationFailures(previous, {
                    runGeneration,
                    currentGeneration: assetHydrationGenerationRef.current,
                    problem: {
                        replaced: problemPdfReplacedRef.current,
                        failed: hydration.problem.status === "failed",
                    },
                    answer: {
                        replaced: answerKeyPdfReplacedRef.current,
                        failed: hydration.answer.status === "failed",
                    },
                }));
                if (applyProblem && hydration.problem.status === "loaded" && hydration.problem.value) {
                    problemPdfFileRef.current = hydration.problem.value;
                    setPdfFile(hydration.problem.value);
                }
                if (applyAnswer && hydration.answer.status === "loaded" && hydration.answer.value) {
                    answerKeyPdfFileRef.current = hydration.answer.value;
                    setAnswerKeyPdf(hydration.answer.value);
                }
                if (hydrationFailures.problem || hydrationFailures.answer) {
                    toast.error('PDF 확인 필요', '불러오지 못한 PDF 파일을 다시 선택한 뒤 배포해주세요.');
                }
                toast.info('편집 모드', `"${parsed.title}"을(를) 불러왔습니다.`);
            } catch {
                if (!cancelled && isCurrentRoute()) {
                    toast.error('시험을 찾을 수 없습니다', editId);
                }
            } finally {
                if (!cancelled && isCurrentRoute() && assetHydrationGenerationRef.current === runGeneration) {
                    setIsAssetHydrating(false);
                }
            }
        };
        void loadExistingExam();
        return () => { cancelled = true; };
    }, [editId, editorDraftSlot, setFastAnswer]);

    const [previousQuestionsCount, setPreviousQuestionsCount] = useState(questionsCount);
    if (previousQuestionsCount !== questionsCount) {
        setPreviousQuestionsCount(questionsCount);
        setQuestionCountInput(String(questionsCount));
        setLabelBatch(previous => ({
            ...previous,
            start: Math.min(Math.max(previous.start, 1), Math.max(questionsCount, 1)),
            end: Math.min(Math.max(previous.end, 1), Math.max(questionsCount, 1)),
        }));
    }
    if (initialDefaultsReady && questions.length !== questionsCount) {
        // Preserve existing answers and append defaults before commit, so count
        // and questions never expose an inconsistent intermediate editor.
        setQuestions(previous => Array.from({ length: questionsCount }, (_, index) => (
            previous[index] ?? createDefaultQuestion(index)
        )));
    }

    const deleteCurrentDraftPdfAssets = useCallback(async (
        fallbackAssets: EditorDraftAssets,
        shouldClearInMemory: () => boolean,
    ) => {
        if (!draftStorageKey) return { expected: 0, deleted: 0, failed: 0 };
        const localStore = safeBrowserStorage(() => window.localStorage);
        let storedAssets: EditorDraftAssets = {};
        try {
            const raw = localStore.getItem(draftStorageKey);
            if (raw) storedAssets = JSON.parse(raw) as EditorDraftAssets;
        } catch {
            // The in-memory refs below still allow scoped cleanup.
        }
        const cleanup = await deleteScopedDraftPdfAssets({
            draft: {
                pdfDataRef: storedAssets.pdfDataRef || fallbackAssets.pdfDataRef,
                answerKeyPdfRef: storedAssets.answerKeyPdfRef || fallbackAssets.answerKeyPdfRef,
            },
            scopedDraftKey: draftStorageKey,
            deleteStoredData,
        });
        if (cleanup.failed === 0 && shouldClearInMemory()) draftAssetsRef.current = {};
        return cleanup;
    }, [draftStorageKey]);

    useEffect(() => {
        if (!draftStorageKey) return;
        const localStore = safeBrowserStorage(() => window.localStorage);
        let cancelled = false;
        const routeGeneration = editorRouteStateRef.current.generation();
        void retryPendingScopedDraftPdfCleanup({
            storage: localStore,
            scopedDraftKey: draftStorageKey,
            deleteStoredData,
        }).then(result => {
            if (cancelled || !isEditorRouteGenerationCurrent(routeGeneration)) return;
            if (result.status === "failed") {
                toast.error("초안 정리 재시도 필요", "PDF 임시 파일을 삭제하지 못했습니다. 페이지를 다시 열어 재시도해주세요.");
                return;
            }
            if (result.status === "cleaned") {
                setDraftCleanupRetryGeneration(previous => previous + 1);
            }
        });
        return () => { cancelled = true; };
    }, [draftStorageKey]);

    // A stored draft becomes eligible once its owner and (for edits) saved
    // exam are known. Adjust before commit so autosave cannot race the dialog.
    const restoreScope = initialDefaultsReady && storedEditorState?.slot === editorDraftSlot
        && storedEditorState?.key && (!editId || loadedExam)
        ? `${storedEditorState.key}:${draftCleanupRetryGeneration}` : "";
    if (restoreScope && restoreScope !== draftPromptScope && !storedEditorState?.cleanupPending) {
        setDraftPromptScope(restoreScope);
        let draft: EditorDraft | null = null;
        try { draft = storedEditorState?.draft ? JSON.parse(storedEditorState.draft) as EditorDraft : null; } catch { /* corrupt draft */ }
        if (draft && Array.isArray(draft.questions)) {
            const draftSignature = JSON.stringify({
                title: draft.title ?? "", questions: draft.questions ?? [],
                durationMin: typeof draft.durationMin === "number" ? draft.durationMin : "",
                startAt: draft.startAt ?? "", endAt: draft.endAt ?? "",
                authoringSettings: normalizeExamAuthoringSettings(draft.authoringSettings),
            });
            if (!editId || (loadedExam && isEditDraftNewerThanExam(draft.savedAt, loadedExam.updatedAt)
                && draftSignature !== loadedExamSignature)) {
                setConfirmState({ kind: "restoreDraft", draft });
            }
        }
    }

    useEffect(() => {
        if (confirmState?.kind !== "restoreDraft") return;
        toast.info(editId ? "이전 편집 복원 가능" : "이전 작업 복원 가능",
            editId ? "저장 이후 편집하던 임시 초안이 있습니다." : "저장된 임시 초안이 있습니다.");
    }, [confirmState, editId]);

    // Mark hydration so autosave doesn't fire with defaults before restore runs
    useEffect(() => {
        hasHydratedRef.current = true;
    }, []);

    // ─── Idle autosave plus synchronous departure metadata recovery ──
    const persistRecoverableDraft = useCallback(() => {
        if (!draftStorageKey) return false;
        try {
            // Cleanup owns these references until its retry finishes. Never
            // replace the body used to recover a failed deletion.
            if (localStorage.getItem(`${draftStorageKey}:cleanupPending`)) return false;
            const raw = localStorage.getItem(draftStorageKey);
            let persistedAssets: EditorDraftAssets = {};
            try { persistedAssets = raw ? JSON.parse(raw) ?? {} : {}; } catch { /* no usable prior assets */ }
            const draft: EditorDraft = {
                ...recoverableDraftPdfAssets(draftAssetsRef.current, persistedAssets),
                title, questionsCount, columns, questions,
                defaultChoices, durationMin, startAt, endAt, authoringSettings,
                savedAt: new Date().toISOString(),
            };
            return safeSetLocal(draftStorageKey, JSON.stringify(draft));
        } catch {
            toast.error("초안 저장 실패", "변경한 내용은 그대로 유지됩니다. 저장 공간을 확인한 뒤 초안을 다시 저장해주세요.");
            return false;
        }
    }, [draftStorageKey, title, questionsCount, columns, questions, defaultChoices, durationMin, startAt, endAt, authoringSettings]);
    const cancelDraftAutosave = useEditorDraftAutosave({
        scopeKey: draftStorageKey,
        enabled: Boolean(draftStorageKey
            && confirmState?.kind !== "restoreDraft" && initialDefaultsReady
            && autosaveIntervalMs > 0
            && (editId ? loadedExam && isEditDirty : !loadedExam)),
        intervalMs: autosaveIntervalMs,
        revision: currentDraftSignature,
        flushOnExit: isEditDirty || isNewExamDirty,
        persist: persistRecoverableDraft,
    });

    // ─── Protect both new and existing exams during the autosave gap ──
    // The default idle interval is 30s and typing resets it. New exams need the
    // same departure warning as edit mode; PDFs still require explicit draft save.
    useUnsavedChangesWarning(hasUnsavedEditorChanges);

    // ─── History snapshotting (push PREVIOUS state onto undo stack) ──
    const snapshotCurrent = useCallback((): HistorySnapshot => ({
        title, questionsCount, columns, questions,
        defaultChoices, durationMin, startAt, endAt, authoringSettings,
    }), [title, questionsCount, columns, questions, defaultChoices, durationMin, startAt, endAt, authoringSettings]);

    useEffect(() => {
        if (!hasHydratedRef.current) return;
        if (suppressHistoryRef.current) {
            suppressHistoryRef.current = false;
            lastSnapshotRef.current = snapshotCurrent();
            return;
        }
        // Don't record history until the editor is actually ready: mount-time
        // default/question hydration would otherwise push an empty-question
        // snapshot, so a Ctrl+Z with no user edits wipes the sheet. Keep the
        // baseline current during hydration but push nothing.
        if (!initialDefaultsReady || questions.length === 0) {
            lastSnapshotRef.current = snapshotCurrent();
            return;
        }
        if (lastSnapshotRef.current) {
            historyRef.current.push(lastSnapshotRef.current);
            if (historyRef.current.length > HISTORY_LIMIT) historyRef.current.shift();
            redoRef.current = []; // new edit clears redo stack
        }
        lastSnapshotRef.current = snapshotCurrent();
    }, [title, questionsCount, columns, questions, defaultChoices, durationMin, startAt, endAt, snapshotCurrent, initialDefaultsReady]);

    const applySnapshot = useCallback((snap: HistorySnapshot) => {
        suppressHistoryRef.current = true;
        setTitle(snap.title);
        setQuestionsCount(snap.questionsCount);
        setColumns(snap.columns);
        setQuestions(snap.questions);
        setDefaultChoices(snap.defaultChoices);
        setDurationMin(snap.durationMin);
        setTargetTotalScore(snap.authoringSettings?.targetTotalScore ?? "");
        setPdfPageRange(snap.authoringSettings?.pdfPageRange ?? "");
        setMappingWarning("");
        setStartAt(snap.startAt);
        setEndAt(snap.endAt);
    }, []);

    const undo = useCallback(() => {
        const prev = historyRef.current.pop();
        if (!prev) { toast.info("되돌릴 내용이 없습니다"); return; }
        redoRef.current.push(snapshotCurrent());
        if (redoRef.current.length > HISTORY_LIMIT) redoRef.current.shift();
        applySnapshot(prev);
    }, [applySnapshot, snapshotCurrent]);

    const redo = useCallback(() => {
        const next = redoRef.current.pop();
        if (!next) { toast.info("다시 실행할 내용이 없습니다"); return; }
        historyRef.current.push(snapshotCurrent());
        if (historyRef.current.length > HISTORY_LIMIT) historyRef.current.shift();
        applySnapshot(next);
    }, [applySnapshot, snapshotCurrent]);

    // Ctrl+Z / Cmd+Z to undo, Ctrl+Shift+Z / Cmd+Shift+Z (or Ctrl+Y) to redo
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const isMod = e.ctrlKey || e.metaKey;
            if (!isMod) return;
            const tgt = e.target as HTMLElement | null;
            const tag = tgt?.tagName;
            const inText = tag === 'INPUT' || tag === 'TEXTAREA' || tgt?.isContentEditable;
            const key = e.key.toLowerCase();
            if (key === 'z' && !e.shiftKey) {
                if (inText) return;
                e.preventDefault();
                undo();
            } else if ((key === 'z' && e.shiftKey) || key === 'y') {
                if (inText) return;
                e.preventDefault();
                redo();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [undo, redo]);

    const handleProblemPdfFile = async (file: File | null | undefined) => {
        if (!file) return false;
        const routeGeneration = editorRouteStateRef.current.generation();
        if (!(await isPdfFileByMagic(file))) {
            if (isEditorRouteGenerationCurrent(routeGeneration)) {
                toast.error("PDF 업로드 실패", "문제지는 PDF 파일만 등록할 수 있습니다.");
            }
            return false;
        }
        if (!isEditorRouteGenerationCurrent(routeGeneration)) return false;
        handleStopAutoDetectLocations(false);
        setPdfPageRange("");
        setMappingWarning(questions.some(question => question.contentAnalysis)
            ? "PDF가 바뀌어 저장된 분석을 초안으로 전환했습니다. 새 문제지와 대조해 다시 검토한 뒤 배포하세요." : "");
        setQuestions(previous => previous.map(question => invalidateQuestionAnalysisForPdfChange({
            ...question, pdfLocation: undefined, pdfRegion: undefined, passagePdfRegions: undefined,
        })));
        problemPdfFileRef.current = file;
        draftAssetsRef.current = {
            ...draftAssetsRef.current,
            pdfData: undefined,
            pdfDataRef: undefined,
        };
        pendingPdfReadyToastRef.current = { kind: 'problem', name: file.name };
        setPdfFile(file);
        problemPdfReplacedRef.current = true;
        setAssetHydrationFailures(previous => ({ ...previous, problem: false }));
        setActiveViewTab('problem');
        toast.info("문제지 PDF 파일 수신됨", "미리보기를 준비하고 있습니다.");
        return true;
    };

    const handleAnswerKeyPdfFile = async (file: File | null | undefined) => {
        if (!file) return false;
        const generation = ++answerUploadGeneration.current;
        const routeGeneration = editorRouteStateRef.current.generation();
        const valid = await isPdfFileByMagic(file);
        if (generation !== answerUploadGeneration.current || !isEditorRouteGenerationCurrent(routeGeneration)) return false;
        if (!valid) {
            toast.error("PDF 업로드 실패", "답지는 PDF 파일만 등록할 수 있습니다.");
            return false;
        }
        answerKeyPdfFileRef.current = file;
        draftAssetsRef.current = {
            ...draftAssetsRef.current,
            answerKeyPdf: undefined,
            answerKeyPdfRef: undefined,
        };
        pendingPdfReadyToastRef.current = { kind: 'answer', name: file.name };
        setAnswerKeyPdf(file);
        answerKeyPdfReplacedRef.current = true;
        setAssetHydrationFailures(previous => ({ ...previous, answer: false }));
        setActiveViewTab('answer');
        toast.info("답지 PDF 파일 수신됨", "정답과 배점을 자동으로 확인하고 있습니다.");
        return true;
    };

    const handleActivePdfLoadSuccess = useCallback((numPages: number) => {
        const pending = pendingPdfReadyToastRef.current;
        if (!pending || !activePdfFile) return;
        if (pending.kind !== activeViewTab || pending.name !== activePdfFile.name) return;
        pendingPdfReadyToastRef.current = null;
        toast.success("PDF 미리보기 준비 완료", `${pending.name} · ${numPages}페이지`);
    }, [activePdfFile, activeViewTab]);

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        void handleProblemPdfFile(e.currentTarget.files?.[0]);
        e.currentTarget.value = "";
    };

    const handleFileDrop = (file: File) => {
        void handleProblemPdfFile(file);
    };

    const handlePdfPageClick = (page: number, x: number, y: number) => {
        if (selectedQuestionId === null) {
            toast.info("문항 먼저 선택", "연결할 문항을 OMR에서 선택해주세요.");
            return;
        }

        setQuestions(prev => invalidateChangedPdfAnalyses(prev, attachInferredQuestionPdfRegions(
            prev.map(q =>
                q.id === selectedQuestionId
                    ? { ...q, pdfLocation: { page, x, y } }
                    : q
            ),
            { overwriteExisting: true },
        )));
        if (selectedQuestion?.contentAnalysis) setMappingWarning(`${selectedQuestion.number}번 문제의 연결 위치가 바뀌면 분석을 다시 검토해야 합니다.`);
    };

    const handleReinferQuestionRegions = () => {
        const linkedCount = questions.filter(q => q.pdfLocation).length;
        if (linkedCount === 0) {
            toast.info("문항 위치 필요", "PDF에서 문항 번호를 먼저 찍거나 자동 매칭을 실행하세요.");
            return;
        }

        setQuestions(prev => invalidateChangedPdfAnalyses(prev, attachInferredQuestionPdfRegions(prev, { overwriteExisting: true })));
        toast.success("문항 영역 재계산", `${linkedCount}개 문항 위치를 기준으로 필기 수집 영역을 다시 잡았습니다.`);
    };

    const handleAutoMatchMissingRegions = () => {
        const next = attachInferredQuestionPdfRegions(questions, { overwriteExisting: false });
        const filled = next.filter(q => q.pdfRegion).length - questions.filter(q => q.pdfRegion).length;
        if (filled <= 0) {
            toast.info("자동 매칭 대상 없음", "PDF 위치가 찍힌 미연결 문항이 없습니다. PDF에서 문항 위치를 먼저 지정하세요.");
            return;
        }
        setQuestions(invalidateChangedPdfAnalyses(questions, next));
        toast.success("문항 영역 자동 매칭", `${filled}개 문항의 필기 수집 영역을 새로 잡았습니다.`);
    };

    const handleClearSelectedPdfLink = () => {
        if (selectedQuestionId === null) {
            toast.info("문항 먼저 선택", "PDF 연결을 해제할 문항을 선택하세요.");
            return;
        }

        const target = questions.find(q => q.id === selectedQuestionId);
        if (!target?.pdfLocation && !target?.pdfRegion) {
            toast.info("해제할 PDF 연결 없음", "선택한 문항에 저장된 PDF 위치나 영역이 없습니다.");
            return;
        }

        setQuestions(prev => prev.map(q =>
            q.id === selectedQuestionId
                ? invalidateQuestionAnalysisForPdfChange({ ...q, pdfLocation: undefined, pdfRegion: undefined, passagePdfRegions: undefined })
                : q
        ));
        toast.info("PDF 연결 해제", `${target.number}번 문항의 PDF 위치와 영역을 지웠습니다.`);
    };

    const handleClearAllPdfRegions = () => {
        const regionCount = questions.filter(q => q.pdfRegion).length;
        if (regionCount === 0) {
            toast.info("초기화할 영역 없음", "저장된 문항 영역이 없습니다.");
            return;
        }

        setQuestions(prev => prev.map(q => q.pdfRegion ? invalidateQuestionAnalysisForPdfChange({ ...q, pdfRegion: undefined }) : q));
        toast.info("문항 영역 초기화", `${regionCount}개 영역을 지웠습니다. 문항 위치는 유지됩니다.`);
    };

    const updateSelectedQuestion = (updater: (question: Question) => Question) => {
        if (selectedQuestionId === null) return;
        setQuestions(prev => prev.map(q => q.id === selectedQuestionId ? updater(q) : q));
    };

    const setQuestionTag = <K extends keyof NonNullable<Question["tags"]>>(
        key: K,
        value: NonNullable<Question["tags"]>[K] | undefined,
    ) => {
        updateSelectedQuestion(q => {
            const nextTags = { ...(q.tags || {}) };
            if (
                value === undefined ||
                value === "" ||
                (Array.isArray(value) && value.length === 0)
            ) {
                delete nextTags[key];
            } else {
                nextTags[key] = value;
            }
            return {
                ...q,
                tags: Object.keys(nextTags).length > 0 ? nextTags : undefined,
            };
        });
    };

    const persistLabelSettings = useCallback((updater: (settings: QuestionLabelSettings) => QuestionLabelSettings) => {
        setLabelSettings(prev => {
            const next = updater(prev);
            if (typeof window !== "undefined" && labelSettingsKey) {
                writeQuestionLabelSettings(window.localStorage, labelSettingsKey, next);
            }
            return next;
        });
    }, [labelSettingsKey]);

    const rememberLabelUsage = useCallback((usage: QuestionLabelSettingUsageInput) => {
        if (uniqueUsageCount(usage) === 0) return;
        persistLabelSettings(settings => recordQuestionLabelSettingUsage(settings, usage));
    }, [persistLabelSettings]);

    const rememberCurrentLabelSetup = () => {
        const usage = labelSettingsUsageFromQuestions(questions);
        const count = uniqueUsageCount(usage);
        if (count === 0) {
            toast.info("기억할 라벨 없음", "먼저 문항에 라벨, 단원, 개념 중 하나를 입력하세요.");
            return;
        }
        rememberLabelUsage(usage);
        toast.success("라벨 세팅 기억됨", `${count}개 라벨 요소를 다음 시험 후보에 반영했습니다.`);
    };

    const hideLabelPreset = (label: string) => {
        persistLabelSettings(settings => hideQuestionLabelCandidate(settings, label));
        toast.info("라벨 후보 숨김", `"${label}" 후보를 숨겼습니다. 이미 붙은 문항 라벨은 유지됩니다.`);
    };

    const restoreHiddenLabelPresets = () => {
        if (labelSettings.hiddenLabels.length === 0) return;
        persistLabelSettings(settings => restoreHiddenQuestionLabelCandidates(settings));
        toast.success("숨김 후보 복구", "숨겨둔 기본/최근 라벨 후보를 다시 표시합니다.");
    };

    const setExplanation = (explanation: string) => {
        updateSelectedQuestion(q => ({
            ...q,
            explanation: explanation.trim() ? explanation : undefined,
        }));
    };

    const addSelectedSubQuestion = (templateId: QuestionSubQuestionTemplateId) => {
        if (!advancedQuestionDesignEnabled) {
            toast.info('Pro 기능', '하위 질문 설계는 Pro 또는 Academy 플랜에서 사용할 수 있습니다.');
            return;
        }
        if (!selectedQuestion || selectedSubQuestions.length >= MAX_SUB_QUESTIONS_PER_QUESTION) {
            toast.info('하위 질문 제한', '문항당 최대 2개까지 추가할 수 있습니다.');
            return;
        }
        updateSelectedQuestion(question => ({
            ...question,
            subQuestions: [...(question.subQuestions || []), createSubQuestion(question.id, templateId)],
        }));
        setIsSubQuestionOpen(true);
    };

    const updateSelectedSubQuestion = (id: string, patch: Partial<QuestionSubQuestion>) => {
        updateSelectedQuestion(question => ({
            ...question,
            subQuestions: question.subQuestions?.map(subQuestion => subQuestion.id === id
                ? { ...subQuestion, ...patch, maxLength: normalizeSubQuestionMaxLength(patch.maxLength ?? subQuestion.maxLength) }
                : subQuestion),
        }));
    };

    const removeSelectedSubQuestion = (id: string) => {
        updateSelectedQuestion(question => {
            const next = (question.subQuestions || []).filter(subQuestion => subQuestion.id !== id);
            return { ...question, subQuestions: next.length > 0 ? next : undefined };
        });
        setBulkSubQuestionId(current => current === id ? null : current);
    };

    const applySubQuestionBatch = () => {
        const source = selectedSubQuestions.find(subQuestion => subQuestion.id === bulkSubQuestionId);
        if (!source) return;
        let targetIds: number[] = [];
        if (subQuestionBatchTarget === 'all') targetIds = questions.map(question => question.id);
        if (subQuestionBatchTarget === 'range') {
            const start = Math.min(subQuestionBatchRange.start, subQuestionBatchRange.end);
            const end = Math.max(subQuestionBatchRange.start, subQuestionBatchRange.end);
            targetIds = questions.filter(question => question.number >= start && question.number <= end).map(question => question.id);
        }
        if (subQuestionBatchTarget === 'specific') {
            const numbers = new Set(subQuestionSpecific.split(',').map(value => Number(value.trim())).filter(Number.isFinite));
            targetIds = questions.filter(question => numbers.has(question.number)).map(question => question.id);
        }
        if (targetIds.length === 0) {
            toast.info('적용 대상 없음', '범위 또는 문항 번호를 확인해 주세요.');
            return;
        }
        const result = addSubQuestionToTargets(questions, new Set(targetIds), source);
        setConfirmState({ kind: "setup", title: "하위 질문 일괄 적용 확인",
            body: `${targetIds.length}문항 중 ${result.applied}문항에 질문을 추가합니다. 중복 ${result.duplicateSkipped}개·상한 ${result.limitSkipped}개는 건너뜁니다. 적용 후 하위 질문 예상 응답 시간은 총 ${Math.max(1, Math.ceil(estimateSubQuestionSeconds(result.questions) / 60))}분입니다.`,
            apply: () => {
        setQuestions(result.questions);
        setBulkSubQuestionId(null);
        const affectedRatio = result.questions.filter(question => (question.subQuestions?.length || 0) > 0).length / Math.max(1, result.questions.length);
        const timeWarning = affectedRatio > 0.3
            ? ` · 전체의 ${Math.round(affectedRatio * 100)}%, 예상 ${Math.max(1, Math.ceil(estimateSubQuestionSeconds(result.questions) / 60))}분 추가`
            : '';
        toast.success('하위 질문 일괄 적용', `적용 ${result.applied} · 중복 ${result.duplicateSkipped} · 상한 ${result.limitSkipped}${timeWarning}`);
            },
        });
    };

    const toggleLabel = (label: string) => {
        if (selectedQuestionId === null) return;
        const shouldRemember = selectedQuestion?.label !== label;
        setQuestions(prev => prev.map(q => {
            if (q.id !== selectedQuestionId) return q;
            return { ...q, label: label === q.label ? undefined : label };
        }));
        if (shouldRemember) rememberLabelUsage({ labels: [label] });
    };

    const setLabelBatchRange = (start: number, end: number) => {
        const safeStart = Math.min(Math.max(Math.floor(start) || 1, 1), Math.max(questionsCount, 1));
        const safeEnd = Math.min(Math.max(Math.floor(end) || safeStart, 1), Math.max(questionsCount, 1));
        setLabelBatch(prev => ({
            ...prev,
            start: safeStart,
            end: safeEnd,
        }));
    };

    const setSelectedQuestionAsLabelRange = () => {
        if (!selectedQuestion) {
            toast.info("문항 먼저 선택", "일괄 적용 기준으로 쓸 문항을 먼저 선택하세요.");
            return;
        }
        setLabelBatchRange(selectedQuestion.number, selectedQuestion.number);
    };

    const applyBatchLabels = (onlyEmpty = false) => {
        const start = Math.max(1, Math.min(labelBatch.start, labelBatch.end));
        const end = Math.min(questionsCount, Math.max(labelBatch.start, labelBatch.end));
        const label = labelBatch.label.trim();
        const unit = labelBatch.unit.trim();
        const concept = labelBatch.concept.trim();
        const difficulty = labelBatch.difficulty || undefined;

        if (!label && !unit && !concept && !difficulty) {
            toast.info("적용할 라벨 없음", "유형/단원/개념/난이도 중 하나를 입력하세요.");
            return;
        }

        let applied = 0;
        const nextQuestions = questions.map(q => {
            if (q.number < start || q.number > end) return q;
            if (onlyEmpty && (q.label || q.tags?.concept)) return q;

            const nextTags = { ...(q.tags || {}) };
            if (unit) nextTags.unit = unit;
            if (concept) nextTags.concept = concept;
            if (difficulty) nextTags.difficulty = difficulty;

            applied += 1;
            return {
                ...q,
                label: label || q.label,
                tags: Object.keys(nextTags).length > 0 ? nextTags : undefined,
            };
        });

        if (applied === 0) {
            toast.info("적용된 문항 없음", "선택한 범위에 빈 라벨 문항이 없습니다.");
            return;
        }

        setQuestions(nextQuestions);
        rememberLabelUsage({ labels: [label], units: [unit], concepts: [concept] });
        toast.success("문항 라벨 적용됨", `${start}~${end}번 ${applied}개 문항을 업데이트했습니다.`);
    };

    const setAnswer = (answer: number) => {
        if (selectedQuestionId === null) return;
        setQuestions(prev => prev.map(q =>
            q.id === selectedQuestionId
                ? { ...q, answer: answer || undefined }
                : q
        ));
    };

    const setScore = (score: number) => {
        if (selectedQuestionId === null) return;
        setQuestions(prev => prev.map(q =>
            q.id === selectedQuestionId
                ? { ...q, score: score }
                : q
        ));
    };

    const requestSetupPreset = (preset: ExamSetupPreset) => {
        const setup = EXAM_SETUP_PRESETS[preset];
        setConfirmState({ kind: "setup", title: `${setup.label} 기본 설정`,
            body: `${setup.count}문항·5지선다·${setup.minutes}분·목표 ${setup.total}점으로 바꿉니다. 모든 배점은 2점으로 초기화하며 3점 번호는 별도로 지정해야 합니다. 남는 문항의 정답과 하위 질문은 유지하고, ${setup.count}번을 넘는 문항은 삭제합니다. 적용할까요?`,
            apply: () => {
                setQuestions(previous => applyExamSetupPreset(previous, preset));
                setQuestionsCount(setup.count);
                setDefaultChoices(5);
                setDefaultScorePerQuestion(2);
                setDurationMin(setup.minutes);
                setTargetTotalScore(setup.total);
                setFastAnswer("");
                setSelectedQuestionId(null);
                toast.success("시험 기본 설정 적용", "원본에서 3점 문항 번호와 PDF 페이지 범위를 확인하세요.");
            },
        });
    };

    const requestMixedPoints = (input: string) => {
        try {
            const selected = input.trim() ? parseNumberSelection(input, questionsCount) : [];
            const total = questions.length * 2 + selected.length;
            setConfirmState({ kind: "setup", title: "2·3점 배점 일괄 적용",
                body: `3점 ${selected.length}문항, 2점 ${questions.length - selected.length}문항으로 기존 배점을 바꿉니다. 합계 ${total}점입니다. 정답과 하위 질문은 유지합니다.`,
                apply: () => setQuestions(previous => applyMixedPointScores(previous, selected)),
            });
        } catch (error) { toast.info("문항 번호 확인", error instanceof Error ? error.message : "범위를 확인하세요."); }
    };

    const changeSelectedChoices = (choices: 4 | 5 | "numeric") => {
        if (!selectedQuestion) return;
        const questionId = selectedQuestion.id;
        const apply = () => {
            setQuestions(previous => previous.map(question => question.id === questionId
                ? choices === "numeric"
                    ? { ...question, answerType: "numeric" }
                    : { ...question, answerType: undefined, choices, answer: question.answer && question.answer > choices ? undefined : question.answer }
                : question));
            // The prior bulk-entry text may now contain5 for a4-choice question.
            setFastAnswer("");
        };
        if (choices !== "numeric" && selectedQuestion.answer && selectedQuestion.answer > choices) {
            setConfirmState({ kind: "setup", title: "문항 보기 수 변경", body: `${selectedQuestion.number}번 문항을 ${choices}지선다로 바꾸면 기존 ${selectedQuestion.answer}번 정답이 비워집니다. 변경할까요?`, apply });
        } else apply();
    };

    const handleOMRAnswerClick = (qId: number, answer: number) => {
        setSelectedQuestionId(qId);
        setQuestions(prev => prev.map(q =>
            q.id === qId ? { ...q, answer: answer || undefined } : q
        ));
    };

    // Guard: reducing question count may destroy answered questions.
    const handleQuestionCountChange = (newCount: number) => {
        if (newCount < questionsCount) {
            const losing = questions.slice(newCount).filter(q => typeof q.answer === 'number').length;
            if (losing > 0) {
                setConfirmState({ kind: "shrinkQuestions", nextCount: newCount, losing });
                return;
            }
        }
        setQuestionsCount(newCount);
    };

    // Hide a stale notice once the count moves away from the clamped maximum.
    const showQuestionCountNotice = Boolean(questionCountNotice) && questionsCount === MAX_QUESTION_COUNT;

    const commitQuestionCountInput = () => {
        const resolution = resolveQuestionCountInput(questionCountInput);
        if (resolution.status === "invalid") {
            setQuestionCountNotice("");
            setQuestionCountInput(String(questionsCount));
            toast.info(
                "문항 수 확인",
                `${MIN_QUESTION_COUNT}~${MAX_QUESTION_COUNT} 사이의 정수를 입력해주세요.`,
            );
            return;
        }
        if (resolution.status === "clamped") {
            setQuestionCountInput(String(resolution.count));
            setQuestionCountNotice(QUESTION_COUNT_CLAMPED_NOTICE);
        } else {
            setQuestionCountNotice("");
        }
        handleQuestionCountChange(resolution.count);
    };

    // Guard: switching 5→4 may invalidate answers of 5.
    const handleDefaultChoicesChange = (next: 4 | 5) => {
        if (next === 4) {
            const losing = questions.filter(q => !q.answerType && q.answer === 5).length;
            if (losing > 0) {
                setConfirmState({ kind: "fourChoices", losing });
                return;
            }
        }
        setDefaultChoices(next);
        setFastAnswer("");
        setQuestions(prev => prev.map(q => ({ ...q, choices: next })));
    };

    const handleStopAutoDetectLocations = useCallback((showToast = true) => {
        const current = autoDetectRunRef.current;
        if (!current || current.cancelled) return;
        current.cancelled = true;
        current.abortController.abort();
        if (current.timeoutId) {
            clearTimeout(current.timeoutId);
            current.timeoutId = null;
        }
        setIsDetectingLocation(false);
        if (showToast) {
            toast.info("자동 매칭 중단", "문제지 위치 자동 매칭을 멈췄습니다.");
        }
    }, []);

    useEffect(() => {
        return () => handleStopAutoDetectLocations(false);
    }, [handleStopAutoDetectLocations]);

    const currentQuestionIdentity = JSON.stringify([questionIdentity(questions), pdfPageRange]);
    useEffect(() => {
        const active = autoDetectRunRef.current;
        if (active && !active.cancelled && active.questionIdentity !== currentQuestionIdentity) {
            handleStopAutoDetectLocations(false);
            toast.info("자동 매칭 중단", "문항 구성이 바뀌었습니다. 새 구성에서 다시 실행하세요.");
        }
    }, [currentQuestionIdentity, handleStopAutoDetectLocations]);

    const handleAutoDetectLocations = async () => {
        if (!pdfFile) {
            toast.info("문제지 필요", "먼저 문제지 PDF를 왼쪽 상단에서 업로드해주세요.");
            return;
        }
        const routeGeneration = editorRouteStateRef.current.generation();
        const run = {
            cancelled: false,
            generation: ++autoDetectGenerationRef.current,
            questionIdentity: currentQuestionIdentity,
            abortController: new AbortController(),
            timeoutId: null as ReturnType<typeof setTimeout> | null,
        };
        autoDetectRunRef.current = run;
        const isCurrentRun = () => autoDetectRunRef.current === run
            && !run.cancelled
            && isEditorRouteGenerationCurrent(routeGeneration)
            && shouldApplyAutoDetectOutcome({
                runGeneration: run.generation,
                currentGeneration: autoDetectGenerationRef.current,
                aborted: run.abortController.signal.aborted,
            });
        run.timeoutId = setTimeout(() => {
            if (isCurrentRun()) {
                run.cancelled = true;
                run.abortController.abort();
                setIsDetectingLocation(false);
                toast.info("자동 매칭 시간 초과", "90초가 지나 자동 매칭을 멈췄습니다. PDF가 너무 크면 문항 위치를 몇 개만 직접 찍은 뒤 다시 계산하세요.");
            }
        }, AUTO_DETECT_TIMEOUT_MS);

        setIsDetectingLocation(true);
        setMappingWarning("");
        let pdfLoadingTask: PDFDocumentLoadingTask | null = null;
        try {
            const pdfjsLib = await loadPdfJs();
            if (!isCurrentRun()) return;
            const arrayBuffer = await pdfFile.arrayBuffer();
            if (!isCurrentRun()) return;
            pdfLoadingTask = pdfjsLib.getDocument({ ...PDF_CMAP_OPTIONS, data: arrayBuffer });
            const pdf = await pdfLoadingTask.promise;
            if (!isCurrentRun()) return;

            let includedPages: number[];
            try { includedPages = parseNumberSelection(pdfPageRange, pdf.numPages); }
            catch (error) {
                const message = error instanceof Error ? error.message : "PDF 페이지 범위를 확인하세요.";
                setMappingWarning(message);
                toast.info("PDF 범위 확인", message);
                return;
            }
            const candidatePages = new Map<number, DetectedQuestionPlacement[]>();
            const newQuestions = [...questions];
            let mappedCount = 0;
            let updatedCount = 0;
            const expectedQuestionNumbers = new Set(newQuestions.map(q => q.number));
            const bestLocations = new Map<number, DetectedQuestionPlacement>();
            const pdfTextPages: PdfPageTextItems[] = [];

            for (const i of includedPages) {
                if (!isCurrentRun()) return;
                const items = await pdfTextItems(pdf, i);
                if (!isCurrentRun()) return;
                pdfTextPages.push({ page: i, items });

                const locations = detectQuestionLocationsFromText(items, expectedQuestionNumbers);

                for (const [qNum, location] of locations.entries()) {
                    const pages = candidatePages.get(qNum) ?? [];
                    pages.push({ page: i, location });
                    candidatePages.set(qNum, pages);
                    const current = bestLocations.get(qNum);
                    if (isBetterDetectedQuestionPlacement({ page: i, location }, current)) {
                        bestLocations.set(qNum, { page: i, location });
                    }
                }
            }

            if (!isCurrentRun()) return;
            const duplicates = ambiguousQuestionPages(candidatePages, bestLocations);
            if (duplicates.length > 0) {
                const message = `문항 번호 중복: ${duplicates.slice(0, 15).join(' · ')}${duplicates.length > 15 ? ` 외 ${duplicates.length - 15}개` : ''}. 위치를 변경하지 않았습니다. PDF 자동 매칭 범위에서 공통과 선택한 과목의 페이지만 포함한 뒤 다시 실행하세요.`;
                setMappingWarning(message);
                toast.info("선택과목·페이지 확인 필요", "같은 문항 번호가 여러 페이지에 있습니다. PDF 매칭 범위를 지정하세요.");
                return;
            }
            for (const [qNum, best] of bestLocations.entries()) {
                const qIndex = newQuestions.findIndex(q => q.number === qNum);
                if (qIndex === -1) continue;

                const hadLocation = !!newQuestions[qIndex].pdfLocation;
                newQuestions[qIndex] = {
                    ...newQuestions[qIndex],
                    pdfLocation: { page: best.page, x: best.location.x, y: best.location.y },
                };
                if (hadLocation) {
                    updatedCount++;
                } else {
                    mappedCount++;
                }
            }

            if (!isCurrentRun()) return;
            const passageGroups = selectPassageGroupsForQuestions(
                detectPassageGroupsFromPdfText(pdfTextPages, expectedQuestionNumbers),
                newQuestions,
            );
            const questionsWithPassageSources = attachInferredPassageSources(newQuestions, passageGroups);
            const questionsWithPassages = attachInferredPassageRegions(
                questionsWithPassageSources,
                passageGroups,
                { overwriteExisting: true },
            );
            const matchedQuestions = attachInferredQuestionPdfRegions(questionsWithPassages, {
                overwriteExisting: true,
                textPages: pdfTextPages,
                passageGroups,
            });
            if (!isCurrentRun()) return;
            setQuestions(latest => mergeQuestionPdfPlacements(latest, questions, matchedQuestions));
            const changedAnalysisNumbers = questions.filter(question => {
                const next = matchedQuestions.find(candidate => candidate.id === question.id);
                return question.contentAnalysis && next && questionPdfSourceChanged(question, next);
            }).map(question => question.number);
            if (changedAnalysisNumbers.length) setMappingWarning(`${changedAnalysisNumbers.join(', ')}번 문항의 PDF 위치·영역이 바뀌었습니다. 저장된 분석은 초안으로 전환했으니 다시 검토한 뒤 배포하세요.`);
            const passageMessage = passageGroups.length > 0 ? `, 지문 묶음 ${passageGroups.length}개` : "";
            const missingQuestionNumbers = findMissingExpectedQuestionNumbers(
                expectedQuestionNumbers,
                matchedQuestions
                    .filter(question => question.pdfLocation || question.pdfRegion)
                    .map(question => question.number),
            );
            if (missingQuestionNumbers.length > 0) {
                const preview = missingQuestionNumbers.slice(0, 12).join(", ");
                const remainder = missingQuestionNumbers.length > 12
                    ? ` 외 ${missingQuestionNumbers.length - 12}개`
                    : "";
                toast.info(
                    "일부 문항 위치 확인 필요",
                    `새로 ${mappedCount}개, 갱신 ${updatedCount}개를 찾았습니다. 미인식: ${preview}번${remainder}. 해당 문항은 PDF에서 직접 찍어주세요.`,
                );
            } else {
                toast.success("위치 자동 매칭 완료", `선택한 ${includedPages.length}/${pdf.numPages}페이지에서 새로 ${mappedCount}개, 갱신 ${updatedCount}개 문항의 위치와 영역${passageMessage}를 찾았습니다.`);
            }
        } catch (e) {
            console.error(e);
            if (isCurrentRun()) {
                toast.error("자동 매칭 실패", "위치 자동 매칭 중 오류가 발생했습니다.");
            }
        } finally {
            try {
                await pdfLoadingTask?.destroy();
            } catch (cleanupError) {
                console.warn("Teacher PDF auto-detection cleanup failed", cleanupError);
            }
            if (autoDetectRunRef.current === run) {
                if (run.timeoutId) clearTimeout(run.timeoutId);
                autoDetectRunRef.current = null;
                setIsDetectingLocation(false);
            }
        }
    };

    const handleShareConfig = async (accessConfig: NonNullable<Exam["accessConfig"]>): Promise<DistributionShareResultLike> => {
        if (!draftStorageKey) {
            toast.error("교사 인증 필요", "교사로 다시 로그인한 뒤 시험을 배포해주세요.");
            return "";
        }
        const routeGeneration = editorRouteStateRef.current.generation();
        const lockManager = typeof navigator !== "undefined" && navigator.locks
            ? navigator.locks as unknown as ExamPublishLockManager
            : null;
        try {
            const locked = await withExclusiveExamPublishLock(
                lockManager,
                draftStorageKey,
                () => performShareConfig(accessConfig, routeGeneration),
            );
            if (locked.status === "acquired") return locked.value;
            if (isEditorRouteGenerationCurrent(routeGeneration)) {
                if (locked.status === "busy") {
                    toast.info("다른 탭에서 배포 중", "같은 초안의 배포가 끝난 뒤 다시 시도해주세요.");
                } else {
                    toast.error("안전한 배포 잠금 필요", "이 브라우저에서는 중복 배포를 안전하게 막을 수 없습니다.");
                }
            }
            return "";
        } catch (error) {
            console.error(error);
            if (isEditorRouteGenerationCurrent(routeGeneration)) {
                toast.error("배포 잠금 실패", "브라우저 잠금 상태를 확인한 뒤 다시 시도해주세요.");
            }
            return "";
        }
    };

    const performShareConfig = async (
        accessConfig: NonNullable<Exam["accessConfig"]>,
        routeGeneration: number,
    ): Promise<DistributionShareResultLike> => {
        let publishTargetScopeKey = "";
        const publishDraftAssets = draftAssetsRef.current;
        const currentProblemPdf = problemPdfFileRef.current;
        const currentAnswerKeyPdf = answerKeyPdfFileRef.current;
        const problemPdfWasReplaced = problemPdfReplacedRef.current;
        const answerKeyPdfWasReplaced = answerKeyPdfReplacedRef.current;
        const isCurrentRoute = () => isEditorRouteGenerationCurrent(routeGeneration);
        try {
            if (!isCurrentRoute()) return "";
            if (isAssetHydrating) {
                toast.info("PDF 불러오는 중", "문제지와 답지 확인이 끝난 뒤 다시 배포해주세요.");
                return "";
            }
            if (assetHydrationFailed) {
                toast.error("PDF 확인 필요", "기존 PDF를 불러오지 못했습니다. 파일을 다시 선택한 뒤 배포해주세요.");
                return "";
            }
            const validation = validateExamDraft({
                title,
                questions,
                durationMin,
                startAt,
                endAt,
                hasProblemPdf: hasProblemPdfForValidation,
                accessConfig,
                targetTotalScore,
            });
            if (!validation.isPublishable) {
                toast.error("배포 전 확인 필요", validation.errors[0]?.message || "시험 설정을 확인해주세요.");
                return "";
            }

            if (!isLoadedExamCurrentForEdit(editId, loadedExam)) {
                toast.info("시험 불러오는 중", "기존 시험 정보를 불러온 뒤 다시 배포해주세요.");
                return "";
            }

            const sessionStore = safeBrowserStorage(() => window.sessionStorage);
            const localStore = safeBrowserStorage(() => window.localStorage);
            const requiresCanonicalTarget = !loadedExam || !loadedExamIsCanonical;
            if (requiresCanonicalTarget) {
                publishTargetScopeKey = draftStorageKey;
            }

            // Editing? Reuse the existing ID and preserve createdAt; otherwise mint a new one.
            // Unguessable id so shareable /solve/[id] links can't be enumerated.
            const id = requiresCanonicalTarget
                ? getOrCreateNewExamPublishTarget(
                    localStore,
                    publishTargetScopeKey,
                    secureRandomId,
                    loadedExam?.id,
                )
                : loadedExam!.id;
            const createdAt = loadedExam?.createdAt || new Date().toISOString();
            let pdfData = loadedExam?.pdfData || "";
            let pdfDataRef = loadedExam?.pdfDataRef;
            let answerKeyData = loadedExam?.answerKeyPdf || "";
            let answerKeyPdfRef = loadedExam?.answerKeyPdfRef;
            const problemPdfToUpload = shouldUploadExamPdf(
                currentProblemPdf,
                problemPdfWasReplaced,
                loadedExam?.pdfDataRef,
                loadedExam?.pdfData,
            )
                ? currentProblemPdf
                : null;
            const answerKeyPdfToUpload = shouldUploadExamPdf(
                currentAnswerKeyPdf,
                answerKeyPdfWasReplaced,
                loadedExam?.answerKeyPdfRef,
                loadedExam?.answerKeyPdf,
            )
                ? currentAnswerKeyPdf
                : null;

            // Fill only missing regions so teacher-tuned regions survive every re-share.
            const questionsWithRegions = attachInferredQuestionPdfRegions(questions, { overwriteExisting: false });

            const examDataWithAssets = (
                nextPdfData: string,
                nextPdfDataRef: Exam["pdfDataRef"],
                nextAnswerKeyData: string,
                nextAnswerKeyPdfRef: Exam["answerKeyPdfRef"],
            ): Exam => ({
                ...(loadedExam || {}),
                id,
                title,
                questions: questionsWithRegions.map(withEvidenceCoordinates),
                accessConfig,
                pdfData: nextPdfData,
                pdfDataRef: nextPdfDataRef,
                answerKeyPdf: nextAnswerKeyData,
                answerKeyPdfRef: nextAnswerKeyPdfRef,
                createdAt,
                updatedAt: new Date().toISOString(),
                durationMin: typeof durationMin === "number" ? durationMin : undefined,
                authoringSettings,
                startAt: localInputToIso(startAt),
                endAt: localInputToIso(endAt),
                archived: loadedExam?.archived || false,
            });

            const assetUploads = await runPdfAssetUploadsSequentially({
                problem: problemPdfToUpload
                    ? async () => {
                        const attemptNonce = getOrCreatePdfUploadAttemptNonce(
                            sessionStore,
                            id,
                            "problem_pdf",
                            problemPdfToUpload,
                            secureRandomId,
                        );
                        const remote = await uploadTeacherPdfDirect({
                            file: problemPdfToUpload,
                            examId: id,
                            kind: "problem_pdf",
                            attemptNonce,
                            rotateAttemptNonce: () => rotatePdfUploadAttemptNonce(
                                sessionStore,
                                id,
                                "problem_pdf",
                                problemPdfToUpload,
                                secureRandomId,
                            ),
                        }, {
                            prepare: prepareTeacherExamAssetUpload,
                            finalize: finalizeTeacherExamAssetUpload,
                        });
                        if (remote.status === "uploaded") {
                            return { data: "", ref: remote.ref };
                        }
                        if (remote.status === "local_only") {
                            const stored = await saveFileDataUrl(`exam:${id}:problemPdf`, problemPdfToUpload);
                            return { data: stored.inlineDataUrl || "", ref: stored.ref };
                        }
                        throw new Error("비공개 원격 저장소에 문제지를 보관하지 못했습니다.");
                    }
                    : undefined,
                answer: answerKeyPdfToUpload
                    ? async () => {
                        const attemptNonce = getOrCreatePdfUploadAttemptNonce(
                            sessionStore,
                            id,
                            "answer_key_pdf",
                            answerKeyPdfToUpload,
                            secureRandomId,
                        );
                        const remote = await uploadTeacherPdfDirect({
                            file: answerKeyPdfToUpload,
                            examId: id,
                            kind: "answer_key_pdf",
                            attemptNonce,
                            rotateAttemptNonce: () => rotatePdfUploadAttemptNonce(
                                sessionStore,
                                id,
                                "answer_key_pdf",
                                answerKeyPdfToUpload,
                                secureRandomId,
                            ),
                        }, {
                            prepare: prepareTeacherExamAssetUpload,
                            finalize: finalizeTeacherExamAssetUpload,
                        });
                        if (remote.status === "uploaded") {
                            return { data: "", ref: remote.ref };
                        }
                        if (remote.status === "local_only") {
                            const stored = await saveFileDataUrl(`exam:${id}:answerKeyPdf`, answerKeyPdfToUpload);
                            return { data: stored.inlineDataUrl || "", ref: stored.ref };
                        }
                        throw new Error("비공개 원격 저장소에 답지를 보관하지 못했습니다.");
                    }
                    : undefined,
            });
            const assetUploadFailed = assetUploads.problem.status === "failed" || assetUploads.answer.status === "failed";
            if (assetUploadFailed) {
                if (isCurrentRoute() && assetUploads.problem.status === "failed") {
                    toast.error(
                        "문제지 업로드 실패",
                        assetUploads.problem.error instanceof Error && assetUploads.problem.error.message
                            ? assetUploads.problem.error.message
                            : "비공개 원격 저장소에 문제지를 보관하지 못했습니다.",
                    );
                }
                if (isCurrentRoute() && assetUploads.answer.status === "failed") {
                    toast.error(
                        "답지 업로드 실패",
                        assetUploads.answer.error instanceof Error && assetUploads.answer.error.message
                            ? assetUploads.answer.error.message
                            : "비공개 원격 저장소에 답지를 보관하지 못했습니다.",
                    );
                }
                return "";
            }
            if (assetUploads.problem.status === "uploaded") {
                pdfData = assetUploads.problem.value.data;
                pdfDataRef = assetUploads.problem.value.ref;
            }
            if (assetUploads.answer.status === "uploaded") {
                answerKeyData = assetUploads.answer.value.data;
                answerKeyPdfRef = assetUploads.answer.value.ref;
            }
            const examData = examDataWithAssets(pdfData, pdfDataRef, answerKeyData, answerKeyPdfRef);

            const serverSave = await saveTeacherCanonicalExam(examData);
            if (serverSave.status === "unauthorized") {
                if (isCurrentRoute()) toast.error("교사 인증 필요", "교사로 다시 로그인한 뒤 시험을 저장해주세요.");
                return "";
            }
            if (serverSave.status === "plan_denied") {
                if (isCurrentRoute()) toast.error("플랜 확인 필요", serverSave.error);
                return "";
            }
            if (serverSave.status === "invalid_exam") {
                if (isCurrentRoute()) {
                    toast.error("배포 저장 실패", serverSave.error || "서버 시험 저장소에 시험을 보관하지 못했습니다.");
                }
                return "";
            }
            if (serverSave.status === "conflict") {
                if (isCurrentRoute()) {
                    const serverVersion = serverSave.serverUpdatedAt
                        ? ` 서버본 수정 시각: ${serverSave.serverUpdatedAt}`
                        : ` 서버본 버전: ${serverSave.currentRevision}`;
                    toast.error(
                        "다른 곳에서 먼저 수정됨",
                        `현재 편집 내용과 자동 저장 초안은 그대로 유지됩니다.${serverVersion} 새로고침해 서버본과 비교해주세요.`,
                    );
                }
                return "";
            }
            if (serverSave.status === "service_unavailable") {
                if (isCurrentRoute()) {
                    toast.error("배포 저장 실패", serverSave.error || "서버 시험 저장소에 시험을 보관하지 못했습니다.");
                }
                return "";
            }
            const persistedExam = serverSave.status === "saved" ? serverSave.exam : examData;
            if (serverSave.status === "saved") {
                if (requiresCanonicalTarget) {
                    clearNewExamPublishTarget(localStore, publishTargetScopeKey);
                }
                if (isCurrentRoute()) setLoadedExamIsCanonical(true);
            }
            const result = serverSave.status === "saved"
                ? { localSaved: saveLocalExam(persistedExam), remoteSaved: true }
                : await saveExam(persistedExam);
            const feedback = summarizePersistenceWrite(result, {
                target: "시험",
                action: "저장",
                failureTitle: "배포 저장 실패",
            });
            if (!feedback.ok) {
                if (isCurrentRoute()) toast.error(feedback.title, feedback.detail);
                return "";
            }

            if (isCurrentRoute() && feedback.level === "info") {
                toast.info(feedback.title, feedback.detail);
            }
            rememberLabelUsage(labelSettingsUsageFromQuestions(questionsWithRegions));
            if (isEditorRouteGenerationCurrent(routeGeneration)) {
                cancelDraftAutosave();
                problemPdfReplacedRef.current = false;
                answerKeyPdfReplacedRef.current = false;
                setLoadedExam(persistedExam);
                setQuestions(questionsWithRegions);
            }
            // Clear the autosave draft now that the exam is published. On the
            // first publish of a new exam editId is still null, so this clears
            // the new-exam draft; subsequent edit-mode saves clear the per-exam
            // key. The reload of loadedExam below resets isEditDirty to false so
            // autosave won't immediately rewrite the draft.
            const cleanup = await deleteCurrentDraftPdfAssets(publishDraftAssets, isCurrentRoute);
            const cleanupMarkerKey = `${draftStorageKey}:cleanupPending`;
            if (cleanup.failed > 0) {
                try {
                    localStore.setItem(cleanupMarkerKey, JSON.stringify({ removeDraftBody: true }));
                } catch { /* keep the draft body itself as the remaining cleanup reference */ }
                if (isCurrentRoute()) {
                    toast.info("초안 정리 재시도 필요", "배포는 완료됐지만 PDF 임시 파일을 삭제하지 못했습니다. 다음 접속 때 다시 정리합니다.");
                }
            } else {
                try {
                    localStore.removeItem(draftStorageKey);
                    localStore.removeItem(cleanupMarkerKey);
                } catch { /* ignore */ }
            }
            let inviteToken: string | undefined;
            let inviteExpiresAt: string | undefined;
            let inviteMetadata: ExamEntryInviteMetadata | undefined;
            if (accessConfig.type === "group") {
                const invite = await rotateTeacherExamEntryInvite(id);
                if (invite.status !== "issued") {
                    if (isCurrentRoute()) {
                        toast.error(
                            "안전한 배포 링크 발급 실패",
                            "시험은 저장됐지만 학생용 초대 링크를 발급하지 못했습니다. 잠시 후 다시 배포해주세요.",
                        );
                    }
                    return "";
                }
                inviteToken = invite.token;
                inviteExpiresAt = invite.expiresAt;
                inviteMetadata = invite.metadata;
            }
            const shareUrl = buildSolveShareUrl(id, { inviteToken });
            if (isCurrentRoute()) {
                if (accessConfig.type === "group" && inviteMetadata) {
                    setDistributionInviteRawUrl({
                        url: shareUrl,
                        examId: id,
                        generation: inviteMetadata.generation,
                        issuedAt: inviteMetadata.issuedAt,
                    });
                }
                if (!isShareUrlReachableByStudents(shareUrl)) {
                    // Desktop/loopback origin: students on other devices cannot open it.
                    toast.info(
                        "배포 준비 완료",
                        "이 링크는 이 컴퓨터에서만 열립니다. 학생 배포에는 공개 주소(NEXT_PUBLIC_SHARE_BASE_URL) 설정이 필요합니다.",
                    );
                } else {
                    toast.success("배포 준비 완료", "공유 링크가 생성되었습니다.");
                }
                if (!editId) {
                    publishedRouteHandoffRef.current = {
                        exam: persistedExam,
                        canonical: serverSave.status === "saved",
                    };
                    setPublishedShareHandoff({
                        examId: id,
                        shareUrl,
                        expiresAt: inviteExpiresAt,
                    });
                    router.replace(`/create?edit=${id}`, { scroll: false });
                }
            }
            return {
                shareUrl,
                expiresAt: inviteExpiresAt,
                examId: id,
                ...(inviteMetadata ? { metadata: inviteMetadata } : {}),
            };
        } catch (e) {
            console.error(e);
            if (isCurrentRoute()) {
                toast.error("배포 저장 실패", "파일 저장 공간 또는 브라우저 권한을 확인해주세요.");
            }
            return "";
        }
    };

    const applyImportedAnswers = (importedAnswers: ParsedAnswer[], targetCount = questionsCount) => {
        const answerByNumber = new Map(importedAnswers.map(answer => [answer.questionNum, answer]));
        setQuestions(prev => {
            const base: Question[] = [];
            for (let i = 0; i < targetCount; i++) {
                base.push(prev[i] || createDefaultQuestion(i));
            }

            return base.map(q => {
                const match = answerByNumber.get(q.number);
                if (match) {
                    return {
                        ...q,
                        answer: match.answer,
                        ...(match.answerType ? { choices: 5 as const, answerType: match.answerType === "numeric" ? "numeric" as const : undefined } : {}),
                        ...(match.score ? { score: match.score } : {})
                    };
                }
                return q;
            });
        });
        setFastAnswer("");
        toast.success("정답 적용됨", "정답 및 배점(있는 경우)이 적용되었습니다.");
    };

    const handleAnswerImport = (importedAnswers: ParsedAnswer[]) => {
        // Find max question number to auto-resize exam if needed
        const maxQ = Math.max(...importedAnswers.map(ans => ans.questionNum));
        if (importedAnswers.every(row => row.answerType)) {
            const total = importedAnswers.reduce((sum, row) => sum + (row.score ?? 0), 0);
            const apply = () => {
                setQuestionsCount(maxQ);
                setDefaultChoices(5);
                setTargetTotalScore(total);
                setSelectedQuestionId(null);
                applyImportedAnswers(importedAnswers, maxQ);
            };
            if (maxQ !== questionsCount || questions.some(q => q.answer !== undefined)) {
                setConfirmState({ kind: "setup", title: "수능 정답과 배점 적용",
                    body: `${importedAnswers[0].rawText} · ${maxQ}문항 · ${total}점으로 정답과 배점을 변경합니다. ${maxQ < questionsCount ? `${maxQ}번 이후 문항과 설정은 삭제됩니다. ` : ""}적용할까요?`,
                    apply });
            } else apply();
            return;
        }
        if (maxQ > questionsCount) {
            setConfirmState({ kind: "expandImportedAnswers", maxQuestion: maxQ, answers: importedAnswers });
            return;
        }

        applyImportedAnswers(importedAnswers);
    };

    const restoreDraftPdfAssets = async (draft: EditorDraft) => {
        const routeGeneration = editorRouteStateRef.current.generation();
        const runGeneration = ++assetHydrationGenerationRef.current;
        problemPdfReplacedRef.current = false;
        answerKeyPdfReplacedRef.current = false;
        setIsAssetHydrating(true);
        setAssetHydrationFailures({ problem: false, answer: false });
        const assets: EditorDraftAssets = {
            pdfData: draft.pdfData,
            pdfDataRef: draft.pdfDataRef,
            answerKeyPdf: draft.answerKeyPdf,
            answerKeyPdfRef: draft.answerKeyPdfRef,
        };
        draftAssetsRef.current = assets;

        const resolveDraftFile = async (
            fallbackName: string,
            inlineData: string | undefined,
            ref: Exam["pdfDataRef"],
        ) => {
            const remoteAsset = ref?.store === "remote"
                ? await getTeacherRemoteAssetUrl(ref)
                : null;
            if (ref?.store === "remote" && remoteAsset?.status !== "signed") {
                throw new Error("Remote draft PDF hydration failed");
            }
            const data = remoteAsset?.status === "signed" ? remoteAsset.signedUrl : inlineData;
            return storedDataUrlToFile(
                fallbackName,
                data,
                ref?.store === "remote" ? undefined : ref,
            );
        };

        const hydration = await resolvePdfHydrationPairSequentially({
            problem: () => resolveDraftFile("problem.pdf", draft.pdfData, draft.pdfDataRef),
            answer: () => resolveDraftFile("answer_key.pdf", draft.answerKeyPdf, draft.answerKeyPdfRef),
        });
        const routeIsCurrent = isEditorRouteGenerationCurrent(routeGeneration);
        const applyProblem = routeIsCurrent && shouldApplyPdfHydrationOutcome({
            runGeneration,
            currentGeneration: assetHydrationGenerationRef.current,
            replaced: problemPdfReplacedRef.current,
        });
        const applyAnswer = routeIsCurrent && shouldApplyPdfHydrationOutcome({
            runGeneration,
            currentGeneration: assetHydrationGenerationRef.current,
            replaced: answerKeyPdfReplacedRef.current,
        });
        const problemFile = hydration.problem.status === "loaded" ? hydration.problem.value : null;
        const answerFile = hydration.answer.status === "loaded" ? hydration.answer.value : null;
        const hydrationFailures = {
            problem: applyProblem && hydration.problem.status === "failed",
            answer: applyAnswer && hydration.answer.status === "failed",
        };
        if (routeIsCurrent && assetHydrationGenerationRef.current === runGeneration) {
            setAssetHydrationFailures(previous => mergePdfHydrationFailures(previous, {
                runGeneration,
                currentGeneration: assetHydrationGenerationRef.current,
                problem: {
                    replaced: problemPdfReplacedRef.current,
                    failed: hydration.problem.status === "failed",
                },
                answer: {
                    replaced: answerKeyPdfReplacedRef.current,
                    failed: hydration.answer.status === "failed",
                },
            }));
            setIsAssetHydrating(false);
        }
        if (applyProblem && problemFile) {
            problemPdfFileRef.current = problemFile;
            problemPdfReplacedRef.current = true;
            setPdfFile(problemFile);
        }
        if (applyAnswer && answerFile) {
            answerKeyPdfFileRef.current = answerFile;
            answerKeyPdfReplacedRef.current = true;
            setAnswerKeyPdf(answerFile);
        }
        if (hydrationFailures.problem || hydrationFailures.answer) {
            toast.error("PDF 복원 실패", "복원하지 못한 첨부 PDF만 다시 선택해주세요.");
        } else if (applyProblem || applyAnswer) {
            toast.success("초안 복원 완료", problemFile || answerFile
                ? "출제 설정과 첨부 PDF를 복원했습니다."
                : "출제 설정을 복원했습니다.");
        }
    };

    const handleConfirmCancel = async () => {
        if (!confirmState) return;
        const routeGeneration = editorRouteStateRef.current.generation();
        const activeConfirmState = confirmState;
        if (activeConfirmState.kind === "restoreDraft") {
            if (!draftStorageKey) return;
            const localStore = safeBrowserStorage(() => window.localStorage);
            clearNewExamPublishTarget(localStore, draftStorageKey);
            const cleanup = await deleteScopedDraftPdfAssets({
                draft: activeConfirmState.draft,
                scopedDraftKey: draftStorageKey,
                deleteStoredData,
            });
            if (cleanup.failed > 0) {
                if (isEditorRouteGenerationCurrent(routeGeneration)) {
                    toast.error("초안 삭제 실패", "PDF 임시 파일을 삭제하지 못했습니다. 잠시 후 다시 시도해주세요.");
                }
                return;
            }
            if (isEditorRouteGenerationCurrent(routeGeneration)) draftAssetsRef.current = {};
            try {
                localStore.removeItem(draftStorageKey);
                localStore.removeItem(`${draftStorageKey}:cleanupPending`);
            } catch { /* ignore */ }
            if (isEditorRouteGenerationCurrent(routeGeneration)) {
                toast.info("초안 삭제", "임시 저장된 초안을 삭제했습니다.");
            }
        } else if (activeConfirmState.kind === "expandImportedAnswers") {
            applyImportedAnswers(activeConfirmState.answers);
            toast.info("현재 문항까지만 적용", `${questionsCount}번까지의 정답만 반영했습니다.`);
        } else if (activeConfirmState.kind === "shrinkQuestions") {
            setQuestionCountInput(String(questionsCount));
        }
        if (isEditorRouteGenerationCurrent(routeGeneration)) setConfirmState(null);
    };

    // Non-destructive resolution for backdrop click / Escape. For a recovered
    // draft the safe choice is to preserve the work by restoring it (the
    // explicit "초안 삭제" button remains the only path that discards); for the
    // other prompts closing simply keeps the current editor state unchanged.
    const handleConfirmDismiss = () => {
        if (!confirmState) return;
        if (confirmState.kind === "restoreDraft") {
            handleConfirmAccept();
            return;
        }
        if (confirmState.kind === "shrinkQuestions") {
            setQuestionCountInput(String(questionsCount));
        }
        setConfirmState(null);
    };

    const handleConfirmAccept = () => {
        if (!confirmState) return;
        if (confirmState.kind === "setup") {
            confirmState.apply();
        } else if (confirmState.kind === "restoreDraft") {
            const snap = confirmState.draft;
            suppressHistoryRef.current = true;
            setTitle(snap.title ?? "기말고사 OMR");
            setQuestionsCount(snap.questionsCount ?? 20);
            setColumns(snap.columns ?? 2);
            setQuestions(snap.questions ?? []);
            setDefaultChoices(snap.defaultChoices === 4 ? 4 : 5);
            setDurationMin(snap.durationMin === "" ? "" : (snap.durationMin ?? 50));
            const setup = normalizeExamAuthoringSettings(snap.authoringSettings);
            setTargetTotalScore(setup?.targetTotalScore ?? "");
            setPdfPageRange(setup?.pdfPageRange ?? "");
            setMappingWarning("");
            setStartAt(snap.startAt ?? "");
            setEndAt(snap.endAt ?? "");
            void restoreDraftPdfAssets(snap);
        } else if (confirmState.kind === "shrinkQuestions") {
            setQuestionsCount(confirmState.nextCount);
            toast.info("문항 수 변경됨", `${confirmState.losing}개 문항이 제거되었습니다.`);
        } else if (confirmState.kind === "fourChoices") {
            setDefaultChoices(4);
            setFastAnswer("");
            setQuestions(prev => prev.map(q => ({
                ...q,
                choices: 4,
                answer: !q.answerType && q.answer === 5 ? undefined : q.answer,
            })));
            toast.info("4지선다 적용됨", "5번 정답 문항은 비워졌습니다.");
        } else {
            setQuestionsCount(confirmState.maxQuestion);
            applyImportedAnswers(confirmState.answers, confirmState.maxQuestion);
        }
        setConfirmState(null);
    };

    const handleFastAnswerChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const value = e.target.value;
        const result = parseFastAnswerInput(value, questions);
        const previousAppliedLength = fastAnswerState.slot === editorDraftSlot ? fastAnswerState.appliedLength : 0;
        setFastAnswerState({
            slot: editorDraftSlot,
            value,
            appliedLength: result.ok ? result.answers.length : previousAppliedLength,
        });
        // Preserve all existing answers until the entire input is valid. Never
        // strip an invalid digit and shift every subsequent answer to the left.
        if (!result.ok) return;
        setQuestions(prev => applyFastAnswers(prev, result.answers, previousAppliedLength));
    };

    const handleSaveImage = async () => {
        const element = document.getElementById("omr-preview") || document.querySelector<HTMLElement>(".create-card-stage");
        if (!element) {
            toast.error("저장할 미리보기를 찾을 수 없습니다.");
            return;
        }

        const routeGeneration = editorRouteStateRef.current.generation();
        setIsSaving(true);
        try {
            const { default: html2canvas } = await import("html2canvas");
            if (!isEditorRouteGenerationCurrent(routeGeneration)) return;
            const canvas = await html2canvas(element, { scale: 2 });
            if (!isEditorRouteGenerationCurrent(routeGeneration)) return;
            const dataUrl = canvas.toDataURL("image/png");

            const link = document.createElement("a");
            link.href = dataUrl;
            link.download = "omr_sheet.png";
            link.click();
            toast.success("이미지 저장 완료");
        } catch (err) {
            console.error("Save failed:", err);
            if (isEditorRouteGenerationCurrent(routeGeneration)) toast.error("이미지 저장 실패");
        } finally {
            if (isEditorRouteGenerationCurrent(routeGeneration)) setIsSaving(false);
        }
    };

    const handleSaveDraftNow = async () => {
        if (draftSaveInFlight.current) return;
        if (fastAnswerError) {
            toast.error("빠른 정답 입력 확인", fastAnswerError);
            document.getElementById("create-fast-answers")?.focus();
            return;
        }
        if (!draftStorageKey) {
            toast.error("교사 인증 필요", "교사로 다시 로그인한 뒤 초안을 저장해주세요.");
            return;
        }
        const routeGeneration = editorRouteStateRef.current.generation();
        const previousAssets = draftAssetsRef.current;
        const currentProblemPdf = problemPdfFileRef.current;
        const currentAnswerKeyPdf = answerKeyPdfFileRef.current;
        const loadedExamSnapshot = loadedExam;
        draftSaveInFlight.current = true;
        setIsDraftSaving(true);
        try {
            const pendingCleanup = await retryPendingScopedDraftPdfCleanup({
                storage: safeBrowserStorage(() => window.localStorage),
                scopedDraftKey: draftStorageKey,
                deleteStoredData,
            });
            if (pendingCleanup.status === "failed") {
                if (isEditorRouteGenerationCurrent(routeGeneration)) {
                    toast.error("초안 정리 재시도 필요", "이전 PDF 임시 파일을 정리하지 못해 새 저장을 중단했습니다. 잠시 후 다시 시도해주세요.");
                }
                return;
            }
            const problemAsset = currentProblemPdf
                ? await saveFileDataUrl(`${draftStorageKey}:problemPdf`, currentProblemPdf)
                : {
                    inlineDataUrl: loadedExamSnapshot?.pdfData,
                    ref: loadedExamSnapshot?.pdfDataRef,
                };
            const answerAsset = currentAnswerKeyPdf
                ? await saveFileDataUrl(`${draftStorageKey}:answerKeyPdf`, currentAnswerKeyPdf)
                : {
                    inlineDataUrl: loadedExamSnapshot?.answerKeyPdf,
                    ref: loadedExamSnapshot?.answerKeyPdfRef,
                };
            const assets: EditorDraftAssets = {
                pdfData: problemAsset.inlineDataUrl,
                pdfDataRef: problemAsset.ref,
                answerKeyPdf: answerAsset.inlineDataUrl,
                answerKeyPdfRef: answerAsset.ref,
            };
            const draft: EditorDraft = {
                ...assets,
                title,
                questionsCount,
                columns,
                questions,
                defaultChoices,
                authoringSettings,
                durationMin,
                startAt,
                endAt,
                savedAt: new Date().toISOString(),
            };
            localStorage.setItem(draftStorageKey, JSON.stringify(draft));
            const cleanup = await deleteScopedDraftPdfAssets({
                draft: previousAssets,
                scopedDraftKey: draftStorageKey,
                preserve: assets,
                deleteStoredData,
            });
            if (cleanup.failed > 0) {
                localStorage.setItem(`${draftStorageKey}:cleanupPending`, JSON.stringify({
                    assets: previousAssets,
                    removeDraftBody: false,
                }));
                if (isEditorRouteGenerationCurrent(routeGeneration)) {
                    toast.info("초안 정리 재시도 필요", "이전 PDF 임시 파일은 다음 접속 때 다시 정리합니다.");
                }
            } else {
                localStorage.removeItem(`${draftStorageKey}:cleanupPending`);
            }
            if (isEditorRouteGenerationCurrent(routeGeneration)) {
                draftAssetsRef.current = assets;
                if (!editId) setSavedNewDraftState({
                    slot: editorDraftSlot,
                    signature: currentDraftSignature,
                    problemFile: currentProblemPdf,
                    answerFile: currentAnswerKeyPdf,
                });
                toast.success(
                    "초안 저장 완료",
                    currentProblemPdf || currentAnswerKeyPdf
                        ? "이 기기에 출제 설정과 첨부 PDF를 함께 보관했습니다."
                        : "이 기기에 현재 출제 설정을 보관했습니다.",
                );
            }
        } catch {
            if (isEditorRouteGenerationCurrent(routeGeneration)) {
                toast.error("초안 저장 실패", "설정 또는 PDF 저장 공간을 확인한 뒤 다시 시도해주세요.");
            }
        } finally {
            draftSaveInFlight.current = false;
            setIsDraftSaving(false);
        }
    };

    const handleOpenDistribution = (event: ReactMouseEvent<HTMLButtonElement>) => {
        if (draftSaveInFlight.current) return;
        if (fastAnswerError) {
            toast.error("빠른 정답 입력 확인", fastAnswerError);
            document.getElementById("create-fast-answers")?.focus();
            return;
        }
        if (!serviceReadiness.canOpenDistribution) {
            toast.error("배포 전 확인 필요", serviceReadiness.detail || "시험 설정을 확인해주세요.");
            return;
        }
        distributeTriggerRef.current = event.currentTarget;
        setPublishedShareHandoff(null);
        setIsDistributeModalOpen(true);
    };

    const handleCloseDistribution = () => {
        const trigger = distributeTriggerRef.current;
        setIsDistributeModalOpen(false);
        setPublishedShareHandoff(null);
        window.requestAnimationFrame(() => {
            if (trigger?.isConnected) trigger.focus({ preventScroll: true });
        });
    };

    return (
        <div className="layout-main create-editor-page" style={{ background: 'var(--background)', height: 'min(var(--app-viewport-height, 100dvh), 100dvh)', overflow: 'hidden' }}>
            <header className="header create-editor-shell-header" style={{ flexShrink: 0 }}>
                <div className="container header-content create-editor-header" style={{ maxWidth: '100%', padding: '0 2rem' }}>
                    <div className="create-editor-brand" style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                        <BrandLogo compact />
                        <h1 style={{ fontSize: '0.9rem', fontWeight: 850, whiteSpace: 'nowrap' }}>
                            {editId ? '시험 편집' : '새 시험 만들기'}
                        </h1>
                        <button
                            type="button"
                            className="btn btn-secondary create-mobile-header-save"
                            onClick={handleSaveDraftNow}
                            aria-disabled={isDraftSaving}
                        >
                            <Save size={15} />
                            {isDraftSaving ? "저장 중…" : "초안 저장"}
                        </button>
                    </div>
                    <div className="create-editor-actions scroll-custom" role="toolbar" aria-label="출제 도구 모음" style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                        <button
                            type="button"
                            onClick={undo}
                            aria-label="되돌리기 (Ctrl+Z)"
                            title="되돌리기 (Ctrl+Z)"
                            className="btn btn-secondary"
                            style={{ padding: '0.55rem 0.65rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center' }}
                        >
                            <Undo2 size={16} />
                        </button>
                        <button
                            type="button"
                            onClick={redo}
                            aria-label="다시 실행 (Ctrl+Shift+Z)"
                            title="다시 실행 (Ctrl+Shift+Z)"
                            className="btn btn-secondary"
                            style={{ padding: '0.55rem 0.65rem', fontSize: '0.85rem', display: 'flex', alignItems: 'center' }}
                        >
                            <Redo2 size={16} />
                        </button>
                        <input
                            ref={problemPdfInputRef}
                            id="pdf-upload-input"
                            type="file"
                            accept={PDF_ACCEPT}
                            onChange={handleFileChange}
                            className="sr-only"
                            tabIndex={-1}
                            aria-hidden="true"
                        />
                        <input
                            ref={answerKeyPdfInputRef}
                            id="answer-key-pdf-upload-input"
                            type="file"
                            accept={PDF_ACCEPT}
                            onChange={(e) => {
                                handleAnswerKeyPdfFile(e.currentTarget.files?.[0]);
                                e.currentTarget.value = "";
                            }}
                            className="sr-only"
                            tabIndex={-1}
                            aria-hidden="true"
                        />
                        <CreatePdfMenu
                            problemFileName={pdfFile?.name}
                            answerFileName={answerKeyPdf?.name}
                            onChooseProblem={() => {
                                if (problemPdfInputRef.current) activateFilePicker(problemPdfInputRef.current);
                            }}
                            onChooseAnswer={() => {
                                if (answerKeyPdfInputRef.current) activateFilePicker(answerKeyPdfInputRef.current);
                            }}
                        />
                        <div className="create-primary-actions create-primary-actions--desktop">
                            <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ padding: '0.55rem 1rem', fontSize: '0.85rem' }}
                                onClick={handleSaveDraftNow}
                                aria-disabled={isDraftSaving}
                            >
                                <Save size={15} />
                                {isDraftSaving ? "저장 중…" : "초안 저장"}
                            </button>
                            <button
                                type="button"
                                className="btn btn-secondary"
                                style={{ padding: '0.55rem 1rem', fontSize: '0.85rem' }}
                                onClick={handleSaveImage}
                                disabled={isSaving}
                            >
                                {isSaving ? "저장 중..." : "이미지 저장"}
                            </button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                style={{ padding: '0.55rem 1.1rem', fontSize: '0.85rem' }}
                                onClick={handleOpenDistribution}
                                aria-disabled={isDraftSaving}
                            >
                                저장하고 배포하기
                            </button>
                        </div>
                        <TeacherSessionChip compact />
                        <TeacherLogoutButton size="small" />
                        <ThemeToggle size="small" />
                    </div>
                </div>
            </header>

            {isImportModalOpen && isLoadedExamCurrentForEdit(editId, loadedExam) && (
                <AnswerImportModal
                    key={editorDraftSlot}
                    isOpen
                    onClose={() => setIsImportModalOpen(false)}
                    initialFile={answerKeyPdf}
                    examTitle={title}
                    onApply={handleAnswerImport}
                    onUploadAnswerPdf={(file) => {
                        handleAnswerKeyPdfFile(file);
                    }}
                    expectedQuestionCount={questionsCount}
                />
            )}

            {isDistributeModalOpen && isLoadedExamCurrentForEdit(editId, loadedExam) && (
                <DistributeModal
                    key={editorDraftSlot}
                    isOpen
                    onClose={handleCloseDistribution}
                    onSaveAndShare={handleShareConfig}
                    onAssignStudents={saveTeacherIndividualAssignment}
                    onClearStudentAssignment={clearTeacherIndividualAssignment}
                    onLoadStudentAssignment={loadTeacherIndividualAssignment}
                    onLoadInviteMetadata={getTeacherExamEntryInviteMetadata}
                    onRevokeInvite={revokeTeacherExamEntryInvite}
                    inviteRawUrlState={
                        distributionInviteRawUrl?.examId === loadedExam?.id
                            ? distributionInviteRawUrl
                            : null
                    }
                    onInviteRawUrlStateChange={setDistributionInviteRawUrl}
                    retakeAssignmentsEnabled={hasPlanEntitlement(currentPlan, 'retakeAssignments')}
                    onAutoMatchRegions={handleAutoMatchMissingRegions}
                    validationSummary={validationSummary}
                    initialAccessConfig={loadedExam?.accessConfig}
                    initialShareUrl={
                        editId && publishedShareHandoff?.examId === editId
                            ? publishedShareHandoff.shareUrl
                            : undefined
                    }
                    initialShareExpiresAt={
                        editId && publishedShareHandoff?.examId === editId
                            ? publishedShareHandoff.expiresAt
                            : undefined
                    }
                    examId={loadedExam?.id}
                    isExistingExam={Boolean(editId)}
                />
            )}

            {confirmState && (
                <CreateConfirmDialog
                    state={confirmState}
                    onCancel={handleConfirmCancel}
                    onConfirm={handleConfirmAccept}
                    onDismiss={handleConfirmDismiss}
                />
            )}

            <div
                ref={createWorkspaceRef}
                className={`create-workspace mobile-panel-${mobileWorkspacePanel} ${isPreviewCollapsed ? 'is-preview-collapsed' : ''} ${activeResizer ? 'is-resizing' : ''}`}
                style={{ display: 'flex', flex: 1, height: 'calc(var(--app-viewport-height, 100dvh) - 4rem)', overflow: 'hidden' }}
            >
                <div className="create-mobile-panel-nav" role="tablist" aria-label="출제 작업 화면">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mobileWorkspacePanel === 'pdf'}
                        aria-controls="create-pdf-panel"
                        className={mobileWorkspacePanel === 'pdf' ? 'is-active' : ''}
                        onClick={() => setMobileWorkspacePanel('pdf')}
                    >
                        <FileText size={17} aria-hidden="true" />
                        <span>문제지</span>
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mobileWorkspacePanel === 'settings'}
                        aria-controls="create-settings-panel"
                        className={mobileWorkspacePanel === 'settings' ? 'is-active' : ''}
                        onClick={() => setMobileWorkspacePanel('settings')}
                    >
                        <Settings2 size={17} aria-hidden="true" />
                        <span>설정</span>
                    </button>
                    <button
                        type="button"
                        role="tab"
                        aria-selected={mobileWorkspacePanel === 'preview'}
                        aria-controls="create-preview-panel"
                        className={mobileWorkspacePanel === 'preview' ? 'is-active' : ''}
                        onClick={() => {
                            setIsPreviewCollapsed(false);
                            setMobileWorkspacePanel('preview');
                        }}
                    >
                        <Eye size={17} aria-hidden="true" />
                        <span>미리보기</span>
                    </button>
                </div>

                {/* 1. PDF Viewer Area */}
                <div id="create-pdf-panel" className="create-pdf-pane" style={{
                    width: `${pdfWidth}px`,
                    minWidth: isPreviewCollapsed ? `${PDF_PANE_MIN_WIDTH}px` : `${PDF_PANE_EXPANDED_MIN_WIDTH}px`,
                    flex: `0 0 ${pdfWidth}px`,
                    borderRight: '1px solid var(--border)',
                    background: '#222',
                    position: 'relative',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden' // Force contain inside to avoid layout break
                }}>
                    {/* Tab Selection */}
                    {answerKeyPdf && (
                        <div style={{ display: 'flex', background: '#333', padding: '0.5rem', gap: '0.5rem', borderBottom: '1px solid #444', alignItems: 'center' }}>
                            <button
                                onClick={() => setActiveViewTab('problem')}
                                style={{
                                    flex: 1, padding: '0.5rem', borderRadius: '4px', border: 'none',
                                    background: activeViewTab === 'problem' ? '#6366f1' : '#444',
                                    color: 'white', fontSize: '0.85rem', fontWeight: 'bold', cursor: 'pointer', transition: '0.2s',
                                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem'
                                }}
                            >
                                <FileText size={15} />
                                문제지 (PDF)
                            </button>
                            <button
                                onClick={() => setActiveViewTab('answer')}
                                style={{
                                    flex: 1, padding: '0.5rem', borderRadius: '4px', border: 'none',
                                    background: activeViewTab === 'answer' ? '#10b981' : '#444',
                                    color: 'white', fontSize: '0.85rem', fontWeight: 'bold', cursor: 'pointer', transition: '0.2s',
                                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem'
                                }}
                            >
                                <FolderOpen size={15} />
                                참고용 답지
                            </button>
                            <button
                                onClick={() => {
                                    if (answerKeyPdf) window.open(URL.createObjectURL(answerKeyPdf), '_blank');
                                }}
                                style={{
                                    padding: '0.5rem', borderRadius: '4px', border: '1px solid #555',
                                    background: 'transparent', color: '#ccc', fontSize: '0.8rem', cursor: 'pointer',
                                    whiteSpace: 'nowrap'
                                }}
                                title="답지를 새 웹 브라우저 탭에서 엽니다"
                            >
                                새 탭 열기
                            </button>
                        </div>
                    )}

                    {answerKeyPdf && activeViewTab === "answer" && <div style={{
                        display: "flex", alignItems: "center", flexWrap: "wrap", justifyContent: "space-between",
                        gap: ".4rem", padding: ".35rem .75rem", background: "var(--surface)", fontSize: ".84rem",
                    }}>
                        <span role="status">{answerDetection}</span>
                        <button type="button" className="btn btn-secondary" disabled={!initialDefaultsReady}
                            onClick={() => setIsImportModalOpen(true)}>정답 검토 및 적용</button>
                    </div>}
                    <div style={{ flex: 1, position: 'relative' }}>
                        {activePdfFile ? (
                            <PDFViewer
                                file={activePdfFile}
                                onLoadSuccess={handleActivePdfLoadSuccess}
                                onPageClick={activeViewTab === 'problem' ? handlePdfPageClick : undefined}
                                onFileDrop={activeViewTab === 'problem' ? handleFileDrop : handleAnswerKeyPdfFile}
                                markers={activeViewTab === 'problem'
                                    ? problemPdfMarkers
                                    : []}
                            />
                        ) : (
                            <CreatePdfUploadPlaceholder
                                onFileSelect={activeViewTab === 'problem' ? handleFileDrop : handleAnswerKeyPdfFile}
                                onInvalidFile={() => toast.error("PDF 업로드 실패", "PDF 파일만 등록할 수 있습니다.")}
                                title={activeViewTab === 'problem' ? "문제지 PDF 업로드" : "답지 PDF 업로드"}
                                ariaLabel={activeViewTab === 'problem' ? "문제지 PDF 업로드" : "답지 PDF 업로드"}
                                kindLabel={activeViewTab === 'problem' ? "문제지 PDF" : "참고용 답지 PDF"}
                            />
                        )}
                    </div>
                </div>

                <span id="create-panel-resize-help" className="sr-only">
                    좌우 방향키로 20픽셀, Shift와 함께 50픽셀씩 조절합니다. Home 키로 기본 너비를 복원합니다.
                </span>
                {/* Resizer 1 */}
                <div
                    className={`create-resizer ${activeResizer === 'pdf' ? 'is-active' : ''}`}
                    style={{ width: '6px', background: 'var(--border)', cursor: 'col-resize', position: 'relative', zIndex: 10 }}
                    onPointerDown={(e) => beginPanelDrag(e, 'pdf', pdfWidth, applyPdfWidth)}
                    onDoubleClick={() => applyPdfWidth(PDF_PANE_DEFAULT_WIDTH)}
                    role="separator"
                    tabIndex={0}
                    aria-label="PDF 영역 너비"
                    aria-controls="create-pdf-panel"
                    aria-valuemin={isPreviewCollapsed ? PDF_PANE_MIN_WIDTH : PDF_PANE_EXPANDED_MIN_WIDTH}
                    aria-valuemax={Math.round(Math.max(pdfWidth, measuredWorkspaceWidth - (isPreviewCollapsed ? SETTINGS_SIDEBAR_MIN_WIDTH : sidebarWidth) - (isPreviewCollapsed ? PREVIEW_RAIL_WIDTH : PREVIEW_PANE_MIN_WIDTH) - DESKTOP_RESIZER_TOTAL_WIDTH))}
                    aria-describedby="create-panel-resize-help"
                    aria-valuenow={Math.round(pdfWidth)}
                    aria-valuetext={`${Math.round(pdfWidth)}픽셀`}
                    onKeyDown={(event) => resizePanelWithKeyboard(event, pdfWidth, PDF_PANE_DEFAULT_WIDTH, applyPdfWidth)}
                    aria-orientation="vertical"
                    title="좌우 방향키로 20px 조절 · Shift와 함께 50px · Home 또는 더블클릭으로 기본 크기"
                >
                    <div style={{ width: '2px', height: '20px', background: '#aaa', position: 'absolute', top: '50%', left: '2px', transform: 'translateY(-50%)', borderRadius: '2px' }} />
                </div>

                {/* 2. Settings Sidebar */}
                <aside id="create-settings-panel" ref={settingsSidebarRef} className="glass-panel scroll-custom create-settings-sidebar" style={{
                    width: `${sidebarWidth}px`,
                    minWidth: `${SETTINGS_SIDEBAR_MIN_WIDTH}px`,
                    flex: isPreviewCollapsed ? `1 1 ${sidebarWidth}px` : `0 0 ${sidebarWidth}px`,
                    padding: '1.5rem',
                    overflowY: 'auto',
                    background: 'var(--surface)',
                    borderRight: '1px solid var(--border)',
                    borderRadius: 0
                }}>
                    <div className="create-settings-sticky-summary">
                        <div style={{ minWidth: 0 }}>
                            <h2 style={{ fontSize: '1.08rem', marginBottom: '0.18rem', fontWeight: 900, lineHeight: 1.2 }}>
                                설정
                            </h2>
                            <div style={{ fontSize: '0.72rem', color: 'var(--muted)', fontWeight: 700 }}>
                                {editId ? '시험 편집' : '새 시험'} · {questionsCount}문항 · {defaultChoices}지선다
                            </div>
                        </div>
                        <div className="create-settings-toolbar">
                            <details className="create-settings-view-options">
                                <summary>
                                    <Settings2 size={14} aria-hidden="true" />
                                    보기 옵션
                                    <ChevronDown size={13} aria-hidden="true" />
                                </summary>
                                <div className="create-settings-view-options-menu">
                                    <div className="create-settings-zoom-group" role="group" aria-label="설정 내용 배율">
                                        <button
                                            type="button"
                                            className="create-settings-tool-button"
                                            onClick={() => adjustSettingsZoom(-SETTINGS_ZOOM_STEP)}
                                            disabled={settingsZoom <= SETTINGS_ZOOM_MIN}
                                            aria-label="설정 내용 축소"
                                            title="설정 내용 축소"
                                        >
                                            <ZoomOut size={14} />
                                        </button>
                                        <span className="create-settings-zoom-value">{Math.round(settingsZoom * 100)}%</span>
                                        <button
                                            type="button"
                                            className="create-settings-tool-button"
                                            onClick={() => adjustSettingsZoom(SETTINGS_ZOOM_STEP)}
                                            disabled={settingsZoom >= SETTINGS_ZOOM_MAX}
                                            aria-label="설정 내용 확대"
                                            title="설정 내용 확대"
                                        >
                                            <ZoomIn size={14} />
                                        </button>
                                    </div>
                                    <button
                                        type="button"
                                        className="create-settings-tool-button"
                                        onClick={scrollSettingsToTop}
                                        aria-label="설정 맨 위로 이동"
                                        title="설정 맨 위로 이동"
                                    >
                                        <ArrowUpToLine size={14} />
                                    </button>
                                    <button
                                        type="button"
                                        className="create-settings-tool-button"
                                        onClick={toggleComfortSidebarWidth}
                                        aria-label={sidebarWidth >= SETTINGS_SIDEBAR_COMFORT_WIDTH - 24 ? "설정 패널 기본 폭" : "설정 패널 넓게 보기"}
                                        title={sidebarWidth >= SETTINGS_SIDEBAR_COMFORT_WIDTH - 24 ? "설정 패널 기본 폭" : "설정 패널 넓게 보기"}
                                    >
                                        {sidebarWidth >= SETTINGS_SIDEBAR_COMFORT_WIDTH - 24 ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                                    </button>
                                </div>
                            </details>
                            <span
                                className={`create-publish-chip ${serviceReadiness.canOpenDistribution && validationSummary.warnings.length === 0 ? 'is-ready' : 'needs-work'}`}
                                title={serviceReadiness.detail}
                            >
                                {validationSummary.warnings.length > 0 ? '경고 확인' : serviceReadiness.canOpenDistribution ? '배포 가능' : '확인 필요'}
                            </span>
                        </div>
                    </div>

                    <div className="create-settings-content" style={{ zoom: settingsZoom } as CSSProperties & { zoom: number }}>
                    <div style={{ marginBottom: '1.5rem' }}>
                        {answerKeyPdf && (
                            <div style={{ marginBottom: '1rem', padding: '0.8rem', background: 'color-mix(in srgb, var(--success) 10%, var(--surface))', borderRadius: 'var(--radius-md)', border: '1px solid color-mix(in srgb, var(--success) 28%, var(--border))', fontSize: '0.85rem' }}>
                                <div style={{ color: 'var(--text-success)', fontWeight: 700, marginBottom: '0.2rem' }}>✓ 참고용 답지 등록됨</div>
                                <div style={{ color: 'var(--text-success)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: 0.85 }}>{answerKeyPdf.name}</div>
                                <button type="button" className="btn btn-secondary" disabled={!initialDefaultsReady}
                                    style={{ marginTop: ".5rem", fontSize: ".8rem", whiteSpace: "normal" }}
                                    onClick={() => setIsImportModalOpen(true)}>{answerDetection} · 검토</button>
                                <button
                                    onClick={() => window.open(URL.createObjectURL(answerKeyPdf), '_blank')}
                                    style={{ marginTop: '0.4rem', color: 'var(--text-success)', textDecoration: 'underline', background: 'none', border: 'none', padding: 0, cursor: 'pointer', fontSize: '0.75rem' }}
                                >
                                    파일 보기
                                </button>
                            </div>
                        )}

                        {hasValidationIssues && <div className="create-design-check-compact" role="status" aria-label="시험 설계 확인 필요">
                            <div className="create-design-check-top">
                                <div className="create-design-check-title">
                                    <span>설계 체크</span>
                                </div>
                                <span
                                    className={`create-design-check-pill ${designSummary.answered === questionsCount ? 'is-ready' : 'needs-work'}`}
                                >
                                    {designSummary.answered}/{questionsCount} 정답
                                </span>
                            </div>

                            <div className="create-design-metrics-mini">
                                {[
                                    { label: '개념', value: `${designSummary.conceptTagged}/${questionsCount}`, anchor: 'create-label-batch-anchor', hint: '라벨 일괄 적용으로 이동' },
                                    { label: 'PDF', value: `${designSummary.pdfLinked}/${questionsCount}`, anchor: 'create-region-calibration-anchor', hint: '문항 영역 보정으로 이동' },
                                    { label: '필기', value: `${designSummary.pdfRegionLinked}/${questionsCount}`, anchor: 'create-region-calibration-anchor', hint: '문항 영역 보정으로 이동' },
                                    { label: '지문', value: `${designSummary.passageGroupCount}묶음`, anchor: 'create-region-calibration-anchor', hint: '공통 지문 연결 영역 확인' },
                                ].map(item => (
                                    <button
                                        key={item.label}
                                        type="button"
                                        className="create-design-metric-mini"
                                        onClick={() => scrollSettingsToAnchor(item.anchor)}
                                        title={item.hint}
                                        aria-label={`${item.label} ${item.value} · ${item.hint}`}
                                    >
                                        <span>{item.label}</span>
                                        <strong>{item.value}</strong>
                                    </button>
                                ))}
                            </div>

                            <div
                                className="create-readiness-line"
                                style={{
                                    '--readiness-color': serviceReadinessTone.color,
                                    '--readiness-accent': serviceReadinessTone.accent,
                                    '--readiness-bg': serviceReadinessTone.background,
                                    '--readiness-border': serviceReadinessTone.border,
                                } as CSSProperties}
                                title={serviceReadiness.detail}
                            >
                                <span className="create-readiness-dot" />
                                <strong>운영 점검</strong>
                                <span>{serviceReadiness.label}</span>
                                <em>{serviceReadiness.detail}</em>
                            </div>

                            <div className="create-readiness-mini-list">
                                {compactReadinessItems.map(item => {
                                    const tone = readinessTone(item.status);
                                    return (
                                        <div
                                            key={item.key}
                                            className="create-readiness-mini-item"
                                            title={item.message}
                                            style={{
                                                '--readiness-item-color': tone.accent,
                                            } as CSSProperties}
                                        >
                                            <span>{item.label}</span>
                                            <strong>{item.value}</strong>
                                        </div>
                                    );
                                })}
                            </div>

                            {designSummary.totalExpectedMin > 0 && (
                                <div className="create-design-check-note">
                                    예상 풀이시간 약 {designSummary.totalExpectedMin}분
                                </div>
                            )}

                            <div
                                className={`create-validation-line ${hasValidationIssues ? 'needs-work' : 'is-ready'}`}
                                title={validationTooltip}
                            >
                                <div>
                                    <strong>{validationSummary.warnings.length > 0 ? '경고 확인' : validationSummary.isPublishable ? '배포 가능' : '수정 필요'}</strong>
                                    <span>{validationSummary.errors.length} 오류 · {validationSummary.warnings.length} 경고</span>
                                </div>
                            </div>
                        </div>}

                        <div className="create-section-label">
                            <span className="step">1</span>시험 기본
                        </div>
                        <p style={{ fontSize: 'var(--type-caption)', color: 'var(--muted)', lineHeight: 1.5, marginBottom: '0.75rem' }}>PDF 없이 OMR부터 만들 수 있습니다. 제목·문항 수를 확인한 뒤 정답을 입력하세요. 라벨·필기 영역은 나중에 보강해도 됩니다.</p>
                        <label htmlFor="create-exam-title" style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.9rem', fontWeight: 500 }}>시험 제목</label>
                        <input
                            id="create-exam-title"
                            type="text"
                            aria-label="시험 제목"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            className="input-field"
                            style={{ width: '100%', padding: '0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--background)' }}
                        />
                    </div>

                    <ExamSetupPanel key={editorDraftSlot}
                        totalScore={questions.reduce((sum, question) => sum + (question.score || 0), 0)}
                        targetTotalScore={targetTotalScore} onTargetTotalScore={setTargetTotalScore}
                        pdfPageRange={pdfPageRange} onPdfPageRange={value => { setPdfPageRange(value); setMappingWarning(""); }}
                        mappingWarning={mappingWarning} mappingBusy={isDetectingLocation}
                        onPreset={requestSetupPreset} onMixedPoints={requestMixedPoints}
                    />

                    <div className="create-compact-control-row" style={{ marginBottom: '0.75rem' }}>
                        <div className="create-compact-control-label">
                            <span>문항 수</span>
                        </div>
                        <div style={{ minWidth: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 4.25rem', gap: '0.35rem' }}>
                            <div
                                className="create-count-buttons"
                                style={{ gridTemplateColumns: 'repeat(6, minmax(0, 2.15rem))', gap: '0.25rem', justifyContent: 'start', alignSelf: 'center' }}
                            >
                                {[20, 25, 30, 40, 45, 50].map(count => (
                                    <button
                                        key={count}
                                        type="button"
                                        className={`btn ${questionsCount === count ? 'btn-primary' : 'btn-secondary'}`}
                                        style={{ minWidth: 0, minHeight: 34, padding: '0.28rem 0.12rem', fontSize: '0.72rem' }}
                                        disabled={!initialDefaultsReady}
                                        onClick={() => {
                                            setQuestionCountNotice("");
                                            setQuestionCountInput(String(count));
                                            handleQuestionCountChange(count);
                                        }}
                                    >
                                        {count}
                                    </button>
                                ))}
                            </div>
                            <input
                                type="number"
                                min={MIN_QUESTION_COUNT}
                                max={MAX_QUESTION_COUNT}
                                step={1}
                                inputMode="numeric"
                                aria-label="문항 수 직접 입력"
                                aria-describedby={showQuestionCountNotice ? "question-count-notice" : undefined}
                                title={`${MIN_QUESTION_COUNT}~${MAX_QUESTION_COUNT}문항 직접 입력`}
                                value={questionCountInput}
                                disabled={!initialDefaultsReady}
                                onChange={event => {
                                    setQuestionCountNotice("");
                                    setQuestionCountInput(event.target.value);
                                }}
                                onBlur={commitQuestionCountInput}
                                onKeyDown={event => {
                                    if (event.key !== 'Enter') return;
                                    event.preventDefault();
                                    commitQuestionCountInput();
                                }}
                                className="input-field"
                                style={{ width: '100%', minWidth: 0, minHeight: 44, padding: '0.42rem 0.35rem', textAlign: 'center', fontWeight: 850 }}
                            />
                        </div>
                        {showQuestionCountNotice && (
                            <p
                                id="question-count-notice"
                                role="status"
                                style={{ gridColumn: '1 / -1', margin: 0, fontSize: 'var(--type-caption)', color: 'var(--text-warning)', wordBreak: 'keep-all' }}
                            >
                                {questionCountNotice}
                            </p>
                        )}
                    </div>

                    <div className="create-compact-control-row" style={{ marginBottom: '0.9rem' }}>
                        <div className="create-compact-control-label">
                            <span>선택지 수</span>
                        </div>
                        <div className="create-choice-buttons">
                            <button
                                className={`btn ${defaultChoices === 5 ? 'btn-primary' : 'btn-secondary'}`}
                                style={{ padding: '0.5rem 0.35rem' }}
                                disabled={!initialDefaultsReady}
                                onClick={() => handleDefaultChoicesChange(5)}
                            >
                                5지선다
                            </button>
                            <button
                                className={`btn ${defaultChoices === 4 ? 'btn-primary' : 'btn-secondary'}`}
                                style={{ padding: '0.5rem 0.35rem' }}
                                disabled={!initialDefaultsReady}
                                onClick={() => handleDefaultChoicesChange(4)}
                            >
                                4지선다
                            </button>
                        </div>
                    </div>

                    <ExamContentAnalysisPanel
                        file={pdfFile}
                        questions={questions}
                        enabled={hasPlanEntitlement(currentPlan, 'advancedAnalytics')}
                        onDiscardDraftAnalysis={() => setQuestions(current => discardDraftExamContentAnalysis(current))}
                        onApply={rows => {
                            setQuestions(current => applyReviewedExamContentAnalysis(current, rows));
                        }}
                    />

                    <div style={{ marginBottom: '1.2rem' }}>
                        <div className="create-action-row">
                            <button
                                className="btn btn-secondary"
                                aria-label="정답 인식 마법사 열기"
                                title="정답 인식 마법사 (답지 추출)"
                                style={{ border: '1px dashed var(--primary)', color: 'var(--primary)', background: 'color-mix(in srgb, var(--primary) 5%, var(--surface))' }}
                                onClick={() => setIsImportModalOpen(true)}
                                disabled={!initialDefaultsReady}
                            >
                                <BrainCircuit size={17} />
                                <span>정답 인식</span>
                            </button>

                            <button
                                className="btn btn-secondary"
                                aria-label={isDetectingLocation ? "PDF 문제 위치 찾는 중" : "PDF 문제 위치 자동 매칭"}
                                title="PDF 문제 위치 자동 매칭"
                                style={{ border: '1px solid #0f766e', color: '#0f766e', background: 'rgba(15, 118, 110, 0.06)' }}
                                onClick={handleAutoDetectLocations}
                                disabled={isDetectingLocation || !pdfFile}
                            >
                                {isDetectingLocation ? <Loader2 size={17} className="animate-spin" /> : <Crosshair size={17} />}
                                <span>{isDetectingLocation ? "위치 찾는 중" : "PDF 위치 매칭"}</span>
                            </button>
                        </div>

                        {pdfFile && <CsatImportPanel problem={pdfFile} answerKey={answerKeyPdf}
                            disabled={!initialDefaultsReady || isDetectingLocation}
                            onReady={result => setConfirmState({
                                kind: "setup", title: result.title,
                                body: `${result.pageCount}쪽 · ${result.questions.length}문항의 위치를 찾았습니다. ${answerKeyPdf ? `정답과 배점 ${result.total}점도 적용합니다.` : "정답과 배점은 직접 입력해야 합니다."} 현재 편집 중인 문제지와 문항 설정 전체(정답·태그·하위 질문 포함)를 교체할까요?`,
                                apply: async () => {
                                    if (problemPdfFileRef.current !== pdfFile || answerKeyPdfFileRef.current !== answerKeyPdf) return;
                                    if (!await handleProblemPdfFile(result.file)) return;
                                    setMappingWarning("");
                                    setQuestionsCount(result.questions.length);
                                    setQuestions(result.questions);
                                    setDefaultChoices(5);
                                    setTargetTotalScore(result.total);
                                    setFastAnswer("");
                                    setSelectedQuestionId(null);
                                    setTitle(result.title);
                                },
                            })} />}
                        {isDetectingLocation && (
                            <div className="create-auto-detect-notice" role="status" aria-live="polite">
                                <div>
                                    <strong>PDF 위치를 찾는 중</strong>
                                    <span>큰 문제지는 최대 90초까지 걸릴 수 있습니다.</span>
                                </div>
                                <button
                                    type="button"
                                    className="btn btn-secondary"
                                    onClick={() => handleStopAutoDetectLocations()}
                                >
                                    중단
                                </button>
                            </div>
                        )}

                        <div id="create-region-calibration-anchor" style={{ marginBottom: '1rem', padding: '0.85rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--background)', scrollMarginTop: '96px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.65rem' }}>
                                <div>
                                    <div style={{ fontSize: '0.84rem', fontWeight: 900, color: 'var(--foreground)' }}>문항 영역 보정</div>
                                    <div style={{ fontSize: '0.72rem', color: 'var(--muted)', marginTop: '2px', lineHeight: 1.45 }}>
                                        필기 수집과 문항 DB용 영역입니다.
                                    </div>
                                </div>
                                <span
                                    className={`create-region-count-text ${designSummary.pdfRegionLinked === questionsCount ? 'is-ready' : 'needs-work'}`}
                                >
                                    {designSummary.pdfRegionLinked}/{questionsCount}
                                </span>
                            </div>

                            {designSummary.passageGroupCount > 0 && (
                                <div className="create-auto-detect-notice" role="status" style={{ marginBottom: '0.65rem' }}>
                                    <div>
                                        <strong>공통 지문 {designSummary.passageGroupCount}묶음 연결</strong>
                                        <span>{designSummary.passageQuestionLinked}개 문항이 청록색 지문 영역을 함께 참조합니다.</span>
                                    </div>
                                </div>
                            )}

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.45rem' }}>
                                <button
                                    type="button"
                                    className="btn btn-secondary"
                                    onClick={handleReinferQuestionRegions}
                                    disabled={designSummary.pdfLinked === 0}
                                    style={{ padding: '0.48rem 0.55rem', fontSize: '0.76rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem' }}
                                    title="현재 찍힌 문항 위치를 기준으로 영역을 다시 계산합니다"
                                >
                                    <RefreshCw size={14} />
                                    다시 계산
                                </button>
                                <button
                                    type="button"
                                    className="btn btn-secondary"
                                    onClick={handleClearAllPdfRegions}
                                    disabled={designSummary.pdfRegionLinked === 0}
                                    style={{ padding: '0.48rem 0.55rem', fontSize: '0.76rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem' }}
                                    title="문항 위치는 유지하고 추론된 영역만 지웁니다"
                                >
                                    <Unlink size={14} />
                                    영역 초기화
                                </button>
                            </div>
                        </div>

                        <div className="create-section-label">
                            <span className="step">2</span>정답 · 라벨 입력
                            <span className="hint">{designSummary.answered}/{questionsCount} 정답</span>
                        </div>
                        <div style={{ marginBottom: '1rem' }}>
                            <label htmlFor="create-fast-answers" style={{ display: 'block', marginBottom: '0.4rem', fontSize: '0.9rem', fontWeight: 600, color: 'var(--primary)' }}>
                                빠른 정답 입력 (연속 입력)
                            </label>
                            {questions.length === 30 && <button type="button" className="btn btn-secondary"
                                onClick={() => {
                                    setQuestions(previous => previous.map(q => isCsatNumeric(q.number)
                                        ? { ...q, answerType: "numeric" } : q));
                                    setFastAnswer("");
                                }}>수능 수학 16~22 · 29~30번 단답형 적용</button>}
                            <input
                                id="create-fast-answers"
                                type="text"
                                aria-label="빠른 정답 입력"
                                aria-invalid={Boolean(fastAnswerError)}
                                aria-describedby={`create-fast-answer-help${fastAnswerError ? ' create-fast-answer-error' : ''}`}
                                placeholder={hasNumeric ? "문항별로 공백을 넣으세요" : defaultChoices === 4 ? "예: 3124..." : "예: 31251..."}
                                value={fastAnswer}
                                disabled={!initialDefaultsReady}
                                onChange={handleFastAnswerChange}
                                className="input-field code-entry-input"
                                style={{ width: '100%', padding: '0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--background)', fontSize: '1rem', letterSpacing: '2px' }}
                            />
                            <p id="create-fast-answer-help" style={{ fontSize: 'var(--type-caption)', color: 'var(--muted)', lineHeight: 1.5, marginTop: '0.4rem' }}>
                                {hasNumeric ? "문항마다 공백 또는 쉼표로 구분하세요. 단답형은 1~999, 빈 문항은 0 또는 -입니다." : "1번부터 순서대로 바로 적용됩니다. 빈 문항은 0 또는 -를 넣으세요. 예: 12-45는 3번을 비웁니다. 공백·쉼표·줄바꿈도 사용할 수 있습니다."}
                            </p>
                            {fastAnswerError && <p id="create-fast-answer-error" role="alert" style={{ fontSize: 'var(--type-label)', color: 'var(--error)', lineHeight: 1.5, marginTop: '0.4rem' }}>{fastAnswerError}</p>}
                            <div style={{ fontSize: '0.75rem', color: 'var(--muted)', marginTop: '0.3rem' }}>
                                {hasNumeric ? "1번부터 순서대로 바로 적용됩니다." : `1~${defaultChoices}의 숫자를 입력하면 문항 순서대로 정답이 즉시 반영됩니다.`}
                            </div>
                        </div>

                        <div className="create-question-quick-card">
                            <div className="create-question-quick-header">
                                <div>
                                    <div className="create-question-quick-title">문항 빠른 세팅</div>
                                    <div className="create-question-quick-subtitle">
                                        {selectedQuestion
                                            ? `${selectedQuestion.number}번 · ${selectedAnswerStatus} · ${selectedQuestion.label || selectedQuestion.tags?.concept || "라벨 없음"}`
                                            : "OMR에서 문항을 선택하면 바로 답안과 라벨을 조정합니다."}
                                    </div>
                                </div>
                                <span className="create-question-quick-badge">
                                    {selectedQuestion ? `${selectedQuestion.number}번` : "미선택"}
                                </span>
                            </div>

                            {selectedQuestion ? (
                                <div className="create-question-quick-body">
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem' }}>이 문항 답안 형식
                                        <select aria-label="선택 문항 보기 수" className="input-field" value={selectedQuestion.answerType ?? selectedQuestionChoiceCount} onChange={event => changeSelectedChoices(event.target.value === "numeric" ? "numeric" : Number(event.target.value) as 4 | 5)}>
                                            <option value={4}>4지선다</option><option value={5}>5지선다</option>
                                            <option value="numeric">단답형 (1~999)</option>
                                        </select>
                                    </label>
                                    <div className="create-question-quick-row" aria-label="선택 문항 정답">
                                        <span>답안</span>
                                        <div className="create-question-answer-buttons">
                                            {selectedQuestion?.answerType === "numeric" ? <NumericAnswer number={selectedQuestion.number} value={selectedQuestion.answer} onChange={setAnswer} /> : Array.from({ length: selectedQuestionChoiceCount }, (_, i) => i + 1).map(num => (
                                                <button
                                                    key={num}
                                                    type="button"
                                                    className={selectedQuestion.answer === num ? "is-active" : ""}
                                                    onClick={() => setAnswer(num)}
                                                    aria-pressed={selectedQuestion.answer === num}
                                                >
                                                    {num}
                                                </button>
                                            ))}
                                        </div>
                                    </div>

                                    <div className="create-question-quick-row" aria-label="선택 문항 배점">
                                        <span>배점</span>
                                        <div className="create-question-score-buttons">
                                            {[2, 3, 4, 5].map(pts => (
                                                <button
                                                    key={pts}
                                                    type="button"
                                                    className={selectedQuestion.score === pts ? "is-active" : ""}
                                                    onClick={() => setScore(pts)}
                                                    aria-pressed={selectedQuestion.score === pts}
                                                >
                                                    {pts}
                                                </button>
                                            ))}
                                            <input
                                                type="number"
                                                min="0"
                                                step="0.5"
                                                aria-label="선택 문항 직접 배점"
                                                value={selectedQuestion.score || ""}
                                                onChange={(e) => {
                                                    const val = parseFloat(e.target.value);
                                                    if (!Number.isNaN(val)) setScore(val);
                                                }}
                                            />
                                        </div>
                                    </div>

                                    <div className="create-question-quick-row" aria-label="선택 문항 라벨">
                                        <span>라벨</span>
                                        <div className="create-question-label-buttons">
                                            {knownLabelCandidates.slice(0, 8).map(candidate => (
                                                <button
                                                    key={candidate.label}
                                                    type="button"
                                                    className={selectedQuestion.label === candidate.label ? "is-active" : ""}
                                                    onClick={() => toggleLabel(candidate.label)}
                                                    aria-pressed={selectedQuestion.label === candidate.label}
                                                    title={`${candidate.label} · ${labelCandidateSourceLabel(candidate.source)} 후보`}
                                                >
                                                    {candidate.label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <div className="create-question-quick-empty">
                                    우측 OMR 문항을 누르면 답안·배점·라벨을 여기서 바로 바꿀 수 있습니다.
                                </div>
                            )}
                        </div>

                        <div id="create-label-batch-anchor" className="create-label-batch-card" style={{ scrollMarginTop: '96px' }}>
                            <div className="create-label-batch-header">
                                <div>
                                    <div className="create-label-batch-title">문항 라벨 일괄 적용</div>
                                    <div className="create-label-batch-subtitle">
                                        {labelBatch.start}~{labelBatch.end}번 · {designSummary.conceptTagged}/{questionsCount} 라벨
                                    </div>
                                </div>
                                <span className="create-label-batch-count">{knownLabels.length}개 후보</span>
                            </div>

                            <div className="create-label-memory-strip" aria-label="최근 라벨 기억 상태">
                                <span>{labelSettingsScopeLabel} · 최근 {labelSettings.recentLabels.length}개</span>
                                <div className="create-label-memory-actions">
                                    <button type="button" onClick={rememberCurrentLabelSetup} title="현재 라벨 구성을 다음에도 사용">
                                        <Save size={13} />
                                        기억
                                    </button>
                                    {labelSettings.hiddenLabels.length > 0 && (
                                        <button type="button" onClick={restoreHiddenLabelPresets} title="숨긴 라벨 후보 복구">
                                            <RotateCcw size={13} />
                                            복구
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div className="create-label-batch-range">
                                <label>
                                    시작
                                    <input
                                        type="number"
                                        min={1}
                                        max={questionsCount}
                                        value={labelBatch.start}
                                        onChange={(e) => setLabelBatchRange(parseInt(e.target.value, 10), labelBatch.end)}
                                    />
                                </label>
                                <label>
                                    끝
                                    <input
                                        type="number"
                                        min={1}
                                        max={questionsCount}
                                        value={labelBatch.end}
                                        onChange={(e) => setLabelBatchRange(labelBatch.start, parseInt(e.target.value, 10))}
                                    />
                                </label>
                            </div>

                            <input
                                type="text"
                                value={labelBatch.label}
                                onChange={(e) => setLabelBatch(prev => ({ ...prev, label: e.target.value }))}
                                placeholder="유형/라벨 예: 독해, 어법, 빈칸"
                                className="input-field create-label-batch-input"
                            />

                            <div className="create-label-batch-presets" aria-label="라벨 후보">
                                {knownLabelCandidates.map((candidate: QuestionLabelCandidate) => (
                                    <span
                                        key={candidate.label}
                                        className={`create-label-candidate-chip is-${candidate.source} ${candidate.source === "current" ? "has-no-hide" : ""}`}
                                    >
                                        <button
                                            type="button"
                                            className={`create-label-candidate-main ${labelBatch.label === candidate.label ? "is-active" : ""}`}
                                            onClick={() => setLabelBatch(prev => ({ ...prev, label: candidate.label }))}
                                            title={`${candidate.label} · ${labelCandidateSourceLabel(candidate.source)} 후보`}
                                        >
                                            <span>{candidate.label}</span>
                                            <small>{labelCandidateSourceLabel(candidate.source)}</small>
                                        </button>
                                        {candidate.source !== "current" && (
                                            <button
                                                type="button"
                                                className="create-label-candidate-hide"
                                                onClick={() => hideLabelPreset(candidate.label)}
                                                aria-label={`${candidate.label} 후보 숨김`}
                                                title={`${candidate.label} 후보 숨김`}
                                            >
                                                <X size={12} />
                                            </button>
                                        )}
                                    </span>
                                ))}
                            </div>

                            <div className="create-label-batch-grid">
                                <datalist id="create-label-unit-options">
                                    {recentUnitOptions.map(unit => (
                                        <option key={unit} value={unit} />
                                    ))}
                                </datalist>
                                <datalist id="create-label-concept-options">
                                    {recentConceptOptions.map(concept => (
                                        <option key={concept} value={concept} />
                                    ))}
                                </datalist>
                                <input
                                    type="text"
                                    value={labelBatch.unit}
                                    onChange={(e) => setLabelBatch(prev => ({ ...prev, unit: e.target.value }))}
                                    placeholder="단원"
                                    className="input-field"
                                    list={recentUnitOptions.length > 0 ? "create-label-unit-options" : undefined}
                                />
                                <input
                                    type="text"
                                    value={labelBatch.concept}
                                    onChange={(e) => setLabelBatch(prev => ({ ...prev, concept: e.target.value }))}
                                    placeholder="세부 개념"
                                    className="input-field"
                                    list={recentConceptOptions.length > 0 ? "create-label-concept-options" : undefined}
                                />
                            </div>

                            <div className="create-label-batch-difficulty" aria-label="난이도 일괄 설정">
                                {DIFFICULTY_OPTIONS.map(option => (
                                    <button
                                        key={option.value}
                                        type="button"
                                        className={labelBatch.difficulty === option.value ? "is-active" : ""}
                                        onClick={() => setLabelBatch(prev => ({
                                            ...prev,
                                            difficulty: prev.difficulty === option.value ? "" : option.value,
                                        }))}
                                        style={{ '--label-tone': option.tone } as React.CSSProperties}
                                    >
                                        {option.label}
                                    </button>
                                ))}
                            </div>

                            <div className="create-label-batch-actions">
                                <button type="button" className="btn btn-secondary" onClick={setSelectedQuestionAsLabelRange}>
                                    선택 기준
                                </button>
                                <button type="button" className="btn btn-secondary" onClick={() => setLabelBatchRange(1, questionsCount)}>
                                    전체
                                </button>
                                <button type="button" className="btn btn-secondary" onClick={() => applyBatchLabels(true)}>
                                    빈 라벨 채우기
                                </button>
                                <button type="button" className="btn btn-primary" onClick={() => applyBatchLabels(false)}>
                                    범위 적용
                                </button>
                            </div>
                        </div>
                    </div>

                    {/* Selected Question Detail Editor */}
                    <div style={{ marginBottom: '1.5rem', padding: '1rem', background: 'rgba(99, 102, 241, 0.05)', borderRadius: 'var(--radius-md)', border: '1px solid rgba(99, 102, 241, 0.2)' }}>
                        <h3 style={{ fontSize: '0.95rem', fontWeight: 600, marginBottom: '0.5rem', color: 'var(--primary)' }}>
                            {selectedQuestionId ? `문항 #${selectedQuestionId} 편집` : '문항을 선택하세요'}
                        </h3>

                        {selectedQuestionId ? (
                            <div className="animate-fade-in">
                                {/* Answer Setting */}
                                <div style={{ marginBottom: '1rem' }}>
                                    <label style={{ display: 'block', marginBottom: '0.3rem', fontSize: '0.85rem' }}>정답 설정</label>
                                    <div style={{ display: 'flex', gap: '0.5rem' }}>
                                        {selectedQuestion?.answerType === "numeric" ? <NumericAnswer number={selectedQuestion.number} value={selectedQuestion.answer} onChange={setAnswer} /> : Array.from({ length: selectedQuestionChoiceCount }, (_, i) => i + 1).map(num => {
                                            const currentQ = questions.find(q => q.id === selectedQuestionId);
                                            const isSelected = currentQ?.answer === num;
                                            return (
                                                <button
                                                    key={num}
                                                    onClick={() => setAnswer(num)}
                                                    style={{
                                                        width: '30px', height: '30px',
                                                        borderRadius: '50%',
                                                        border: isSelected ? 'none' : '1px solid var(--border)',
                                                        background: isSelected ? 'var(--primary)' : 'var(--surface)',
                                                        color: isSelected ? 'white' : 'var(--foreground)',
                                                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                        fontSize: '0.85rem', fontWeight: 700,
                                                        transition: 'all 0.2s',
                                                        cursor: 'pointer',
                                                        flexShrink: 0,
                                                    }}
                                                >
                                                    {num}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Score Setting */}
                                <div style={{ marginBottom: '1rem' }}>
                                    <label style={{ display: 'block', marginBottom: '0.3rem', fontSize: '0.85rem' }}>배점 (점수)</label>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem', alignItems: 'center' }}>
                                        {[2, 3, 4, 5].map(pts => {
                                            const currentQ = questions.find(q => q.id === selectedQuestionId);
                                            const isSelected = currentQ?.score === pts;
                                            return (
                                                <button
                                                    key={pts}
                                                    onClick={() => setScore(pts)}
                                                    style={{
                                                        padding: '4px 10px',
                                                        borderRadius: '12px',
                                                        border: isSelected ? '1px solid var(--primary)' : '1px solid var(--border)',
                                                        background: isSelected ? 'rgba(99, 102, 241, 0.1)' : 'var(--surface)',
                                                        color: isSelected ? 'var(--primary)' : 'var(--muted)',
                                                        fontSize: '0.8rem', fontWeight: 700,
                                                        transition: 'all 0.2s',
                                                        cursor: 'pointer',
                                                        whiteSpace: 'nowrap',
                                                        flexShrink: 0,
                                                    }}
                                                >
                                                    {pts}점
                                                </button>
                                            );
                                        })}
                                        <input
                                            type="number"
                                            placeholder="직접"
                                            value={questions.find(q => q.id === selectedQuestionId)?.score || ''}
                                            onChange={(e) => {
                                                const val = parseFloat(e.target.value);
                                                if (!isNaN(val)) setScore(val);
                                            }}
                                            style={{ width: '60px', minWidth: '55px', padding: '4px 6px', fontSize: '0.8rem', border: '1px solid var(--border)', borderRadius: '12px', background: 'var(--surface)', color: 'var(--foreground)' }}
                                            min="0"
                                            step="0.5"
                                        />
                                    </div>
                                </div>

                                {/* Label Setting */}
                                <div style={{ marginBottom: '1rem' }}>
                                    <label style={{ display: 'block', marginBottom: '0.3rem', fontSize: '0.85rem' }}>라벨 (클릭하여 선택)</label>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.5rem' }}>
                                        {knownLabels.map(tag => {
                                            const currentQ = questions.find(q => q.id === selectedQuestionId);
                                            const isActive = currentQ?.label === tag;
                                            return (
                                                <button
                                                    key={tag}
                                                    onClick={() => toggleLabel(tag)}
                                                    style={{
                                                        fontSize: '0.8rem', padding: '4px 10px', borderRadius: '12px',
                                                        border: isActive ? '1px solid var(--primary)' : '1px solid var(--border)',
                                                        background: isActive ? 'rgba(99, 102, 241, 0.1)' : 'var(--surface)',
                                                        color: isActive ? 'var(--primary)' : 'var(--muted)',
                                                        cursor: 'pointer',
                                                        transition: 'all 0.2s',
                                                        whiteSpace: 'nowrap',
                                                    }}
                                                >
                                                    {tag}
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <div style={{ display: 'flex', gap: '0.3rem' }}>
                                        <input
                                            type="text"
                                            placeholder="+ 직접 입력"
                                            value={customLabel}
                                            onChange={(e) => setCustomLabel(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' && customLabel.trim()) {
                                                    toggleLabel(customLabel.trim());
                                                    setCustomLabel("");
                                                }
                                            }}
                                            className="input-field"
                                            style={{ flex: 1, padding: '0.3rem 0.6rem', fontSize: '0.8rem', border: '1px solid var(--border)', borderRadius: '4px' }}
                                        />
                                        <button
                                            className="btn btn-secondary"
                                            style={{ padding: '0.3rem 0.6rem', fontSize: '0.8rem' }}
                                            onClick={() => {
                                                if (customLabel.trim()) {
                                                    toggleLabel(customLabel.trim());
                                                    setCustomLabel("");
                                                }
                                            }}
                                        >
                                            추가
                                        </button>
                                    </div>
                                </div>

                                {/* Student thought-process prompts */}
                                <div style={{ marginBottom: '1rem', padding: '0.85rem', background: 'var(--background)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)' }}>
                                    <button
                                        type="button"
                                        aria-expanded={isSubQuestionOpen}
                                        aria-controls="sub-question-fields"
                                        onClick={() => setIsSubQuestionOpen(open => !open)}
                                        style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', padding: 0, border: 0, background: 'transparent', color: 'inherit', textAlign: 'left', cursor: 'pointer' }}
                                    >
                                        <div>
                                            <div style={{ fontSize: '0.85rem', fontWeight: 900 }}>고급 문항 구성</div>
                                            <div style={{ fontSize: '0.85rem', color: 'var(--muted)', marginTop: 2 }}>객관식 답안 아래에 사고 확인 질문을 붙입니다.</div>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                                            {!advancedQuestionDesignEnabled ? (
                                                <span className="q-meta-chip q-meta-score">Pro 잠금</span>
                                            ) : (
                                                <span className="q-meta-chip q-meta-label">하위 {selectedSubQuestions.length} · 예상 +{subQuestionEstimatedMinutes}분</span>
                                            )}
                                            <ChevronDown size={15} style={{ transform: isSubQuestionOpen ? 'rotate(180deg)' : undefined }} />
                                        </div>
                                    </button>

                                    {isSubQuestionOpen && (
                                        <div id="sub-question-fields" style={{ display: 'grid', gap: '0.65rem', marginTop: '0.85rem' }}>
                                            {!advancedQuestionDesignEnabled ? (
                                                <div style={{ padding: '0.85rem', borderRadius: 8, background: 'rgba(99,102,241,0.08)', color: 'var(--muted)', fontSize: '0.85rem', lineHeight: 1.55 }}>
                                                    Free에서는 설계를 미리 볼 수 있습니다. Pro부터 하위 질문 생성·심화 응답 수집·검토를 사용할 수 있습니다.
                                                    <button type="button" className="btn btn-primary" onClick={() => router.push('/teacher/billing')} style={{ width: '100%', marginTop: '0.6rem', fontSize: '0.85rem' }}>플랜 확인</button>
                                                </div>
                                            ) : (
                                                <>
                                                    {selectedSubQuestions.length < MAX_SUB_QUESTIONS_PER_QUESTION && (
                                                        <div>
                                                            <div style={{ fontSize: '0.85rem', color: 'var(--muted)', fontWeight: 800, marginBottom: '0.35rem' }}>템플릿으로 추가</div>
                                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                                                                {SUB_QUESTION_TEMPLATES.map(template => (
                                                                    <button key={template.id} type="button" className="btn btn-secondary" onClick={() => addSelectedSubQuestion(template.id)} style={{ padding: '0.3rem 0.5rem', fontSize: '0.85rem' }}>{template.label}</button>
                                                                ))}
                                                                <button type="button" className="btn btn-secondary" onClick={() => addSelectedSubQuestion('custom')} style={{ padding: '0.3rem 0.5rem', fontSize: '0.85rem' }}>직접 만들기</button>
                                                            </div>
                                                        </div>
                                                    )}

                                                    {selectedSubQuestions.length === 0 && (
                                                        <div style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>현재 문항은 객관식만 사용 중입니다. 필수는 기본으로 꺼져 있습니다.</div>
                                                    )}

                                                    {selectedSubQuestions.map((subQuestion, index) => (
                                                        <div key={subQuestion.id} style={{ display: 'grid', gap: '0.45rem', padding: '0.65rem', border: '1px solid var(--border)', borderRadius: 8, background: 'var(--surface)' }}>
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', alignItems: 'center' }}>
                                                                <strong style={{ fontSize: '0.85rem' }}>{selectedQuestion?.number}-{String.fromCharCode(65 + index)} · {subQuestion.required ? '필수' : '선택'} · {subQuestion.maxLength || 300}자</strong>
                                                                <button type="button" aria-label={`${selectedQuestion?.number}번 하위 질문 ${index + 1} 삭제`} onClick={() => removeSelectedSubQuestion(subQuestion.id)} style={{ border: 0, background: 'transparent', color: 'var(--error)', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 800 }}>삭제</button>
                                                            </div>
                                                            <textarea
                                                                aria-label={`${selectedQuestion?.number}번 하위 질문 문구`}
                                                                value={subQuestion.prompt}
                                                                maxLength={500}
                                                                onChange={event => updateSelectedSubQuestion(subQuestion.id, { prompt: event.target.value })}
                                                                placeholder="학생에게 보여줄 질문"
                                                                className="input-field"
                                                                style={{ width: '100%', minHeight: 88, resize: 'vertical', lineHeight: 1.6, padding: '0.45rem 0.55rem', fontSize: '0.85rem' }}
                                                            />
                                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 90px', gap: '0.45rem', alignItems: 'end' }}>
                                                                <label style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', fontSize: '0.85rem', color: 'var(--muted)', fontWeight: 800 }}>
                                                                    <input type="checkbox" checked={!!subQuestion.required} onChange={event => updateSelectedSubQuestion(subQuestion.id, { required: event.target.checked || undefined })} /> 필수 응답
                                                                </label>
                                                                <label style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>최대 글자
                                                                    <input type="number" min={1} max={500} value={subQuestion.maxLength || 300} onChange={event => updateSelectedSubQuestion(subQuestion.id, { maxLength: Number(event.target.value) })} className="input-field" style={{ width: '100%', padding: '0.3rem 0.4rem', marginTop: 2 }} />
                                                                </label>
                                                            </div>
                                                            <input aria-label="교사용 답안 가이드" value={subQuestion.answerGuide || ''} onChange={event => updateSelectedSubQuestion(subQuestion.id, { answerGuide: event.target.value || undefined })} placeholder="교사용 답안 가이드 (학생에게 비공개)" className="input-field" style={{ width: '100%', padding: '0.4rem 0.5rem', fontSize: '0.85rem' }} />
                                                            <input aria-label="교사 메모" value={subQuestion.teacherNote || ''} onChange={event => updateSelectedSubQuestion(subQuestion.id, { teacherNote: event.target.value || undefined })} placeholder="교사 메모 (학생에게 비공개)" className="input-field" style={{ width: '100%', padding: '0.4rem 0.5rem', fontSize: '0.85rem' }} />
                                                            <button type="button" className="btn btn-secondary" onClick={() => setBulkSubQuestionId(current => current === subQuestion.id ? null : subQuestion.id)} style={{ fontSize: '0.85rem', padding: '0.35rem 0.55rem' }} aria-expanded={bulkSubQuestionId === subQuestion.id}>이 설정 일괄 적용</button>

                                                            {bulkSubQuestionId === subQuestion.id && (
                                                                <div style={{ display: 'grid', gap: '0.45rem', padding: '0.55rem', background: 'var(--background)', borderRadius: 7 }}>
                                                                    <div style={{ display: 'flex', gap: '0.3rem' }}>
                                                                        {(['all', 'range', 'specific'] as const).map(target => (
                                                                            <button key={target} type="button" className={`btn ${subQuestionBatchTarget === target ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setSubQuestionBatchTarget(target)} style={{ flex: 1, fontSize: '0.85rem', padding: '0.3rem' }}>{target === 'all' ? '전체' : target === 'range' ? '범위' : '특정'}</button>
                                                                        ))}
                                                                    </div>
                                                                    {subQuestionBatchTarget === 'range' && (
                                                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.4rem' }}>
                                                                            <input aria-label="일괄 적용 시작 문항" type="number" min={1} max={questionsCount} value={subQuestionBatchRange.start} onChange={event => setSubQuestionBatchRange(value => ({ ...value, start: Number(event.target.value) }))} className="input-field" />
                                                                            <input aria-label="일괄 적용 끝 문항" type="number" min={1} max={questionsCount} value={subQuestionBatchRange.end} onChange={event => setSubQuestionBatchRange(value => ({ ...value, end: Number(event.target.value) }))} className="input-field" />
                                                                        </div>
                                                                    )}
                                                                    {subQuestionBatchTarget === 'specific' && <input value={subQuestionSpecific} onChange={event => setSubQuestionSpecific(event.target.value)} placeholder="예: 1,3,7,12" className="input-field" />}
                                                                    <div style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>기존 설정은 덮어쓰지 않으며, 중복과 문항당 2개 상한은 자동으로 건너뜁니다.</div>
                                                                    <button type="button" className="btn btn-primary" onClick={applySubQuestionBatch} style={{ fontSize: '0.85rem', padding: '0.35rem' }}>추가 적용</button>
                                                                </div>
                                                            )}
                                                        </div>
                                                    ))}
                                                </>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* Advanced Design Metadata */}
                                <div style={{ marginBottom: '1rem', padding: '0.85rem', background: 'var(--background)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)' }}>
                                    <button
                                        type="button"
                                        aria-expanded={isAdvancedDesignOpen}
                                        aria-controls="advanced-design-fields"
                                        onClick={() => setIsAdvancedDesignOpen(open => !open)}
                                        style={{
                                            width: '100%',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            gap: '0.5rem',
                                            padding: 0,
                                            border: 0,
                                            background: 'transparent',
                                            color: 'inherit',
                                            textAlign: 'left',
                                            cursor: 'pointer',
                                        }}
                                    >
                                        <div>
                                            <div style={{ fontSize: '0.85rem', fontWeight: 800, color: 'var(--foreground)' }}>전문가 설계</div>
                                            <div style={{ fontSize: '0.7rem', color: 'var(--muted)', marginTop: '2px' }}>
                                                분석 리포트와 보충 처방에 쓰입니다.
                                            </div>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexShrink: 0 }}>
                                            <span
                                                style={{
                                                    fontSize: '0.68rem',
                                                    color: hasSelectedAdvancedDesign ? 'var(--text-success)' : 'var(--primary)',
                                                    fontWeight: 800,
                                                    background: hasSelectedAdvancedDesign
                                                        ? 'color-mix(in srgb, var(--success) 10%, var(--surface))'
                                                        : 'color-mix(in srgb, var(--primary) 10%, var(--surface))',
                                                    padding: '2px 7px',
                                                    borderRadius: 'var(--radius-full)',
                                                    whiteSpace: 'nowrap',
                                                }}
                                            >
                                                {hasSelectedAdvancedDesign ? '입력됨' : '선택사항'}
                                            </span>
                                            <ChevronDown
                                                size={16}
                                                aria-hidden="true"
                                                style={{
                                                    color: 'var(--muted)',
                                                    transform: isAdvancedDesignOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                                                    transition: 'transform 0.18s ease',
                                                }}
                                            />
                                        </div>
                                    </button>

                                    {isAdvancedDesignOpen ? (
                                        <div id="advanced-design-fields" style={{ display: 'grid', gap: '0.65rem', marginTop: '0.75rem' }}>
                                        <div>
                                            <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)' }}>단원</label>
                                            <input
                                                type="text"
                                                value={selectedQuestion?.tags?.unit || ''}
                                                onChange={(e) => setQuestionTag('unit', e.target.value.trim() || undefined)}
                                                placeholder="예: 문법 > 시제"
                                                className="input-field"
                                                list={recentUnitOptions.length > 0 ? "create-label-unit-options" : undefined}
                                                style={{ width: '100%', padding: '0.45rem 0.55rem', fontSize: '0.8rem', border: '1px solid var(--border)', borderRadius: '8px', background: 'var(--surface)' }}
                                            />
                                        </div>

                                        <div>
                                            <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)' }}>세부 개념</label>
                                            <input
                                                type="text"
                                                value={selectedQuestion?.tags?.concept || ''}
                                                onChange={(e) => setQuestionTag('concept', e.target.value.trim() || undefined)}
                                                placeholder="예: 현재완료와 과거시제 구분"
                                                className="input-field"
                                                list={recentConceptOptions.length > 0 ? "create-label-concept-options" : undefined}
                                                style={{ width: '100%', padding: '0.45rem 0.55rem', fontSize: '0.8rem', border: '1px solid var(--border)', borderRadius: '8px', background: 'var(--surface)' }}
                                            />
                                        </div>

                                        <div>
                                            <label style={{ display: 'block', marginBottom: '0.35rem', fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)' }}>난이도</label>
                                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.35rem' }}>
                                                {DIFFICULTY_OPTIONS.map(option => {
                                                    const isActive = selectedQuestion?.tags?.difficulty === option.value;
                                                    return (
                                                        <button
                                                            key={option.value}
                                                            type="button"
                                                            onClick={() => setQuestionTag('difficulty', isActive ? undefined : option.value)}
                                                            style={{
                                                                padding: '0.4rem 0.25rem',
                                                                borderRadius: '8px',
                                                                border: isActive ? `1px solid ${option.tone}` : '1px solid var(--border)',
                                                                background: isActive ? `${option.tone}18` : 'var(--surface)',
                                                                color: isActive ? option.tone : 'var(--muted)',
                                                                fontSize: '0.72rem',
                                                                fontWeight: 800,
                                                                cursor: 'pointer',
                                                            }}
                                                        >
                                                            {option.label}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>

                                        <div>
                                            <label style={{ display: 'block', marginBottom: '0.35rem', fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)' }}>인지 수준</label>
                                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '0.35rem' }}>
                                                {COGNITIVE_LEVEL_OPTIONS.map(option => {
                                                    const isActive = selectedQuestion?.tags?.cognitiveLevel === option.value;
                                                    return (
                                                        <button
                                                            key={option.value}
                                                            type="button"
                                                            onClick={() => setQuestionTag('cognitiveLevel', isActive ? undefined : option.value)}
                                                            style={{
                                                                padding: '0.38rem 0.25rem',
                                                                borderRadius: '8px',
                                                                border: isActive ? '1px solid var(--primary)' : '1px solid var(--border)',
                                                                background: isActive ? 'rgba(99,102,241,0.1)' : 'var(--surface)',
                                                                color: isActive ? 'var(--primary)' : 'var(--muted)',
                                                                fontSize: '0.72rem',
                                                                fontWeight: 800,
                                                                cursor: 'pointer',
                                                            }}
                                                        >
                                                            {option.label}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>

                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                                            <div>
                                                <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)' }}>예상 시간(초)</label>
                                                <input
                                                    type="number"
                                                    min={0}
                                                    value={selectedQuestion?.tags?.expectedTimeSec || ''}
                                                    onChange={(e) => {
                                                        const next = parseInt(e.target.value, 10);
                                                        setQuestionTag('expectedTimeSec', Number.isFinite(next) && next > 0 ? next : undefined);
                                                    }}
                                                    placeholder="90"
                                                    className="input-field"
                                                    style={{ width: '100%', padding: '0.45rem 0.55rem', fontSize: '0.8rem', border: '1px solid var(--border)', borderRadius: '8px', background: 'var(--surface)' }}
                                                />
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)' }}>출처</label>
                                                <input
                                                    type="text"
                                                    value={selectedQuestion?.tags?.source || ''}
                                                    onChange={(e) => setQuestionTag('source', e.target.value.trim() || undefined)}
                                                    placeholder="내신/기출/자체"
                                                    className="input-field"
                                                    style={{ width: '100%', padding: '0.45rem 0.55rem', fontSize: '0.8rem', border: '1px solid var(--border)', borderRadius: '8px', background: 'var(--surface)' }}
                                                />
                                            </div>
                                        </div>

                                        <div>
                                            <label style={{ display: 'block', marginBottom: '0.35rem', fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)' }}>주요 오답 원인</label>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '0.45rem' }}>
                                                {DEFAULT_MISTAKE_TYPES.map(type => {
                                                    const current = selectedQuestion?.tags?.mistakeTypes || [];
                                                    const isActive = current.includes(type);
                                                    return (
                                                        <button
                                                            key={type}
                                                            type="button"
                                                            onClick={() => {
                                                                const next = isActive
                                                                    ? current.filter(item => item !== type)
                                                                    : [...current, type];
                                                                setQuestionTag('mistakeTypes', next);
                                                            }}
                                                            style={{
                                                                padding: '0.3rem 0.5rem',
                                                                borderRadius: '999px',
                                                                border: isActive ? '1px solid var(--primary)' : '1px solid var(--border)',
                                                                background: isActive ? 'rgba(99,102,241,0.1)' : 'var(--surface)',
                                                                color: isActive ? 'var(--primary)' : 'var(--muted)',
                                                                fontSize: '0.72rem',
                                                                fontWeight: 800,
                                                                cursor: 'pointer',
                                                            }}
                                                        >
                                                            {type}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                            <input
                                                type="text"
                                                value={joinTagInput(selectedQuestion?.tags?.mistakeTypes)}
                                                onChange={(e) => setQuestionTag('mistakeTypes', splitTagInput(e.target.value))}
                                                placeholder="쉼표로 직접 입력"
                                                className="input-field"
                                                style={{ width: '100%', padding: '0.45rem 0.55rem', fontSize: '0.8rem', border: '1px solid var(--border)', borderRadius: '8px', background: 'var(--surface)' }}
                                            />
                                        </div>

                                        <div>
                                            <label style={{ display: 'block', marginBottom: '0.25rem', fontSize: '0.76rem', fontWeight: 700, color: 'var(--muted)' }}>학생 공개 해설</label>
                                            <textarea
                                                value={selectedQuestion?.explanation || ''}
                                                onChange={(e) => setExplanation(e.target.value)}
                                                placeholder="시험 제출 후 학생 리뷰에 보여줄 핵심 해설"
                                                className="input-field"
                                                style={{ width: '100%', minHeight: '74px', resize: 'vertical', padding: '0.5rem 0.6rem', fontSize: '0.8rem', border: '1px solid var(--border)', borderRadius: '8px', background: 'var(--surface)', lineHeight: 1.5 }}
                                            />
                                        </div>
                                        </div>
                                    ) : null}
                                </div>
                                <div style={{ marginBottom: '1rem', padding: '0.85rem', background: 'var(--background)', border: '1px solid var(--border)', borderRadius: 'var(--radius-md)' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.65rem' }}>
                                        <div>
                                            <div style={{ fontSize: '0.85rem', fontWeight: 900, color: 'var(--foreground)' }}>PDF 문항 연결</div>
                                            <div style={{ fontSize: '0.7rem', color: 'var(--muted)', marginTop: '2px', lineHeight: 1.45 }}>
                                                위치는 문제 번호 마커, 영역은 필기 수집 범위입니다.
                                            </div>
                                        </div>
                                        <span style={{
                                            fontSize: '0.68rem',
                                            color: selectedQuestion?.pdfRegion ? 'var(--success)' : selectedQuestion?.pdfLocation ? 'var(--warning)' : 'var(--muted)',
                                            fontWeight: 900,
                                            background: 'var(--surface)',
                                            border: '1px solid var(--border)',
                                            padding: '2px 7px',
                                            borderRadius: 'var(--radius-full)',
                                            whiteSpace: 'nowrap',
                                        }}>
                                            {selectedQuestion?.pdfRegion ? '영역 저장됨' : selectedQuestion?.pdfLocation ? '위치 저장됨' : '미연결'}
                                        </span>
                                    </div>

                                    {selectedQuestion?.pdfLocation ? (
                                        <div style={{ display: 'grid', gap: '0.45rem', fontSize: '0.75rem', color: 'var(--muted)', marginBottom: '0.65rem' }}>
                                            <div>
                                                위치: {selectedQuestion.pdfLocation.page}쪽 · x {formatRegionPercent(selectedQuestion.pdfLocation.x)} · y {formatRegionPercent(selectedQuestion.pdfLocation.y)}
                                            </div>
                                            {selectedQuestion.pdfRegion ? (
                                                <div>
                                                    영역: x {formatRegionPercent(selectedQuestion.pdfRegion.x)} · y {formatRegionPercent(selectedQuestion.pdfRegion.y)} · w {formatRegionPercent(selectedQuestion.pdfRegion.width)} · h {formatRegionPercent(selectedQuestion.pdfRegion.height)}
                                                </div>
                                            ) : (
                                                <div style={{ color: 'var(--warning)', fontWeight: 800 }}>
                                                    영역이 없으면 저장 시 자동 계산됩니다.
                                                </div>
                                            )}
                                        </div>
                                    ) : (
                                        <div style={{ fontSize: '0.75rem', color: 'var(--muted)', lineHeight: 1.5, marginBottom: '0.65rem' }}>
                                            문제지 PDF에서 이 문항의 번호 위치를 클릭하세요.
                                        </div>
                                    )}

                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.45rem' }}>
                                        <button
                                            type="button"
                                            className="btn btn-secondary"
                                            onClick={handleReinferQuestionRegions}
                                            disabled={designSummary.pdfLinked === 0}
                                            style={{ padding: '0.45rem 0.5rem', fontSize: '0.74rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.32rem' }}
                                            title="전체 문항의 영역을 다시 계산합니다"
                                        >
                                            <RefreshCw size={13} />
                                            영역 갱신
                                        </button>
                                        <button
                                            type="button"
                                            className="btn btn-secondary"
                                            onClick={handleClearSelectedPdfLink}
                                            disabled={!selectedQuestion?.pdfLocation && !selectedQuestion?.pdfRegion}
                                            style={{ padding: '0.45rem 0.5rem', fontSize: '0.74rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.32rem' }}
                                            title="선택 문항의 PDF 위치와 영역을 해제합니다"
                                        >
                                            <Unlink size={13} />
                                            연결 해제
                                        </button>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <p style={{ fontSize: '0.85rem', color: 'var(--muted)' }}>
                                우측 미리보기에서 문항을 클릭하면 상세 편집 및 PDF 연결이 가능합니다.
                            </p>
                        )}
                    </div>

                    <div style={{ marginBottom: '1.5rem' }}>
                        <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.9rem', fontWeight: 500 }}>레이아웃</label>
                        <div style={{ display: 'flex', gap: '0.5rem' }}>
                            <button
                                className={`btn ${columns === 2 ? 'btn-primary' : 'btn-secondary'}`}
                                style={{ flex: 1 }}
                                onClick={() => setColumns(2)}
                            >
                                2단
                            </button>
                            <button
                                className={`btn ${columns === 3 ? 'btn-primary' : 'btn-secondary'}`}
                                style={{ flex: 1 }}
                                onClick={() => setColumns(3)}
                            >
                                3단
                            </button>
                        </div>
                    </div>

                    <div style={{ marginBottom: '1.5rem', padding: '1rem', background: 'rgba(99, 102, 241, 0.04)', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)' }}>
                        <h3 style={{ fontSize: '0.95rem', fontWeight: 700, marginBottom: '0.75rem', color: 'var(--foreground)' }}>
                            일정 설정
                            {loadedExam && (
                                <span style={{ marginLeft: 8, fontSize: '0.7rem', fontWeight: 700, color: 'var(--primary)', background: 'rgba(99,102,241,0.1)', padding: '2px 8px', borderRadius: 'var(--radius-full)' }}>
                                    편집 중
                                </span>
                            )}
                        </h3>

                        <div style={{ marginBottom: '0.75rem' }}>
                            <label style={{ display: 'block', marginBottom: '0.3rem', fontSize: '0.82rem', fontWeight: 500 }}>시험 시간(분)</label>
                            <input
                                type="number"
                                min={1}
                                value={durationMin}
                                onChange={(e) => {
                                    const v = e.target.value;
                                    if (v === "") {
                                        setDurationMin("");
                                        return;
                                    }
                                    setDurationAndSyncEnd(parseInt(v, 10) || 1);
                                }}
                                className="input-field"
                                style={{ width: '100%', padding: '0.5rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--background)', fontSize: '0.9rem' }}
                            />
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.35rem', marginTop: '0.5rem' }}>
                                {DURATION_PRESETS.map(minutes => (
                                    <button
                                        key={minutes}
                                        type="button"
                                        onClick={() => setDurationAndSyncEnd(minutes)}
                                        className={`btn ${durationMin === minutes ? 'btn-primary' : 'btn-secondary'}`}
                                        style={{ padding: '0.38rem 0.35rem', fontSize: '0.74rem', borderRadius: 'var(--radius-md)' }}
                                    >
                                        {minutes}분
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div style={{ marginBottom: '0.75rem' }}>
                            <label style={{ display: 'block', marginBottom: '0.3rem', fontSize: '0.82rem', fontWeight: 500 }}>시작 시각</label>
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.35rem', marginBottom: '0.5rem' }}>
                                {SCHEDULE_PRESETS.map(preset => (
                                    <button
                                        key={preset.key}
                                        type="button"
                                        onClick={() => applySchedulePreset(preset.key)}
                                        className="btn btn-secondary"
                                        style={{ padding: '0.38rem 0.35rem', fontSize: '0.74rem', borderRadius: 'var(--radius-md)' }}
                                    >
                                        {preset.label}
                                    </button>
                                ))}
                            </div>
                            <input
                                type="datetime-local"
                                value={startAt}
                                onChange={(e) => setStartAndSyncEnd(e.target.value)}
                                className="input-field"
                                style={{ width: '100%', padding: '0.5rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--background)', fontSize: '0.85rem' }}
                            />
                        </div>

                        <div>
                            <label style={{ display: 'block', marginBottom: '0.3rem', fontSize: '0.82rem', fontWeight: 500 }}>종료 시각</label>
                            <input
                                type="datetime-local"
                                value={endAt}
                                onChange={(e) => setEndAt(e.target.value)}
                                className="input-field"
                                style={{ width: '100%', padding: '0.5rem 0.6rem', borderRadius: 'var(--radius-md)', border: '1px solid var(--border)', background: 'var(--background)', fontSize: '0.85rem' }}
                            />
                            <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.5rem' }}>
                                <button
                                    type="button"
                                    onClick={() => startAt && setEndAt(addMinutesToLocalInput(startAt, durationValue))}
                                    className="btn btn-secondary"
                                    disabled={!startAt}
                                    style={{ flex: 1, padding: '0.4rem 0.5rem', fontSize: '0.75rem', borderRadius: 'var(--radius-md)' }}
                                >
                                    종료 자동 맞춤
                                </button>
                                <button
                                    type="button"
                                    onClick={clearSchedule}
                                    className="btn btn-secondary"
                                    style={{ flex: 1, padding: '0.4rem 0.5rem', fontSize: '0.75rem', borderRadius: 'var(--radius-md)' }}
                                >
                                    기간 비우기
                                </button>
                            </div>
                        </div>

                        <p style={{ marginTop: '0.5rem', fontSize: '0.75rem', color: 'var(--muted)' }}>
                            {startAt && endAt
                                ? `${durationValue}분 시험으로 저장됩니다.`
                                : '비워두면 제한 없이 응시할 수 있습니다.'}
                        </p>
                    </div>

                    <button className="btn btn-secondary" style={{ width: '100%' }} onClick={() => typeof window !== 'undefined' && window.print()}>
                        인쇄하기
                    </button>
                    </div>
                </aside>

                {/* Resizer 2 */}
                {!isPreviewCollapsed && (
                <div
                    className={`create-resizer ${activeResizer === 'sidebar' ? 'is-active' : ''}`}
                    style={{ width: '6px', background: 'var(--border)', cursor: 'col-resize', position: 'relative', zIndex: 10 }}
                    onPointerDown={(e) => beginPanelDrag(e, 'sidebar', sidebarWidth, (nextWidth, workspaceWidth) => fitSidebarWidth(nextWidth, false, workspaceWidth))}
                    onDoubleClick={() => fitSidebarWidth(SETTINGS_SIDEBAR_DEFAULT_WIDTH, true)}
                    role="separator"
                    tabIndex={0}
                    aria-label="설정 패널 너비"
                    aria-controls="create-settings-panel"
                    aria-valuemin={SETTINGS_SIDEBAR_MIN_WIDTH}
                    aria-valuemax={Math.round(Math.max(sidebarWidth, measuredWorkspaceWidth - (isPreviewCollapsed ? PDF_PANE_MIN_WIDTH + PREVIEW_RAIL_WIDTH : pdfWidth + PREVIEW_PANE_MIN_WIDTH) - DESKTOP_RESIZER_TOTAL_WIDTH))}
                    aria-describedby="create-panel-resize-help"
                    aria-valuenow={Math.round(sidebarWidth)}
                    aria-valuetext={`${Math.round(sidebarWidth)}픽셀`}
                    onKeyDown={(event) => resizePanelWithKeyboard(event, sidebarWidth, SETTINGS_SIDEBAR_DEFAULT_WIDTH, (width) => fitSidebarWidth(width))}
                    aria-orientation="vertical"
                    title="좌우 방향키로 20px 조절 · Shift와 함께 50px · Home 또는 더블클릭으로 기본 크기"
                >
                    <div style={{ width: '2px', height: '20px', background: '#aaa', position: 'absolute', top: '50%', left: '2px', transform: 'translateY(-50%)', borderRadius: '2px' }} />
                </div>
                )}

                {/* 3. OMR Preview */}
                <main ref={previewPaneRef} id="create-preview-panel" className={`create-preview-main ${isPreviewCollapsed ? 'is-collapsed' : ''}`} style={{
                    flex: isPreviewCollapsed ? `0 0 ${PREVIEW_RAIL_WIDTH}px` : 1,
                    width: isPreviewCollapsed ? `${PREVIEW_RAIL_WIDTH}px` : undefined,
                    display: 'flex',
                    flexDirection: 'column',
                    minWidth: isPreviewCollapsed ? `${PREVIEW_RAIL_WIDTH}px` : `${PREVIEW_PANE_MIN_WIDTH}px`,
                    overflow: 'hidden',
                    background: 'var(--background)',
                }}>
                    {isPreviewCollapsed ? (
                        <div className="create-preview-collapsed-rail">
                            <button
                                type="button"
                                onClick={() => setIsPreviewCollapsed(false)}
                                aria-label={`OMR 미리보기 펼치기 (정답 ${designSummary.answered}/${questionsCount})`}
                                title="OMR 미리보기 펼치기"
                            >
                                <PanelRightOpen size={18} />
                                <strong>{designSummary.answered}/{questionsCount}</strong>
                            </button>
                        </div>
                    ) : (
                        <>
                    <div className="create-preview-toolbar create-preview-scaled-surface" style={{
                        padding: '0.75rem 1.25rem',
                        borderBottom: '1px solid var(--border)',
                        background: 'var(--surface)',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexShrink: 0,
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', minWidth: 0 }}>
                            <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--foreground)', letterSpacing: 0, whiteSpace: 'nowrap' }}>
                                OMR 미리보기
                            </span>
                            <span className="create-preview-status">
                                {designSummary.answered}/{questionsCount} 정답 입력
                            </span>
                        </div>
                        <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '0.5rem',
                            flexWrap: 'wrap',
                            justifyContent: 'flex-end',
                        }}>
                            <button
                                type="button"
                                className="create-preview-icon-button"
                                onClick={() => setIsPreviewCollapsed(true)}
                                aria-label="OMR 미리보기 접기"
                                title="OMR 미리보기 접기"
                            >
                                <PanelRightClose size={16} />
                            </button>
                    </div>
                    </div>

                    <div className="create-preview-context-strip create-preview-scaled-surface" aria-label="미리보기 작업 상태">
                        <div className="create-preview-context-meter" aria-label={`정답 입력률 ${answeredPercent}%`}>
                            <span style={{ width: `${answeredPercent}%` }} />
                        </div>
                        <div className="create-preview-context-grid">
                            {[
                                { label: "선택 문항", value: selectedQuestionStatus },
                                { label: "정답", value: selectedAnswerStatus },
                                { label: "PDF 영역", value: selectedPdfStatus },
                                { label: "운영", value: serviceReadiness.label },
                            ].map(item => (
                                <div key={item.label} className="create-preview-context-item">
                                    <span>{item.label}</span>
                                    <strong>{item.value}</strong>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="scroll-custom create-preview-scroll card-mode" style={{
                        flex: 1,
                        overflowY: 'auto',
                        overflowX: 'auto',
                        padding: '0',
                        display: 'flex',
                        justifyContent: 'center',
                        alignItems: 'stretch',
                        background: 'transparent',
                    }}>
                        <div className="create-card-stage create-preview-scaled-surface">
                            <OMRCardView
                                title={title}
                                questions={questions}
                                optionsCount={defaultChoices}
                                mode="editor"
                                selectedQuestionId={selectedQuestionId}
                                onQuestionClick={setSelectedQuestionId}
                                onAnswerClick={handleOMRAnswerClick}
                                columns={columns}
                                numberingLayout="vertical"
                                showMeta={true}
                            />
                        </div>
                    </div>
                    <div className="create-print-only-sheet" aria-hidden="true">
                        <OMRPreview
                            sheetId="omr-print-sheet"
                            title={title}
                            questions={questions}
                            optionsCount={defaultChoices}
                            columns={columns}
                            mode="view"
                            showAnswerKey={false}
                        />
                    </div>
                        </>
                    )}
                </main>

            </div >

            <div
                className="create-primary-actions create-primary-actions--mobile"
                role="group"
                aria-label="출제 완료 작업"
            >
                <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleOpenDistribution}
                    aria-disabled={isDraftSaving}
                >
                    저장하고 배포하기
                </button>
                <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={handleSaveDraftNow}
                    aria-disabled={isDraftSaving}
                >
                    <Save size={16} />
                    {isDraftSaving ? "저장 중…" : "초안 저장"}
                </button>
            </div>
        </div >
    );
}
