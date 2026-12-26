"use client";

import { useMemo, useState } from "react";
import StrokeReplay from "./StrokeReplay";
import { isInkComment } from "@/lib/inkDiagnosis/feedback";
import { buildStudentResultHref } from "@/lib/studentResultHub";
import { resolveInkRegion } from "@/lib/inkDiagnosis/geometry";
import type { QuestionResult } from "@/types/omr";
import type { PdfGradeMark } from "@/lib/pdfGradeMarks";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Download, PenLine, Printer, Send } from "lucide-react";
import type { Attempt, AttemptFeedback, FeedbackDownloadPolicy, PdfDrawings } from "@/types/omr";
import { mergePdfDrawings } from "@/lib/feedbackPersistence";
import { formatKoreanDateTime } from "@/lib/pure";
import { getPlanLabel } from "@/utils/plans";
import StatusPill from "@/components/dashboard/StatusPill";
import LockedFeaturePanel from "./LockedFeaturePanel";
import styles from "./StudentResultHub.module.css";

const PDFViewer = dynamic(() => import("@/components/PDFViewer"), { ssr: false });

export type HandwritingStatus = "idle" | "loading" | "ready" | "error";
export type FeedbackViewMode = "student" | "markup" | "combined";

interface HandwritingPanelProps {
    attempt: Attempt;
    handwritingArchiveEnabled: boolean;
    feedbackMarkupEnabled: boolean;
    handwritingStatus: HandwritingStatus;
    pdfFile: File | null;
    gradeMarks?: PdfGradeMark[];
    replayResults?: QuestionResult[];
    requestedQuestionNumber?: number | null;
    drawings?: PdfDrawings;
    teacherMarkupDrawings: PdfDrawings;
    feedbackViewMode: FeedbackViewMode;
    onFeedbackViewModeChange(mode: FeedbackViewMode): void;
    onTeacherMarkupChange(page: number, newPaths: string[]): void;
    feedback: AttemptFeedback | null;
    feedbackSummary: string;
    onFeedbackSummaryChange(value: string): void;
    feedbackPolicy: FeedbackDownloadPolicy;
    onFeedbackPolicyChange(patch: Partial<FeedbackDownloadPolicy>): void;
    feedbackNotice: string;
    feedbackSaving: boolean;
    isDemo?: boolean;
    saveBlocked?: boolean;
    onSaveFeedback(returnAfterSave: boolean): Promise<void>;
    onDownloadHandwriting(): void;
    onDownloadPrintPdf(): Promise<void>;
    printPdfBusy: boolean;
    onRetry(): void;
}

function hasDrawings(drawings?: PdfDrawings): boolean {
    return !!drawings && Object.values(drawings).some(paths => paths.length > 0);
}

