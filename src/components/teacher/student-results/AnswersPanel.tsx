"use client";

import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import Link from "next/link";
import { buildStudentResultHref } from "@/lib/studentResultHub";
import { isMiss } from "@/lib/mistakeHistory";
import { ListChecks, MessageSquare, Send } from "lucide-react";
import StatusPill, { GradingEvidenceNote } from "@/components/dashboard/StatusPill";
import type { Attempt, Exam, QuestionResult } from "@/types/omr";
import type { AttemptGradingSource, AttemptScoreSummary } from "@/lib/premiumAnalytics";
import { formatKoreanDateTime } from "@/lib/pure";
import { hasGradableAttemptScore, safeScorePercent } from "@/lib/scoreUtils";
import styles from "./StudentResultHub.module.css";

export interface AnswerResultCounts {
    correctCount: number;
    incorrectCount: number;
    unansweredCount: number;
    ungradedCount: number;
}

interface AnswersPanelProps {
    attempt: Attempt;
    exam?: Exam;
    gradingSource?: AttemptGradingSource;
    questionResults: QuestionResult[];
    requestedQuestionNumber?: number | null;
    questionResultsLoading?: boolean;
    trackingEnabled?: boolean;
    counts: AnswerResultCounts;
    score?: AttemptScoreSummary;
    subQuestionFilter: "needs_review" | "all";
    onSubQuestionFilterChange: (filter: "needs_review" | "all") => void;
    onReviewSubQuestion: (questionId: number, subQuestionId: string, reviewed: boolean) => Promise<void>;
    savingSubQuestionKey: string | null;
    answerDrafts: Record<number, string>;
    onAnswerDraftChange: (questionId: number, value: string) => void;
    onAnswerStudentQuestion: (questionId: number) => Promise<void>;
    savingQuestionId: number | null;
}

const STATUS_META: Record<QuestionResult["status"], { label: string; color: string }> = {
    correct: { label: "정답", color: "var(--text-success)" },
    wrong: { label: "오답", color: "var(--text-error)" },
    unanswered: { label: "미응답", color: "var(--foreground)" },
    ungraded: { label: "미채점", color: "var(--foreground)" },
};

function formatAnswer(answer: number | undefined, numeric: boolean): string {
    if (typeof answer !== "number" || !Number.isFinite(answer) || answer <= 0) return "미응답";
    return numeric ? String(answer) : `${answer}번`;
}

function trackingLinks(attempt: Attempt, results: QuestionResult[]) {
    const links = new Map<number, string>();
    const seen = new Set<number>();
    const retake = attempt.retake;
    if (retake && (!retake.sourceAttemptId || retake.sourceAttemptId === attempt.id || !Array.isArray(retake.questionIds))) return links;
    const scope = retake && new Set(retake.questionIds);
    // SolutionTracking offers corrected answers only from the submitted retake.
    const corrected = scope && new Map(attempt.questionResults?.filter(row => row.status === "correct")
        .map(row => [row.questionId, row.questionNumber]));
    for (const row of results) {
        const number = row.questionNumber;
        // The report uses the printed number, so ambiguous numbers cannot
        // safely select a row, even if a filter hides the other result.
        if (seen.has(number)) {
            links.delete(number);
            continue;
        }
        seen.add(number);
        if (!Number.isSafeInteger(number) || number < 1
            || row.attemptId !== attempt.id || row.examId !== attempt.examId
            || row.organizationId !== attempt.organizationId || row.studentId !== attempt.studentId
            || row.studentProfileId !== attempt.studentProfileId
            || (row.retakeSourceAttemptId && row.retakeSourceAttemptId !== retake?.sourceAttemptId)
            || (row.retakeMode && row.retakeMode !== retake?.mode)
            || (scope && !scope.has(row.questionId))) continue;
        if (isMiss(row) || (row.status === "correct" && corrected?.get(row.questionId) === number)) {
            links.set(number, buildStudentResultHref(attempt.id, "report", number));
        }
    }
    return links;
}

function formatQuestionTime(totalSec?: number): string {
    if (typeof totalSec !== "number" || !Number.isFinite(totalSec) || totalSec <= 0) return "";
    if (totalSec < 60) return `${totalSec}초`;
    const minutes = Math.floor(totalSec / 60);
    const seconds = totalSec % 60;
    return seconds > 0 ? `${minutes}분 ${seconds}초` : `${minutes}분`;
}

