"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import MistakeHistory from "@/components/MistakeHistory";
import BrandLogo from "@/components/BrandLogo";
import StudentGuestRecoveryPanel from "@/components/StudentGuestRecoveryPanel";
import { Attempt, Exam } from "@/types/omr";
import { attemptBelongsToSession, getSession, type StudentSession } from "@/utils/storage";
import { readLocalExams } from "@/lib/omrPersistence";
import {
    loadStudentOfficialAttempts,
    safeExamStubFromStudentAttempt,
} from "@/lib/studentAttemptClient";
import { formatKoreanDateTime } from "@/lib/pure";
import { baseAttemptsOnly, buildAttemptScoreLookup, retakeAttemptsOnly } from "@/lib/attemptScores";
import { recentScoreTrend } from "@/lib/recentScoreTrend";
import { loadStudentReturnedFeedbackWithDevFallback } from "@/lib/studentFeedbackClient";
import {
    INITIAL_CAPACITY_EXCEEDED_ERROR,
    INITIAL_CAPACITY_REMEDIATION_KO,
    INITIAL_FEEDBACK_CAPACITY_REMEDIATION_KO,
} from "@/lib/initialOperationsPolicy";

type PeriodFilter = "all" | "30d" | "7d";
type SortMode = "recent" | "high" | "low";

const PAGE_SIZE = 10;

/** Score badge tone class — themed in globals.css (light + dark). */
function badgeForPct(p: number): string {
    if (p >= 80) return 'tone-success';
    if (p >= 60) return 'tone-amber';
    return 'tone-error';
}

