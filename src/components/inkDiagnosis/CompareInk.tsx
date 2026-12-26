"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Columns2, X } from "lucide-react";
import type { Attempt, AttemptFeedback, PdfDrawings, QuestionResult } from "@/types/omr";
import type { InkEvidence } from "@/lib/inkDiagnosis/types";
import { anchorStep, hasPriorAnchor, isInkComment, MAX_INK_COMMENT, priorAnchorStep } from "@/lib/inkDiagnosis/feedback";
import { subjectGuide } from "@/lib/inkDiagnosis/coaching";
import { resolveInkSubject } from "@/lib/inkDiagnosis/resolveSubject";
import { compareInkPair, compareInkSittings, type InkSitting } from "@/lib/inkDiagnosis/retakes";
import { extractInkEvidence, resolveInkRegion } from "@/lib/inkDiagnosis/geometry";
import { formatKoreanDateTime } from "@/lib/pure";
import { buildStudentAttemptSeries, buildStudentResultHref, mergeSelectedAttemptIntoPeers } from "@/lib/studentResultHub";
import InkLens, { InkOverview } from "./InkLens";
import styles from "./CompareInk.module.css";

type Detail = { attempt: Attempt; drawings?: PdfDrawings; feedback?: AttemptFeedback | null };

export interface CompareInkProps {
    attempt: Attempt;
    row: QuestionResult;
    peers: readonly Attempt[];
    loadSitting: (attemptId: string) => Promise<Detail | null>;
    currentFeedback?: AttemptFeedback | null;
}

type Sources = Pick<CompareInkProps, "loadSitting" | "currentFeedback">;

function label(row: QuestionResult) {
    return row.status === "correct" ? "정답" : row.status === "wrong" ? "오답" : "미응답";
}

// The list is only a candidate picker. Neither matching names nor equal exam
// numbers establish that newly fetched records belong to that list.
function scope(a: Attempt) {
    return JSON.stringify([a.id, a.organizationId, a.studentProfileId, a.studentId, a.guestId,
        a.examId, a.finishedAt, a.retake?.sourceAttemptId, a.questionResultsFullEvidenceHash]);
}

// Archive availability can change without altering a graded submission.
function viewKey({ attempt }: InkSitting) {
    const ref = attempt.handwriting?.strokesRef ?? attempt.drawingsRef;
    return [scope(attempt), attempt.handwritingArchived, attempt.handwriting?.status, ref?.key, ref?.updatedAt];
}

type Prior = { attemptId: string; evidence: InkEvidence | null };

function teacherMark({ attempt, row }: Pick<InkSitting, "attempt" | "row">, evidence: InkEvidence | null,
    feedback?: AttemptFeedback | null, prior?: Prior) {
    if (!evidence || !feedback || feedback.attemptId !== attempt.id || feedback.examId !== attempt.examId
        || !feedback.organizationId || feedback.organizationId !== attempt.organizationId
        || (feedback.studentProfileId && feedback.studentProfileId !== (attempt.studentProfileId || attempt.studentId))
        || (feedback.status !== "draft" && feedback.status !== "returned")
        || !Array.isArray(feedback.questionComments)) return;
    // The editor maintains one active ink comment per question. A duplicate is
    // ambiguous. A similar stroke in the other sitting is never a substitute.
    const comments = feedback.questionComments.filter(c => c?.questionId === row.questionId
        && c.questionNumber === row.questionNumber && typeof c.id === "string" && isInkComment(c));
    if (comments.length !== 1) return;
    const comment = comments[0];
    if (typeof comment.body !== "string" || !comment.body.trim() || comment.body.length > MAX_INK_COMMENT) return;
    const step = anchorStep(comment, evidence);
    if (step === null) return;
    let priorStep: number | null = null;
    if (hasPriorAnchor(comment)) {
        // A later descendant can be compared with the root, but its linked
        // comment belongs to its direct predecessor, which may not be on screen.
        if (!prior?.evidence || attempt.retake?.sourceAttemptId !== prior.attemptId) return;
        priorStep = priorAnchorStep(comment, prior.attemptId, prior.evidence);
        if (priorStep === null) return;
    }
    return { step, priorStep, text: comment.body.trim(), returned: feedback.status === "returned" };
}