function dateTimeLocalValue(iso?: string): string {
    if (!iso) return "";
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return "";
    const offsetMs = date.getTimezoneOffset() * 60_000;
    return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

function dateTimeLocalToIso(value: string): string | undefined {
    if (!value) return undefined;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function formatFeedbackDate(iso?: string): string {
    return iso ? formatKoreanDateTime(iso) : "-";
}

function EmptyState({ title, description }: { title: string; description: string }) {
    return (
        <div className={styles.state} role="status">
            <h2>{title}</h2>
            <p>{description}</p>
        </div>
    );
}

function ErrorState({ title, onRetry }: { title: string; onRetry(): void }) {
    return (
        <div className={styles.state} role="alert">
            <h2>{title}</h2>
            <p>네트워크 상태를 확인한 뒤 다시 시도해 주세요.</p>
            <button type="button" className="btn btn-secondary" onClick={onRetry}>다시 시도</button>
        </div>
    );
}

export default function HandwritingPanel({
    attempt,
    handwritingArchiveEnabled,
    feedbackMarkupEnabled,
    handwritingStatus,
    pdfFile,
    gradeMarks,
    replayResults,
    requestedQuestionNumber,
    drawings,
    teacherMarkupDrawings,
    feedbackViewMode,
    onFeedbackViewModeChange,
    onTeacherMarkupChange,
    feedback: loadedFeedback,
    feedbackSummary,
    onFeedbackSummaryChange,
    feedbackPolicy,
    onFeedbackPolicyChange,
    feedbackNotice,
    feedbackSaving,
    isDemo = false,
    saveBlocked,
    onSaveFeedback,
    onDownloadHandwriting,
    onDownloadPrintPdf,
    printPdfBusy,
    onRetry,
}: HandwritingPanelProps) {
    const feedback = loadedFeedback?.attemptId === attempt.id ? loadedFeedback : null;
    const feedbackReturned = feedback?.status === "returned";
    const guest = !!attempt.guestId || !!attempt.studentId?.startsWith("guest:");
    const canEdit = !isDemo && feedback?.status === "draft" && !guest;
    const editable = canEdit && !feedbackSaving;

    const handwriting = attempt.handwriting;
    const questionSummaries = Object.values(handwriting?.questions || {});
    const hasStudentDrawings = hasDrawings(drawings);
    const activeReviewDrawings = useMemo(() => {
        if (feedbackViewMode === "student") return drawings;
        const markup = feedback ? teacherMarkupDrawings : undefined;
        return feedbackViewMode === "markup" ? markup : mergePdfDrawings(drawings, markup);
    }, [drawings, feedback, feedbackViewMode, teacherMarkupDrawings]);
    const canEditFeedbackMarkup = feedbackMarkupEnabled && feedbackViewMode === "markup" && editable;
    const canShowReviewPdf = !!pdfFile;
    const [position, setPosition] = useState({ page: 0, count: 0 });
    // A filtered-out row can still make a printed question number ambiguous.
    const uniqueResults = useMemo(() => {
        const counts = new Map<number, number>();
        for (const { questionNumber: n } of replayResults ?? []) counts.set(n, (counts.get(n) ?? 0) + 1);
        return replayResults?.filter(({ questionNumber: n }) => Number.isSafeInteger(n) && n > 0 && counts.get(n) === 1);
    }, [replayResults]);
    const requested = uniqueResults?.find(item => item.questionNumber === requestedQuestionNumber);
    const target = useMemo(() => {
        if (!requested || !replayResults || (attempt.retake && !requested.pdfRegion)) return;
        const region = resolveInkRegion(requested, replayResults);
        if (region) return { number: requested.questionNumber, region };
    }, [attempt.retake, replayResults, requested]);
    // Keep the same choices as SolutionTracking. A specific page request must
    // never silently open the first missed question instead.
    const missed = (item: QuestionResult) => item.status === "wrong" || item.status === "unanswered";
    const corrected = (item: QuestionResult) => item.status === "correct" && attempt.retake?.questionIds?.includes(item.questionId);
    const reviewTarget = requestedQuestionNumber == null
        ? uniqueResults?.find(missed) ?? uniqueResults?.find(corrected)
        : requested && (missed(requested) || corrected(requested)) ? requested : undefined;
    const replay = replayResults && feedbackViewMode === "student" && hasStudentDrawings ? {
        ...position,
        renderControls: (page: number, paths: string[]) => (
            <StrokeReplay key={page} page={page} paths={paths}
                target={target?.region.page === page ? target : undefined}
                onSeek={count => setPosition(prev => prev.page === page && prev.count === count ? prev : { page, count })}
                onInsert={editable ? text => onFeedbackSummaryChange(feedbackSummary ? feedbackSummary + "\n" + text : text) : undefined}
            />
        ),
    } : undefined;

    return (
        <div className={styles.handwritingLayout}>
            <aside className={styles.handwritingSidebar}>
                {handwritingArchiveEnabled || feedbackReturned ? (
                    <section className="bento-card" style={{ padding: "1.25rem" }} aria-labelledby="handwriting-metadata-title">
                    <div className={styles.sectionHeading}>
                        <h2 id="handwriting-metadata-title"><PenLine size={17} aria-hidden="true" /> 필기 보관</h2>
                        <StatusPill tone="success" label="저장됨" size="sm" />
                    </div>
                    <div className={styles.metadataList}>
                        <div>제출 당시 보관 플랜: <strong>{getPlanLabel(handwriting?.plan || attempt.handwritingPlan || "free")}</strong></div>
                        <div>페이지: <strong>{handwriting?.summary.pageCount ?? attempt.drawingPageCount ?? 0}</strong></div>
                        <div>획 수: <strong>{handwriting?.summary.strokeCount ?? attempt.drawingStrokeCount ?? 0}</strong></div>
                        <div>문항 연결: <strong>{handwriting?.summary.questionCount ?? questionSummaries.length}</strong></div>
                    </div>
                    {questionSummaries.length > 0 && (
                        <div className={styles.questionChips} aria-label="필기 연결 문항">
                            {questionSummaries.slice(0, 18).map(question => (
                                <StatusPill key={question.questionId} tone="primary" size="sm" label={`${question.questionNumber}번`} />
                            ))}
                        </div>
                    )}
                    {hasStudentDrawings && handwritingArchiveEnabled && (
                        <div className={styles.panelStack} style={{ marginTop: "0.9rem" }}>
                            {pdfFile && handwritingStatus === 'ready' && (
                                <button type="button" className="btn btn-primary" disabled={printPdfBusy}
                                    aria-busy={printPdfBusy} style={{ minHeight: 44, justifyContent: "center" }}
                                    onClick={() => void onDownloadPrintPdf()}>
                                    <Printer size={16} aria-hidden="true" />
                                    {printPdfBusy ? "PDF 만드는 중…" : "필기 인쇄용 PDF 저장"}
                                </button>
                            )}
                            <button type="button" onClick={onDownloadHandwriting} className="btn btn-secondary" style={{ minHeight: 44, justifyContent: "center" }}>
                                <Download size={14} aria-hidden="true" /> 필기 원본 파일 저장
                            </button>
                        </div>
                    )}
                    </section>
                ) : (
                    <LockedFeaturePanel
                        title="학생 필기 보관"
                        description="Pro 이상에서는 이후 제출부터 PDF 필기를 자동으로 보관합니다."
                        previewItems={["문항별 필기 위치", "교사 첨삭", "합쳐 보기와 파일 저장"]}
                    />
                )}

                <section className="bento-card" style={{ padding: "1.25rem" }} aria-labelledby="teacher-feedback-title">
                    <div className={styles.sectionHeading}>
                        <h2 id="teacher-feedback-title"><Send size={17} aria-hidden="true" /> 교사 피드백</h2>
                        <StatusPill
                            tone={feedbackReturned ? "success" : canEdit ? "warning" : "muted"}
                            label={feedbackReturned ? "반환됨" : canEdit ? "초안" : feedback?.status === "archived" ? "보관됨" : "읽기 전용"}
                            size="sm"
                        />
                    </div>
                    <div className={styles.feedbackForm}>
                        {!canEdit && <p className={styles.emptyText}>
                            {guest ? "게스트 응시는 연결된 학생 계정이 없어 피드백을 저장하거나 반환할 수 없습니다."
                                : feedbackReturned ? "학생에게 반환한 피드백은 읽기 전용입니다."
                                    : feedback?.status === "archived" ? "보관된 피드백은 읽기 전용입니다."
                                        : "이 응시의 피드백을 편집할 수 없습니다."}
                        </p>}
                        {feedback?.questionComments.filter(isInkComment).map(comment =>
                            <div key={comment.id} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                                <strong>{comment.questionNumber}번 필기 피드백</strong>
                                <p>{comment.body}</p>
                            </div>)}
                        <label>
                            전체 피드백
                            <textarea
                                value={feedback ? feedbackSummary : ""}
                                readOnly={!editable}
                                onChange={editable ? event => onFeedbackSummaryChange(event.target.value) : undefined}
                                placeholder={canEdit ? "학생에게 전달할 핵심 피드백을 적어주세요." : "작성한 피드백이 없습니다."}
                                rows={4}
                            />
                        </label>
                        {feedback && !guest && <fieldset aria-label="학생 다운로드 설정" disabled={!editable}
                            className={styles.feedbackForm} style={{ margin: 0, padding: 0, border: 0, minWidth: 0 }}>
                            <label className={styles.checkboxLabel}>
                                <input
                                    type="checkbox"
                                    checked={feedbackPolicy.allowStudentDownload}
                                    readOnly={!editable}
                                    onChange={editable ? event => onFeedbackPolicyChange({ allowStudentDownload: event.target.checked }) : undefined}
                                />
                                학생 다운로드 허용
                            </label>
                            <label className={styles.checkboxLabel}>
                                <input
                                    type="checkbox"
                                    checked={feedbackPolicy.allowAnnotatedPdfDownload}
                                    disabled={!feedbackMarkupEnabled}
                                    readOnly={!editable}
                                    onChange={editable && feedbackMarkupEnabled ? event => onFeedbackPolicyChange({ allowAnnotatedPdfDownload: event.target.checked }) : undefined}
                                />
                                첨삭/필기 파일 다운로드 허용
                            </label>
                            {canEdit && !feedbackMarkupEnabled && (
                                <div className={styles.panelStack}>
                                    <p className={styles.emptyText}>교사 첨삭과 첨삭 PDF 다운로드는 Pro 이상에서 사용할 수 있습니다.</p>
                                    <Link href="/teacher/billing" className="btn btn-secondary" style={{ justifyContent: "center" }}>플랜 보기</Link>
                                </div>
                            )}
                            <label>
                                다운로드 만료일
                                <input
                                    type="datetime-local"
                                    value={dateTimeLocalValue(feedbackPolicy.expiresAt)}
                                    readOnly={!editable}
                                    onChange={editable ? event => onFeedbackPolicyChange({ expiresAt: dateTimeLocalToIso(event.target.value) }) : undefined}
                                />
                            </label>
                        </fieldset>}
                        {canEdit && <div className={styles.feedbackActions}>
                            <button type="button" className="btn btn-secondary" disabled={feedbackSaving || saveBlocked} onClick={() => void onSaveFeedback(false)}>초안 저장</button>
                            <button type="button" className="btn btn-primary" disabled={feedbackSaving || saveBlocked} onClick={() => void onSaveFeedback(true)}>학생에게 반환</button>
                        </div>}
                        {feedback && feedbackNotice && <div className={styles.feedbackNotice} role="status">{feedbackNotice}</div>}
                        {feedback && !guest && <div className={styles.feedbackReceipt}>
                            <div>알림: <strong>{feedback.delivery.notificationStatus === "queued" ? "대기" : feedback.delivery.notificationStatus === "sent" ? "노출됨" : "-"}</strong></div>
                            <div>최초 열람: <strong>{formatFeedbackDate(feedback.delivery.firstOpenedAt)}</strong></div>
                            <div>마지막 열람: <strong>{formatFeedbackDate(feedback.delivery.lastOpenedAt)}</strong></div>
                            <div>열람 횟수: <strong>{feedback.delivery.openCount ?? 0}</strong></div>
                        </div>}
                    </div>
                </section>
            </aside>

            <section className={`bento-card ${styles.handwritingViewer}`} aria-labelledby="handwriting-viewer-title">
                <div className={styles.viewerHeader}>
                    <div>
                        <h2 id="handwriting-viewer-title">학생 풀이 필기</h2>
                        {reviewTarget && <Link className="btn btn-secondary" prefetch={false}
                            href={buildStudentResultHref(attempt.id, "report", reviewTarget.questionNumber)}>
                            {reviewTarget.questionNumber}번 풀이 렌즈 열기
                        </Link>}
                        <p>{canEdit && feedbackMarkupEnabled ? "학생 필기를 확인하고 교사 첨삭을 더할 수 있습니다."
                            : "제출 당시 필기와 교사 첨삭을 확인할 수 있습니다."}</p>
                    </div>
                    <div className={styles.viewModeGroup} role="group" aria-label="필기 표시 방식">
                        {([
                            ["student", "학생 필기"],
                            ["markup", "교사 첨삭"],
                            ["combined", "합쳐 보기"],
                        ] as const).map(([mode, label]) => (
                            <button
                                key={mode}
                                type="button"
                                className={`btn ${feedbackViewMode === mode ? "btn-primary" : "btn-secondary"}`}
                                onClick={() => onFeedbackViewModeChange(mode)}
                                aria-pressed={feedbackViewMode === mode}
                            >
                                {label}
                            </button>
                        ))}
                    </div>
                </div>
                <div className={styles.viewerBody}>
                    {!handwritingArchiveEnabled && !feedbackReturned ? (
                        <LockedFeaturePanel
                            title="학생 필기 보관"
                            description="Pro 이상에서는 이후 제출부터 PDF 필기를 자동으로 보관합니다."
                            previewItems={["문항별 필기 위치", "교사 첨삭", "합쳐 보기와 파일 저장"]}
                        />
                    ) : !attempt.handwritingArchived && !feedbackReturned ? (
                        <EmptyState title="저장된 필기가 없습니다" description="이 제출에는 보관된 필기 원본이 없습니다." />
                    ) : handwritingStatus === "error" && !feedbackReturned ? (
                        <ErrorState title="필기 원본을 불러오지 못했습니다" onRetry={onRetry} />
                    ) : (handwritingStatus === "idle" || handwritingStatus === "loading") && !feedbackReturned ? (
                        <EmptyState title="필기 원본을 불러오는 중입니다" description="PDF와 제출 시점의 필기 데이터를 준비하고 있습니다." />
                    ) : canShowReviewPdf ? (
                        <PDFViewer
                            file={pdfFile}
                            gradeMarks={gradeMarks}
                            forcePage={target?.region.page ?? requested?.pdfRegion?.page ?? requested?.pdfLocation?.page ?? requested?.pdfPage}
                            replay={replay}
                            onLoadSuccess={() => { }}
                            enableDrawing={canEditFeedbackMarkup}
                            readOnlyDrawings={!canEditFeedbackMarkup}
                            drawings={activeReviewDrawings}
                            onDrawingsChange={canEditFeedbackMarkup ? onTeacherMarkupChange : undefined}
                        />
                    ) : (
                        <ErrorState title="필기 원본을 표시할 수 없습니다" onRetry={onRetry} />
                    )}
                </div>
            </section>
        </div>
    );
}