export default function HistoryPage() {
    const [attempts, setAttempts] = useState<Attempt[]>([]);
    const [notebookAccess, setNotebookAccess] = useState<"local" | string[] | null>(null);
    const [exams, setExams] = useState<Exam[]>([]);
    const [session, setSession] = useState<StudentSession | null>(null);
    const [period, setPeriod] = useState<PeriodFilter>("all");
    const [sortMode, setSortMode] = useState<SortMode>("recent");
    const [page, setPage] = useState(1);
    const [now] = useState(() => Date.now());
    const [unreadFeedbackAttemptIds, setUnreadFeedbackAttemptIds] = useState<Set<string>>(() => new Set());
    const [loadState, setLoadState] = useState<"loading" | "ready" | "unauthenticated" | "capacity" | "error">("loading");
    const [capacityMessage, setCapacityMessage] = useState(INITIAL_CAPACITY_REMEDIATION_KO);
    const [loadErrorArea, setLoadErrorArea] = useState<"records" | "feedback">("records");
    const [retryKey, setRetryKey] = useState(0);

    useEffect(() => {
        let cancelled = false;
        const loadHistory = async () => {
            if (cancelled) return;
            setLoadState("loading");
            setCapacityMessage(INITIAL_CAPACITY_REMEDIATION_KO);
            setLoadErrorArea("records");
            const currentSession = getSession();
            setSession(currentSession);
            try {
                const [attemptResult, examResult] = await Promise.all([
                    currentSession
                        ? loadStudentOfficialAttempts(currentSession)
                        : Promise.resolve({ items: [], remoteLoaded: false, remoteStatus: undefined, remoteError: undefined }),
                    Promise.resolve({ items: readLocalExams() }),
                ]);
                if (cancelled) return;
                if (attemptResult.remoteStatus === "unauthorized") {
                    setAttempts([]);
                    setExams([]);
                    setUnreadFeedbackAttemptIds(new Set());
                    setLoadState("unauthenticated");
                    return;
                }
                if (attemptResult.remoteError === INITIAL_CAPACITY_EXCEEDED_ERROR) {
                    setCapacityMessage(INITIAL_CAPACITY_REMEDIATION_KO);
                    setLoadState("capacity");
                    return;
                }
                if (attemptResult.remoteStatus === "service_unavailable") {
                    setLoadState("error");
                    return;
                }
                const mine = currentSession
                    ? attemptResult.items.filter(attempt => attemptBelongsToSession(attempt, currentSession))
                    : [];
                const feedbackResult = currentSession?.studentId
                    ? await loadStudentReturnedFeedbackWithDevFallback(currentSession.studentId)
                    : { status: "loaded" as const, items: [] };
                if (cancelled) return;
                if (feedbackResult.status === "capacity_exceeded") {
                    setCapacityMessage(INITIAL_FEEDBACK_CAPACITY_REMEDIATION_KO);
                    setLoadState("capacity");
                    return;
                }
                if (feedbackResult.status === "unauthorized") {
                    setAttempts([]);
                    setExams([]);
                    setUnreadFeedbackAttemptIds(new Set());
                    setLoadState("unauthenticated");
                    return;
                }
                if (feedbackResult.status === "service_unavailable") {
                    setLoadErrorArea("feedback");
                    setLoadState("error");
                    return;
                }
                const returnedFeedback = feedbackResult.items;
                const officialAttemptExamIds = attemptResult.remoteLoaded
                    ? new Set(mine.map(attempt => attempt.examId))
                    : new Set<string>();
                const safeExams = examResult.items.filter(exam => !officialAttemptExamIds.has(exam.id));
                const knownExamIds = new Set(safeExams.map(exam => exam.id));
                mine.forEach(attempt => {
                    if (!knownExamIds.has(attempt.examId)) {
                        safeExams.push(safeExamStubFromStudentAttempt(attempt));
                        knownExamIds.add(attempt.examId);
                    }
                });
                setNotebookAccess(!attemptResult.remoteLoaded ? "local"
                    : "comparableRetakeIds" in attemptResult ? attemptResult.comparableRetakeIds ?? null : null);
                setAttempts(mine);
                setExams(safeExams);
                const myAttemptIds = new Set(mine.map(attempt => attempt.id));
                setUnreadFeedbackAttemptIds(new Set(
                    returnedFeedback
                        .filter(feedback => myAttemptIds.has(feedback.attemptId) && !feedback.delivery.firstOpenedAt)
                        .map(feedback => feedback.attemptId)
                ));
                setLoadState("ready");
            } catch (e) {
                console.error("Failed to load history", e);
                if (!cancelled) setLoadState("error");
            }
        };
        void loadHistory();
        return () => { cancelled = true; };
    }, [retryKey]);

    useEffect(() => {
        const refresh = () => setRetryKey(key => key + 1);
        const onVisibilityChange = () => {
            if (document.visibilityState === "visible") refresh();
        };
        window.addEventListener("focus", refresh);
        document.addEventListener("visibilitychange", onVisibilityChange);
        return () => {
            window.removeEventListener("focus", refresh);
            document.removeEventListener("visibilitychange", onVisibilityChange);
        };
    }, []);

    const examById = useMemo(() => (
        new Map(exams.map(exam => [exam.id, exam]))
    ), [exams]);

    const scoreByAttemptId = useMemo(() => (
        buildAttemptScoreLookup(attempts, examById)
    ), [attempts, examById]);
    const baseAttempts = useMemo(() => baseAttemptsOnly(attempts), [attempts]);
    const retakeAttempts = useMemo(() => retakeAttemptsOnly(attempts), [attempts]);

    // Summary uses original exams; retakes are tracked as separate recovery activity.
    const summary = useMemo(() => {
        if (baseAttempts.length === 0) {
            return { total: 0, retakeTotal: retakeAttempts.length, avgPct: 0, bestPct: 0, trend: [] as number[] };
        }
        const pcts = baseAttempts.map(attempt => scoreByAttemptId.get(attempt.id)?.scorePercent ?? 0);
        const avg = pcts.reduce((s, v) => s + v, 0) / pcts.length;
        const best = Math.max(...pcts);
        // Oldest → newest of the latest attempts, matching the "이전 → 최근" label.
        const trend = recentScoreTrend(baseAttempts, attempt => scoreByAttemptId.get(attempt.id)?.scorePercent ?? 0);
        return {
            total: baseAttempts.length,
            retakeTotal: retakeAttempts.length,
            avgPct: Math.round(avg),
            bestPct: Math.round(best),
            trend,
        };
    }, [baseAttempts, retakeAttempts.length, scoreByAttemptId]);

    // Apply period filter + sort.
    const visibleAttempts = useMemo(() => {
        const cutoff =
            period === "7d" ? now - 7 * 24 * 60 * 60 * 1000
                : period === "30d" ? now - 30 * 24 * 60 * 60 * 1000
                    : 0;
        const filtered = attempts.filter(a =>
            cutoff === 0 || new Date(a.finishedAt).getTime() >= cutoff
        );
        const sorted = [...filtered];
        if (sortMode === "recent") {
            sorted.sort((a, b) => new Date(b.finishedAt).getTime() - new Date(a.finishedAt).getTime());
        } else if (sortMode === "high") {
            sorted.sort((a, b) => (scoreByAttemptId.get(b.id)?.scorePercent ?? 0) - (scoreByAttemptId.get(a.id)?.scorePercent ?? 0));
        } else {
            sorted.sort((a, b) => (scoreByAttemptId.get(a.id)?.scorePercent ?? 0) - (scoreByAttemptId.get(b.id)?.scorePercent ?? 0));
        }
        return sorted;
    }, [attempts, period, sortMode, now, scoreByAttemptId]);

    // Reset pagination when filters change.
    useEffect(() => {
        // Pagination is derived from filter state and must reset after selection changes.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setPage(1);
    }, [period, sortMode]);

    const totalPages = Math.max(1, Math.ceil(visibleAttempts.length / PAGE_SIZE));
    const pageItems = visibleAttempts.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

    return (
        <div className="layout-main" style={{ minHeight: '100vh', background: 'var(--background)' }}>
            <header className="header student-history-header" style={{ background: 'var(--surface)', borderBottom: '1px solid var(--border)' }}>
                <div className="container header-content">
                    <BrandLogo />
                    <nav aria-label="학생 메뉴" className="student-history-nav">
                        <Link href="/student/dashboard" className="nav-link">
                            대시보드
                        </Link>
                        <Link href="/student/history" className="nav-link" aria-current="page" style={{ fontWeight: 'bold', color: 'var(--primary)' }}>
                            내 시험 기록
                        </Link>
                    </nav>
                </div>
            </header>

            <main className="container" style={{ padding: '2rem 1rem' }}>
                <StudentGuestRecoveryPanel />
                <h1 style={{ fontSize: '1.8rem', fontWeight: 700, marginBottom: '1rem', color: 'var(--foreground)' }}>
                    내 시험 기록
                </h1>

                {loadState === "ready" && session && attempts.length > 0 && (
                    <section className="student-history-identity mobile-section-stack" aria-label="학생 기록 상태">
                        <strong>{session.name} · {session.groupName || "소속 반 없음"}</strong>
                        <p>응시 완료 {summary.total}회 · 재시험 응시 {summary.retakeTotal}회</p>
                    </section>
                )}

                {loadState === "ready" && session && notebookAccess && attempts.length > 0 && (
                    <MistakeHistory attempts={attempts} scope={JSON.stringify([session.workspaceId, session.guestId || session.studentId])}
                        comparableRetakeIds={notebookAccess === "local" ? undefined : notebookAccess} />
                )}

                {loadState === "loading" ? (
                    <div role="status" aria-live="polite" style={{ textAlign: 'center', padding: '4rem 1rem', color: 'var(--muted)' }}>
                        시험 기록을 불러오는 중입니다.
                    </div>
                ) : loadState === "unauthenticated" ? (
                    <div role="alert" style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--foreground)', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '12px' }}>
                        <p style={{ fontSize: '1.05rem', fontWeight: 800 }}>로그인 세션이 만료되었습니다.</p>
                        <p style={{ color: 'var(--muted)', marginTop: '0.5rem' }}>학생 계정으로 다시 로그인하면 시험 기록을 이어서 볼 수 있습니다.</p>
                        <Link href={session?.workspaceId ? `/?role=student&workspace=${encodeURIComponent(session.workspaceId)}&next=${encodeURIComponent("/student/history")}` : "/?role=student&next=%2Fstudent%2Fhistory"} className="btn btn-primary" style={{ marginTop: '1.25rem', display: 'inline-flex' }}>
                            다시 로그인
                        </Link>
                    </div>
                ) : loadState === "capacity" ? (
                    <div role="alert" style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--foreground)', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '12px' }}>
                        <p style={{ fontSize: '1.05rem', fontWeight: 800 }}>초기 운영 지원 범위를 초과했습니다.</p>
                        <p style={{ color: 'var(--muted)', marginTop: '0.5rem' }}>{capacityMessage}</p>
                        <button type="button" className="btn btn-primary" onClick={() => setRetryKey(key => key + 1)} style={{ marginTop: '1.25rem' }}>
                            다시 시도
                        </button>
                    </div>
                ) : loadState === "error" ? (
                    <div role="alert" style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--foreground)', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '12px' }}>
                        <p style={{ fontSize: '1.05rem', fontWeight: 800 }}>
                            {loadErrorArea === "feedback" ? "피드백 알림을 불러오지 못했습니다." : "시험 기록을 불러오지 못했습니다."}
                        </p>
                        <p style={{ color: 'var(--muted)', marginTop: '0.5rem' }}>
                            {loadErrorArea === "feedback"
                                ? "기록은 남아 있지만 새 피드백 여부를 확인할 수 없습니다. 네트워크를 확인한 뒤 다시 시도해주세요."
                                : "네트워크와 로그인 상태를 확인한 뒤 다시 시도해주세요."}
                        </p>
                        <button type="button" className="btn btn-primary" onClick={() => setRetryKey(key => key + 1)} style={{ marginTop: '1.25rem' }}>
                            다시 시도
                        </button>
                    </div>
                ) : attempts.length === 0 ? (
                    <div className="student-history-empty-state" style={{ textAlign: 'center', padding: '2.25rem 1rem', color: 'var(--muted)', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: '12px' }}>
                        <p style={{ fontSize: '1.2rem' }}>
                            {session ? "아직 응시한 시험이 없습니다." : "로그인이 필요합니다."}
                        </p>
                        <Link href="/" className="btn btn-primary" style={{ marginTop: '1rem', display: 'inline-block' }}>
                            {session ? "시험 응시하러 가기" : "로그인하러 가기"}
                        </Link>
                    </div>
                ) : (
                    <section className="student-history-ready-flow">
                        {visibleAttempts.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--muted)', background: 'var(--surface)', borderRadius: '12px', border: '1px solid var(--border)' }}>
                                선택한 기간에 해당하는 응시 기록이 없습니다.
                            </div>
                        ) : (
                            <div className="student-history-record-list mobile-section-stack">
                                {pageItems.map((attempt) => {
                                    const score = scoreByAttemptId.get(attempt.id);
                                    const p = score?.scorePercent ?? 0;
                                    const badgeTone = badgeForPct(p);
                                    return (
                                        <Link
                                            key={attempt.id}
                                            href={`/student/review/${attempt.id}`}
                                            style={{
                                                textDecoration: 'none', color: 'inherit',
                                                display: 'block',
                                                background: 'var(--surface)',
                                                padding: '1.5rem',
                                                borderRadius: '12px',
                                                border: '1px solid var(--border)',
                                                boxShadow: 'var(--shadow-sm)',
                                                transition: 'transform 0.2s',
                                                cursor: 'pointer'
                                            }}
                                            className="history-card mobile-section-stack"
                                        >
                                            <div className="student-history-card-head">
                                                <h3>{attempt.examTitle}</h3>
                                                <div className="student-history-card-badges">
                                                    {unreadFeedbackAttemptIds.has(attempt.id) && (
                                                        <span className="tone-chip tone-primary" style={{ fontSize: '0.78rem', fontWeight: 900 }}>
                                                            새 피드백
                                                        </span>
                                                    )}
                                                    {attempt.retake && (
                                                        <span className="tone-chip tone-teal" style={{ fontSize: '0.78rem', fontWeight: 800 }}>
                                                            재시험 {attempt.retake.questionIds.length}문항
                                                        </span>
                                                    )}
                                                    <span className={`tone-chip ${badgeTone}`} style={{ fontSize: '0.8rem', fontWeight: 700 }}>
                                                        {Math.round(p)}%
                                                    </span>
                                                </div>
                                            </div>
                                            <div style={{ color: 'var(--muted)', fontSize: '0.9rem', display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                                                <span>응시일: {formatKoreanDateTime(attempt.finishedAt)}</span>
                                                <span aria-hidden="true">·</span>
                                                <span>{score?.earnedScore ?? attempt.score} / {score?.totalScore ?? attempt.totalScore} 점</span>
                                                {score?.source === "storedScore" && (
                                                    <>
                                                        <span aria-hidden="true">·</span>
                                                        <span>저장 점수 기준</span>
                                                    </>
                                                )}
                                            </div>
                                        </Link>
                                    );
                                })}
                            </div>
                        )}

                        {/* Pagination (only if >= 10 total filtered attempts) */}
                        {visibleAttempts.length >= PAGE_SIZE && totalPages > 1 && (
                            <div className="student-history-pagination mobile-action-row" style={{
                                marginTop: '1.5rem', display: 'flex', justifyContent: 'center',
                                alignItems: 'center', gap: '0.75rem',
                            }}>
                                <button
                                    className="btn btn-secondary"
                                    disabled={page <= 1}
                                    onClick={() => setPage(p => Math.max(1, p - 1))}
                                    style={{ fontSize: '0.85rem', opacity: page <= 1 ? 0.5 : 1 }}
                                >
                                    이전
                                </button>
                                <span style={{ fontSize: '0.9rem', color: 'var(--muted)', fontWeight: 600 }}>
                                    {page} / {totalPages}
                                </span>
                                <button
                                    className="btn btn-secondary"
                                    disabled={page >= totalPages}
                                    onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                                    style={{ fontSize: '0.85rem', opacity: page >= totalPages ? 0.5 : 1 }}
                                >
                                    다음
                                </button>
                            </div>
                        )}

                        {/* Summary row */}
                        <section className="history-summary-rail" aria-label="시험 기록 요약">
                            <div><span>평균</span><strong>{summary.avgPct}%</strong></div>
                            <div><span>원시험 응시</span><strong>{summary.total}회</strong></div>
                            <div><span>재시험 응시</span><strong>{summary.retakeTotal}회</strong></div>
                            <div>
                                <span>최근 흐름 (이전 → 최근)</span>
                                <strong className="is-trend">{summary.trend.length > 0 ? summary.trend.map(v => `${v}%`).join(' → ') : '-'}</strong>
                            </div>
                        </section>

                        {/* Filter controls */}
                        <div className="student-history-toolbar mobile-action-row" style={{
                            background: 'var(--surface)', padding: '0.85rem 1rem',
                            borderRadius: '12px', border: '1px solid var(--border)',
                            display: 'flex', flexWrap: 'wrap', gap: '1rem',
                            alignItems: 'center', marginBottom: '1rem',
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <label htmlFor="history-period" style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--muted)' }}>기간</label>
                                <select
                                    id="history-period"
                                    value={period}
                                    onChange={(e) => setPeriod(e.target.value as PeriodFilter)}
                                    style={{
                                        padding: '0.4rem 0.6rem', borderRadius: '8px',
                                        border: '1px solid var(--border)', fontSize: '0.85rem',
                                        background: 'var(--surface)', color: 'var(--foreground)', minHeight: '44px',
                                    }}
                                >
                                    <option value="all">전체</option>
                                    <option value="30d">최근 30일</option>
                                    <option value="7d">최근 7일</option>
                                </select>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                <label htmlFor="history-sort" style={{ fontSize: '0.8rem', fontWeight: 600, color: 'var(--muted)' }}>정렬</label>
                                <select
                                    id="history-sort"
                                    value={sortMode}
                                    onChange={(e) => setSortMode(e.target.value as SortMode)}
                                    style={{
                                        padding: '0.4rem 0.6rem', borderRadius: '8px',
                                        border: '1px solid var(--border)', fontSize: '0.85rem',
                                        background: 'var(--surface)', color: 'var(--foreground)', minHeight: '44px',
                                    }}
                                >
                                    <option value="recent">최신순</option>
                                    <option value="high">점수 높은순</option>
                                    <option value="low">점수 낮은순</option>
                                </select>
                            </div>
                            <div style={{ marginLeft: 'auto', fontSize: '0.8rem', color: 'var(--muted)' }}>
                                총 {visibleAttempts.length}건
                            </div>
                        </div>
                    </section>
                )}
            </main>
        </div>
    );
}