export function makeView(item: Pick<InkSitting, "attempt" | "row">, { drawings, feedback }: Detail, prior?: Prior) {
    const { attempt, row } = item;
    const timing = attempt.questionTimings?.find(t =>
        t.questionId === row.questionId && t.questionNumber === row.questionNumber);
    const seconds = row.timeSec ?? timing?.totalTimeSec;
    const region = resolveInkRegion(row, attempt.questionResults ?? []);
    const archived = attempt.handwritingArchived !== false && !!drawings;
    const evidence = archived && region ? extractInkEvidence(drawings, region) : null;
    return {
        time: seconds != null && Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds) : null,
        date: formatKoreanDateTime(attempt.finishedAt),
        result: label(row),
        correct: row.status === "correct",
        answer: row.selectedAnswer,
        evidence,
        mark: teacherMark(item, evidence, feedback, prior),
        unavailable: !archived ? "보관한 필기를 불러올 수 없습니다."
            : !region ? "문항 위치가 불분명해 원본 필기에서 확인해 주세요." : null,
        report: row.status !== "correct" ? buildStudentResultHref(attempt.id, "report", row.questionNumber) : null,
        fullPage: attempt.handwritingArchived && !evidence?.steps.length
            ? buildStudentResultHref(attempt.id, "handwriting", row.questionNumber) : null,
    };
}

async function loadPair(items: InkSitting[], original: InkSitting, retake: InkSitting, load: CompareInkProps["loadSitting"]) {
    const [first, next] = await Promise.all([load(original.attempt.id), load(retake.attempt.id)]);
    if (!first || !next || scope(first.attempt) !== scope(original.attempt) || scope(next.attempt) !== scope(retake.attempt)) {
        return null;
    }

    const row = first.attempt.questionResults?.find(q => q.questionId === original.row.questionId);
    if (!row || row.questionNumber !== original.row.questionNumber) return null;
    // Recheck grading and every link in the source chain, including intermediate
    // retakes. Their already loaded rows are enough; do not request their ink.
    const peers = items.filter(item => item !== original)
        .map(item => item === retake ? next.attempt : item.attempt);
    const verified = compareInkSittings(first.attempt, row, peers)?.items;
    const from = verified?.find(item => item.kind === "original" && item.attempt.id === first.attempt.id);
    const to = verified?.find(item => item.kind === "retake" && item.attempt.id === next.attempt.id);
    if (!from || !to) return null;

    const subject = resolveInkSubject(from.row, from.attempt.examTitle);
    const recovered = from.row.status === "wrong" && to.row.status === "correct"
        && subject !== "other" && subject === resolveInkSubject(to.row, to.attempt.examTitle);
    // Keep only the two question crops, matched comments and summary in component state.
    const before = makeView(from, first);
    return {
        before,
        after: makeView(to, next, { attemptId: from.attempt.id, evidence: before.evidence }),
        recoveredPrompt: recovered ? subjectGuide(subject).recovered : null,
        ...compareInkPair(from, to),
    };
}

type View = ReturnType<typeof makeView> & { linkedStep?: number | null };
type Pair = NonNullable<Awaited<ReturnType<typeof loadPair>>>;

function TeacherNote({ mark, compact }: { mark: NonNullable<View["mark"]>; compact: boolean }) {
    const [expanded, setExpanded] = useState(false);
    const limit = compact ? 55 : 180;
    const text = Array.from(mark.text.replace(/\s+/g, " "));
    const long = text.length > limit;
    return <div className={styles.note}>
        <div className={styles.line}>
            <strong>{mark.priorStep ? "재시험 연결 메모" : "선생님 표시"} · {mark.step}단계</strong>
            <span>{mark.returned ? "학생에게 반환됨" : "초안"}</span>
        </div>
        <p>{long && !expanded ? text.slice(0, limit).join("") + "…" : mark.text}</p>
        {long && <button type="button" className={styles.mode} aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}>{expanded ? "피드백 접기" : "피드백 더 보기"}</button>}
    </div>;
}