function SmallStat({ label, value, accent, textColor }: { label: string; value: number; accent: string; textColor: string }) {
    return (
        <div style={{ background: `color-mix(in srgb, ${accent} 8%, var(--surface))`, border: `1px solid color-mix(in srgb, ${accent} 20%, var(--border))`, borderRadius: "var(--radius-md)", padding: "0.7rem", textAlign: "center" }}>
            <div style={{ fontSize: "0.72rem", color: "var(--foreground)", fontWeight: 800, marginBottom: "0.15rem" }}>{label}</div>
            <div style={{ color: textColor, fontWeight: 900, fontSize: "1.1rem" }}>{value}</div>
        </div>
    );
}

function QuestionAnswerRow({ result, timeSec, targeted, targetRef, trackingHref }: {
    trackingHref?: string; result: QuestionResult; timeSec?: number; targeted: boolean; targetRef?: Ref<HTMLElement>;
}) {
    const status = STATUS_META[result.status];
    const timeLabel = formatQuestionTime(result.timeSec ?? timeSec);
    const numeric = result.answerType === "numeric";

    return (
        <article ref={targetRef} tabIndex={targeted ? -1 : undefined} aria-label={`${result.questionNumber}번 문항${targeted ? " · 선택한 분석 근거" : ""}`} style={{ scrollMarginTop: "6rem", outline: targeted ? "2px solid var(--primary)" : undefined, display: "grid", gap: "0.35rem", padding: "0.75rem", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", background: "var(--surface)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.7rem", flexWrap: "wrap" }}>
                <strong style={{ fontSize: "0.86rem" }}>{result.questionNumber}번</strong>
                <span style={{ color: status.color, fontSize: "0.75rem", fontWeight: 900 }}>{status.label}</span>
            </div>
            <div style={{ color: "var(--muted)", fontSize: "0.78rem", fontWeight: 700 }}>
                {numeric ? "입력" : "선택"} {formatAnswer(result.selectedAnswer, numeric)}
                {result.correctAnswer !== undefined && ` · 정답 ${formatAnswer(result.correctAnswer, numeric)}`}
            </div>
            <div style={{ display: "flex", gap: "0.75rem", color: "var(--muted)", fontSize: "0.72rem", fontWeight: 700, flexWrap: "wrap" }}>
                <span>점수 {result.earnedScore}/{result.score}</span>
                {timeLabel && <span>풀이 {timeLabel}</span>}
                {trackingHref && (
                    <Link prefetch={false} href={trackingHref}
                        aria-label={`${result.questionNumber}번 풀이 추적`} style={{ color: "var(--text-primary)" }}>풀이 추적 →</Link>
                )}
            </div>
        </article>
    );
}

export default function AnswersPanel({
    attempt,
    exam,
    gradingSource,
    questionResults,
    requestedQuestionNumber = null,
    questionResultsLoading = false,
    trackingEnabled,
    counts,
    score,
    subQuestionFilter,
    onSubQuestionFilterChange,
    onReviewSubQuestion,
    savingSubQuestionKey,
    answerDrafts,
    onAnswerDraftChange,
    onAnswerStudentQuestion,
    savingQuestionId,
}: AnswersPanelProps) {
    const [wrongOnly, setWrongOnly] = useState(false);
    const targetRef = useRef<HTMLElement>(null);
    const validRequestedNumber = Number.isSafeInteger(requestedQuestionNumber) && (requestedQuestionNumber ?? 0) > 0
        ? requestedQuestionNumber : null;
    const matchingResults = validRequestedNumber === null ? [] : questionResults.filter(result => result.questionNumber === validRequestedNumber);
    const target = matchingResults.length === 1 ? matchingResults[0] : undefined;
    const targetQuestionId = target?.questionId;
    useEffect(() => {
        if (targetQuestionId === undefined || questionResultsLoading) return;
        const element = targetRef.current;
        element?.focus({ preventScroll: true });
        element?.scrollIntoView?.({ block: "center", behavior: "auto" });
    }, [attempt.id, validRequestedNumber, targetQuestionId, questionResultsLoading]);
    const currentPercent = score?.scorePercent ?? safeScorePercent(attempt.score, attempt.totalScore);
    const currentEarnedScore = score?.earnedScore ?? attempt.score;
    const currentTotalScore = score?.totalScore ?? attempt.totalScore;
    const hasGradableScore = hasGradableAttemptScore({ totalScore: currentTotalScore, scorePercent: currentPercent });
    const visibleQuestionResults = wrongOnly
        ? questionResults.filter(result => result.status === "wrong" || result.status === "unanswered" || result === target)
        : questionResults;
    const wrongQuestionCount = questionResults.filter(result => result.status === "wrong" || result.status === "unanswered").length;
    const timingByQuestionId = useMemo(
        () => new Map((attempt.questionTimings || []).map(timing => [timing.questionId, timing.totalTimeSec])),
        [attempt.questionTimings],
    );
    const links = useMemo(() => trackingEnabled && !questionResultsLoading && attempt.status === "completed"
        ? trackingLinks(attempt, questionResults) : undefined, [attempt, questionResults, questionResultsLoading, trackingEnabled]);

    const subQuestionRows = (exam?.questions || []).flatMap(question => (question.subQuestions || []).map(subQuestion => ({
        question,
        subQuestion,
        answer: attempt.subQuestionAnswers?.[question.id]?.[subQuestion.id],
    })));
    const answeredSubQuestionRows = subQuestionRows.filter(row => !!row.answer?.body);
    const pendingSubQuestionCount = answeredSubQuestionRows.filter(row => row.answer?.reviewStatus !== "reviewed").length;
    const visibleSubQuestionRows = subQuestionFilter === "needs_review"
        ? answeredSubQuestionRows.filter(row => row.answer?.reviewStatus !== "reviewed")
        : subQuestionRows;

    const studentQuestions = attempt.studentQuestions || [];
    const pendingQuestionCount = studentQuestions.filter(note => note.status !== "answered").length;
    const answeredQuestionCount = studentQuestions.length - pendingQuestionCount;

    return (
        <div className={styles.panelStack}>
            <section className="bento-card" style={{ padding: "1.25rem" }} aria-labelledby="answer-summary-title">
                <div id="answer-summary-title" style={{ fontSize: "0.75rem", fontWeight: 800, color: "var(--muted)", letterSpacing: "0.08em", marginBottom: "0.6rem" }}>제출 채점 요약</div>
                <div style={{ display: "flex", alignItems: "baseline", gap: "0.6rem", flexWrap: "wrap" }}>
                    <strong style={{ fontSize: "2.3rem", color: "var(--primary)", lineHeight: 1 }}>{hasGradableScore ? `${currentPercent}%` : "미채점"}</strong>
                    {hasGradableScore && <span style={{ color: "var(--muted)", fontWeight: 800 }}>{currentEarnedScore} / {currentTotalScore}점</span>}
                </div>
                <GradingEvidenceNote source={gradingSource} />
                <div className={styles.statGrid} style={{ gridTemplateColumns: `repeat(${counts.ungradedCount > 0 ? 4 : 3}, minmax(0, 1fr))` }}>
                    <SmallStat label="정답" value={counts.correctCount} accent="var(--success)" textColor="var(--text-success)" />
                    <SmallStat label="오답" value={counts.incorrectCount} accent="var(--error)" textColor="var(--text-error)" />
                    <SmallStat label="미응답" value={counts.unansweredCount} accent="var(--muted)" textColor="var(--foreground)" />
                    {counts.ungradedCount > 0 && <SmallStat label="미채점" value={counts.ungradedCount} accent="var(--muted)" textColor="var(--foreground)" />}
                </div>
            </section>

            <section className="bento-card" style={{ padding: "1.25rem" }} aria-labelledby="all-answers-title">
                <div className={styles.sectionHeading}>
                    <h2 id="all-answers-title"><ListChecks size={18} aria-hidden="true" /> 전체 문항 답안</h2>
                    <div className={styles.filterGroup} role="group" aria-label="문항 결과 필터">
                        <button type="button" className={`btn ${wrongOnly ? "btn-secondary" : "btn-primary"}`} onClick={() => setWrongOnly(false)} aria-pressed={!wrongOnly}>전체 {questionResults.length}</button>
                        <button type="button" className={`btn ${wrongOnly ? "btn-primary" : "btn-secondary"}`} onClick={() => setWrongOnly(true)} aria-pressed={wrongOnly}>오답/미응답 {wrongQuestionCount}</button>
                    </div>
                </div>
                {validRequestedNumber !== null ? (
                    <p role="status" className={styles.emptyText}>
                        {questionResultsLoading ? `${validRequestedNumber}번 문항 기록을 불러오는 중입니다.`
                            : !target ? `${validRequestedNumber}번 문항 기록을 확인할 수 없습니다. 아래 답안 목록에서 확인해 주세요.`
                                : `${validRequestedNumber}번 문항은 개념 분석에서 선택한 근거입니다.${wrongOnly && target.status !== "wrong" && target.status !== "unanswered" ? " 선택한 문항은 필터와 함께 표시합니다." : ""}`}
                    </p>
                ) : null}
                {visibleQuestionResults.length > 0 ? (
                    <div className={styles.rowList}>
                        {visibleQuestionResults.map(result => (
                            <QuestionAnswerRow key={result.questionId} result={result}
                                trackingHref={links?.get(result.questionNumber)} timeSec={timingByQuestionId.get(result.questionId)}
                                targeted={result === target} targetRef={result === target ? targetRef : undefined} />
                        ))}
                    </div>
                ) : (
                    <p className={styles.emptyText}>{questionResults.length > 0 ? "표시할 오답 또는 미응답이 없습니다." : "현재 시험 정보에서 확인할 수 있는 문항 결과가 없습니다."}</p>
                )}
            </section>

            <section className="bento-card" style={{ padding: "1.25rem" }} aria-labelledby="subquestion-review-title">
                <div className={styles.sectionHeading}>
                    <div>
                        <h2 id="subquestion-review-title">심화 응답 검토</h2>
                        <p>응답 {answeredSubQuestionRows.length}/{subQuestionRows.length} · 검토 필요 {pendingSubQuestionCount}</p>
                    </div>
                    <div className={styles.filterGroup} role="group" aria-label="심화 응답 필터">
                        <button type="button" className={`btn ${subQuestionFilter === "needs_review" ? "btn-primary" : "btn-secondary"}`} onClick={() => onSubQuestionFilterChange("needs_review")} aria-pressed={subQuestionFilter === "needs_review"}>검토 필요</button>
                        <button type="button" className={`btn ${subQuestionFilter === "all" ? "btn-primary" : "btn-secondary"}`} onClick={() => onSubQuestionFilterChange("all")} aria-pressed={subQuestionFilter === "all"}>전체</button>
                    </div>
                </div>
                {visibleSubQuestionRows.length > 0 ? (
                    <div className={styles.rowList}>
                        {visibleSubQuestionRows.map(({ question, subQuestion, answer }) => {
                            const key = `${question.id}:${subQuestion.id}`;
                            return (
                                <article key={key} style={{ padding: "0.75rem", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", background: "var(--background)" }}>
                                    <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", alignItems: "start" }}>
                                        <strong style={{ fontSize: "0.82rem" }}>{question.number}번 · {subQuestion.prompt}</strong>
                                        <span style={{ color: answer?.reviewStatus === "reviewed" ? "var(--text-success)" : answer ? "var(--text-warning)" : "var(--foreground)", fontSize: "0.7rem", fontWeight: 900, whiteSpace: "nowrap" }}>{answer?.reviewStatus === "reviewed" ? "검토 완료" : answer ? "검토 필요" : "미응답"}</span>
                                    </div>
                                    <div style={{ marginTop: "0.45rem", whiteSpace: "pre-wrap", fontSize: "0.82rem", lineHeight: 1.55, color: answer ? "var(--foreground)" : "var(--muted)" }}>{answer?.body || "작성된 응답이 없습니다."}</div>
                                    {subQuestion.answerGuide && <div style={{ marginTop: "0.45rem", paddingTop: "0.45rem", borderTop: "1px dashed var(--border)", fontSize: "0.72rem", color: "var(--muted)" }}>교사용 가이드: {subQuestion.answerGuide}</div>}
                                    {answer && (
                                        <button type="button" className="btn btn-secondary" disabled={savingSubQuestionKey === key} onClick={() => void onReviewSubQuestion(question.id, subQuestion.id, answer.reviewStatus !== "reviewed")} style={{ width: "100%", marginTop: "0.55rem", fontSize: "0.74rem" }}>
                                            {savingSubQuestionKey === key ? "저장 중..." : answer.reviewStatus === "reviewed" ? "검토 필요로 되돌리기" : "검토 완료"}
                                        </button>
                                    )}
                                </article>
                            );
                        })}
                    </div>
                ) : (
                    <p className={styles.emptyText}>{subQuestionRows.length > 0 ? "검토가 필요한 심화 응답이 없습니다." : "이 시험에는 심화 응답 문항이 없습니다."}</p>
                )}
            </section>

            <section className="bento-card" style={{ padding: "1.25rem" }} aria-labelledby="student-questions-title">
                <div className={styles.sectionHeading}>
                    <h2 id="student-questions-title"><MessageSquare size={18} aria-hidden="true" /> 학생 질문</h2>
                    <StatusPill
                        label={`대기 ${pendingQuestionCount} · 답변 ${answeredQuestionCount}`}
                        size="sm"
                        style={{
                            color: "var(--text-primary)",
                            background: "color-mix(in srgb, var(--primary) 11%, var(--surface))",
                            border: "none",
                        }}
                    />
                </div>
                {studentQuestions.length > 0 ? (
                    <div className={styles.rowList}>
                        {studentQuestions.map(note => (
                            <article key={note.questionId} style={{ padding: "0.8rem", borderRadius: "var(--radius-md)", border: `1px solid ${note.status === "answered" ? "#bbf7d0" : "#99f6e4"}`, background: note.status === "answered" ? "#f0fdf4" : "#f0fdfa", color: "#0f172a" }}>
                                <div style={{ display: "flex", justifyContent: "space-between", gap: "0.5rem", marginBottom: "0.3rem", flexWrap: "wrap" }}>
                                    <strong style={{ fontSize: "0.86rem" }}>{note.questionNumber}번 질문</strong>
                                    <span style={{ color: "#64748b", fontSize: "0.7rem", fontWeight: 700 }}>{formatKoreanDateTime(note.createdAt)}</span>
                                </div>
                                <div style={{ color: "#334155", fontSize: "0.82rem", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{note.body}</div>
                                {note.status === "answered" && note.answer && (
                                    <div style={{ marginTop: "0.55rem", padding: "0.65rem", borderRadius: "var(--radius-sm)", background: "white", border: "1px solid #e2e8f0" }}>
                                        <div style={{ color: "#047857", fontWeight: 800, fontSize: "0.74rem", marginBottom: "0.25rem" }}>내 답변 · {formatKoreanDateTime(note.answer.createdAt)}</div>
                                        <div style={{ color: "#334155", fontSize: "0.82rem", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{note.answer.body}</div>
                                    </div>
                                )}
                                <label style={{ display: "grid", gap: "0.35rem", marginTop: "0.6rem", color: "#334155", fontSize: "0.74rem", fontWeight: 800 }}>
                                    {note.status === "answered" ? "답변 수정" : "교사 답변"}
                                    <textarea
                                        className={styles.replyTextarea}
                                        value={answerDrafts[note.questionId] || ""}
                                        onChange={event => onAnswerDraftChange(note.questionId, event.target.value.slice(0, 500))}
                                        placeholder={note.status === "answered" ? "답변을 고치려면 새로 입력하세요." : "학생에게 보낼 답변을 입력하세요."}
                                        rows={3}
                                    />
                                </label>
                                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "0.45rem" }}>
                                    <button type="button" className="btn btn-primary" disabled={!(answerDrafts[note.questionId] || "").trim() || savingQuestionId === note.questionId} onClick={() => void onAnswerStudentQuestion(note.questionId)} style={{ fontSize: "0.78rem", display: "inline-flex", alignItems: "center", gap: "0.35rem" }}>
                                        <Send size={13} aria-hidden="true" />
                                        {savingQuestionId === note.questionId ? "저장 중..." : note.status === "answered" ? "답변 수정" : "답변 보내기"}
                                    </button>
                                </div>
                            </article>
                        ))}
                    </div>
                ) : (
                    <p className={styles.emptyText}>학생이 남긴 질문이 없습니다.</p>
                )}
            </section>
        </div>
    );
}