export function SittingView({ title, view, compact }: { title: string; view: View; compact: boolean }) {
    const [step, setStep] = useState<number | null>(null);
    const [showOriginal, setShowOriginal] = useState(false);
    const focus = showOriginal ? view.mark?.step : view.linkedStep ?? view.mark?.step;
    return <section className={styles.sitting} aria-label={title}>
        <div className={styles.line}>
            <strong>{title}</strong>
            <span className={view.correct ? styles.correct : styles.missed}>{view.result}</span>
            {!compact && view.answer != null && <span>제출 답 {view.answer}</span>}
            {!compact && view.time !== null && <span>풀이 {view.time}초</span>}
        </div>
        {!compact && <span className={styles.date}>{view.date}</span>}
        {view.evidence
            ? compact ? <InkOverview evidence={view.evidence} focusStepId={focus} />
                : <InkLens evidence={view.evidence} selectedStepId={step} onSelectStep={setStep} focusStepId={focus} />
            : <p className={styles.unavailable}>{view.unavailable}</p>}
        {view.linkedStep != null && <div className={styles.note}>
            <strong>재시험 메모와 연결된 표시 · {view.linkedStep}단계</strong>
            {view.mark && view.mark.step !== view.linkedStep && <button type="button" className={styles.mode}
                onClick={() => { setStep(null); setShowOriginal(!showOriginal); }}>
                {showOriginal ? `재시험 연결 표시 ${view.linkedStep}단계 보기` : `첫 응시 메모 ${view.mark.step}단계 보기`}
            </button>}
        </div>}
        {view.linkedStep != null && view.mark && <strong>첫 응시에 남긴 메모</strong>}
        {view.mark && <TeacherNote mark={view.mark} compact={compact} />}
        {view.report && <Link prefetch={false} href={view.report} aria-label={`${title} 오답 분석 열기`}>
            {!compact && `${title} `}오답 분석 열기 →
        </Link>}
        {view.fullPage && <Link prefetch={false} href={view.fullPage}>{title} 원본 필기 열기 →</Link>}
    </section>;
}

function timeChange({ before, after }: Pair) {
    if (before.time === null || after.time === null) return "풀이 시간 비교 불가";
    const diff = after.time - before.time;
    if (!diff) return "풀이 시간 동일";
    return `풀이 시간 ${Math.abs(diff)}초 ${diff < 0 ? "감소" : "증가"}`;
}

function Comparison({ items, original, retake, retakeName, loadSitting, currentFeedback }: Sources & {
    items: InkSitting[]; original: InkSitting; retake: InkSitting; retakeName: string;
}) {
    const [loaded, setLoaded] = useState<"idle" | "loading" | "error" | Pair>("idle");
    // A teacher may move, remove or return the active note while comparing.
    // Resolve it against the already verified crop without reading either archive again.
    const state = useMemo(() => {
        if (typeof loaded !== "object" || currentFeedback === undefined) return loaded;
        const live = (item: InkSitting, view: View, prior?: Prior) => item.isSelected
            ? { ...view, mark: teacherMark(item, view.evidence, currentFeedback, prior) } : view;
        const before = live(original, loaded.before);
        const after = live(retake, loaded.after, { attemptId: original.attempt.id, evidence: before.evidence });
        return { ...loaded, before, after };
    }, [loaded, currentFeedback, original, retake]);
    const [compact, setCompact] = useState(false);
    const open = typeof state === "object";
    const canCompare = open && !!state.before.evidence?.steps.length && !!state.after.evidence?.steps.length
        && !state.before.evidence.truncated && !state.after.evidence.truncated;
    const overview = canCompare && compact;
    const linkedStep = open ? state.after.mark?.priorStep : null;
    const linkKey = open && linkedStep != null ? `${linkedStep}:${state.after.mark?.step}` : "";
    async function toggle() {
        if (open) return setLoaded("idle");
        if (state === "loading") return;
        setLoaded("loading");
        setCompact(window.matchMedia?.("(max-width: 47rem)")?.matches ?? false);
        try {
            setLoaded(await loadPair(items, original, retake, loadSitting) ?? "error");
        } catch {
            setLoaded("error");
        }
    }
    return <>
        <button type="button" className={styles.toggle} aria-disabled={state === "loading"} aria-busy={state === "loading"} aria-expanded={open}
            onClick={() => void toggle()}>
            {open ? <X size={16} aria-hidden /> : <Columns2 size={16} aria-hidden />}
            {open ? "비교 닫기" : state === "loading" ? "필기 불러오는 중…" : state === "error" ? "다시 시도" : "필기 비교하기"}
        </button>
        {state === "error" && <p role="alert" className={styles.error}>두 응시 기록의 연결을 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.</p>}
        {open && <div className={styles.result}>
            <div className={styles.summary}>
                <strong>{state.observation}</strong>
                <span>{timeChange(state)}</span>
            </div>
            <div className={styles.columns} data-overview={overview}>
                <SittingView key={`first:${state.before.mark?.step}:${linkKey}`}
                    title="첫 응시" view={{ ...state.before, linkedStep }} compact={overview} />
                <SittingView key={`next:${state.after.mark?.step}:${linkKey}`}
                    title={`재시험 ${retakeName}`} view={state.after} compact={overview} />
            </div>
            {canCompare && <button type="button" className={styles.mode} onClick={() => setCompact(!compact)}>
                {overview ? "단계별로 펼쳐 보기" : "두 풀이 한눈에 보기"}
            </button>}
            <p className={styles.prompt}>{canCompare && state.recoveredPrompt ? state.recoveredPrompt : state.prompt}</p>
        </div>}
    </>;
}

// The report numbers every retake, even those that omitted this question.
// Use the series for labels only. Verified links still control what can open.
function reportOrdinals(attempt: Attempt, peers: readonly Attempt[]) {
    const series = buildStudentAttemptSeries(attempt, mergeSelectedAttemptIntoPeers(attempt, [...peers]));
    const ordinals = new Map<string, number | null>();
    for (const { attempt: { id }, kind, ordinal } of series) {
        ordinals.set(id, kind === "retake" && !ordinals.has(id) ? ordinal : null);
    }
    return ordinals;
}

function Picker({ items, selected, ordinals, ...sources }: Sources & {
    items: InkSitting[]; selected: InkSitting; ordinals: ReadonlyMap<string, number | null>;
}) {
    const original = items.find(item => item.kind === "original");
    const retakes = items.filter(item => item.kind === "retake");
    const [choice, setChoice] = useState<string | null>(null);
    const activeIndex = retakes.findIndex(item => item.isSelected);
    const index = Math.max(0, retakes.findIndex(item => choice ? item.attempt.id === choice : item === selected));
    const retake = retakes[index];
    if (!original || !retake) return null;
    function roundName(item: InkSitting) {
        const ordinal = ordinals.get(item.attempt.id);
        return ordinal == null ? `${formatKoreanDateTime(item.attempt.finishedAt)} 응시` : `${ordinal}회차`;
    }
    return <section className={styles.compare} aria-label="첫 응시와 재시험 필기 비교">
        <div className={styles.heading}>
            <strong>{original.row.questionNumber}번 · 첫 응시와 재시험</strong>
            {retakes.length > 1
                ? <select aria-label="비교할 재시험" value={retake.attempt.id}
                    onChange={event => setChoice(event.target.value)}>
                    {retakes.map(item => <option key={item.attempt.id} value={item.attempt.id}>
                        {ordinals.get(item.attempt.id) != null && `${roundName(item)} · `}
                        {label(item.row)} · {formatKoreanDateTime(item.attempt.finishedAt)}{item.isSelected && " (현재 보고서)"}
                    </option>)}
                </select>
                : <span>{formatKoreanDateTime(retake.attempt.finishedAt)} · {label(retake.row)}</span>}
            {activeIndex >= 0 && activeIndex !== index && <span role="status">
                현재 보고서는 재시험 {roundName(retakes[activeIndex])}입니다. 비교에는 {roundName(retake)}를 사용합니다.
            </span>}
        </div>
        <Comparison key={scope(retake.attempt)} original={original} retake={retake}
            items={items} retakeName={roundName(retake)} {...sources} />
    </section>;
}

export default function CompareInk({ attempt, row, peers, ...sources }: CompareInkProps) {
    const comparison = useMemo(() => {
        const verified = compareInkSittings(attempt, row, peers);
        return verified && { ...verified, ordinals: reportOrdinals(attempt, peers) };
    }, [attempt, row, peers]);
    if (!comparison) return null;
    const { items, selectedIndex, comparisonIndex } = comparison;
    const selected = items[selectedIndex].kind === "retake" ? items[selectedIndex] : items[comparisonIndex];
    return <Picker key={JSON.stringify([attempt.id, row.questionId, items.map(viewKey)])}
        items={items} selected={selected} ordinals={comparison.ordinals} {...sources} />;
}
