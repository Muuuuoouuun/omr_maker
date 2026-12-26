"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Columns2, X } from "lucide-react";
import { loadStudentCanonicalAttempt } from "@/app/actions/studentAttempts";
import { loadMyAttemptHandwriting } from "@/app/actions/studentExam";
import { downloadRemoteStudentHandwriting } from "@/lib/studentRemoteHandwritingClient";
import {
    studentTrustedOfficialReviewFromUnknown, type StudentAttemptQuestionResult as Row,
    type StudentReviewRecovery, type StudentTrustedOfficialReview,
} from "@/lib/studentAttemptHistoryContract";
import { getSession, getStudentSessionGeneration, getStudentSharedIdentityEpoch, STUDENT_SESSION_CHANGED_EVENT } from "@/utils/storage";
import { anchorStep, hasPriorAnchor, isInkComment, priorAnchorStep } from "@/lib/inkDiagnosis/feedback";
import { extractInkEvidence, resolveInkRegion } from "@/lib/inkDiagnosis/geometry";
import type { InkEvidence } from "@/lib/inkDiagnosis/types";
import type { Attempt, PdfDrawings, QuestionFeedbackComment } from "@/types/omr";
import InkLens, { InkOverview } from "./InkLens";
import ReturnedInk from "./ReturnedInk";
import styles from "./StudentInkPair.module.css";

type Props = {
    attempt: Attempt;
    comment: QuestionFeedbackComment;
    results: Row[];
    drawings: PdfDrawings;
    trustedReview?: StudentTrustedOfficialReview | null;
    serverRecovery?: StudentReviewRecovery | null;
    /** Organization of the server archive used for these exact current strokes. */
    currentRemote?: string | null;
};

function sameQuestion(first: Row, next: Row) {
    const a = first.pdfRegion, b = next.pdfRegion;
    return first.questionId === next.questionId && first.questionNumber === next.questionNumber
        && first.canonicalQuestionId === next.canonicalQuestionId
        && first.answerType === next.answerType && first.score === next.score && first.correctAnswer === next.correctAnswer
        && !!a && !!b && a.page === b.page && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

function exactResult(rows: Row[] | undefined, expected: Row) {
    const matches = rows?.filter(row => row.questionId === expected.questionId || row.questionNumber === expected.questionNumber);
    return matches?.length === 1 && sameQuestion(matches[0], expected)
        && matches[0].selectedAnswer === expected.selectedAnswer && matches[0].status === expected.status;
}

function currentTarget({ attempt, comment, results, drawings, trustedReview, serverRecovery, currentRemote }: Props) {
    const { retake } = attempt;
    const link = serverRecovery?.retake;
    if (typeof currentRemote !== "string" || !currentRemote.trim() || !link || !isInkComment(comment)
        || attempt.status !== "completed" || attempt.questionResultsSource
        || attempt.guestId || !attempt.studentId || attempt.studentId.startsWith("guest:") || attempt.identityType === "guest"
        || retake?.mode !== "wrong" || !/^[A-Za-z0-9_-]{1,256}$/.test(retake.sourceAttemptId)
        || retake.sourceAttemptId === attempt.id || !retake.questionIds?.includes(comment.questionId)) return;
    const review = studentTrustedOfficialReviewFromUnknown(trustedReview, attempt);
    const rows = review?.questionResults;
    const row = rows?.find(r => r.questionId === comment.questionId && r.questionNumber === comment.questionNumber);
    if (!rows || !row || !row.pdfRegion || row.status === "ungraded"
        || (row.canonicalQuestionId !== undefined && row.canonicalQuestionId !== attempt.examId + ":" + row.questionId)
        || !exactResult(results, row) || !exactResult(attempt.questionResults, row)
        || attempt.answers[row.questionId] !== row.selectedAnswer
        || rows.length !== retake.questionIds.length || rows.some(r => !retake.questionIds.includes(r.questionId))
        || link.targetCount !== rows.length || link.recoveredCount !== rows.filter(r => r.status === "correct").length
        || link.regressedCount !== 0) return;
    const region = resolveInkRegion(row, rows);
    if (!region) return;
    const evidence = extractInkEvidence(drawings, region);
    const focus = anchorStep(comment, evidence);
    if (focus) return { attempt, comment, sourceId: retake.sourceAttemptId, row, evidence, focus, currentRemote };
}

type Target = NonNullable<ReturnType<typeof currentTarget>>;
type SittingInk = { row: Row; evidence: InkEvidence; focus?: number };

function owner(target: Target) {
    const { attempt, currentRemote: org } = target;
    const session = getSession();
    if (!org || !session || session.isGuest || session.guestId || session.studentId !== attempt.studentId
        || session.identityType !== attempt.identityType || (attempt.studentProfileId && attempt.studentProfileId !== session.studentId)
        || (session.workspaceId && session.workspaceId !== org) || (attempt.organizationId && attempt.organizationId !== org)) return "";
    return JSON.stringify([org, session.studentId, session.createdAt, getStudentSessionGeneration(), getStudentSharedIdentityEpoch()]);
}

function subscribe(notify: () => void) {
    window.addEventListener(STUDENT_SESSION_CHANGED_EVENT, notify);
    window.addEventListener("storage", notify);
    window.addEventListener("pageshow", notify);
    return () => {
        window.removeEventListener(STUDENT_SESSION_CHANGED_EVENT, notify);
        window.removeEventListener("storage", notify);
        window.removeEventListener("pageshow", notify);
    };
}

async function earlierWork(target: Target, active: () => boolean): Promise<SittingInk | null> {
    const { attempt, sourceId, row, currentRemote } = target;
    // The general review client merges device-local artifacts. Request the
    // signed owner detail directly and never use a cached drawing or PDF.
    const result = await loadStudentCanonicalAttempt(sourceId);
    if (!active() || result.status !== "loaded") return null;
    const { attempt: first, handwritingRef: ref, recovery, trustedReview } = result.detail;
    if (first.id !== sourceId || first.status !== "completed" || first.retake || first.questionResultsSource
        || first.examId !== attempt.examId || first.studentId !== attempt.studentId || first.identityType !== attempt.identityType
        || first.groupId !== attempt.groupId || !(Date.parse(first.finishedAt) < Date.parse(attempt.finishedAt))
        || ref?.store !== "remote" || ref.kind !== "attempt_handwriting" || !ref.key?.trim() || ref.attemptId !== sourceId
        || ref.organizationId !== currentRemote || (ref.examId && ref.examId !== first.examId)) return null;

    // Source recovery spans siblings. A different retake may have recovered
    // this question, so display the grade of this retake only.
    const source = recovery?.source;
    if (!source || [...source.recoveredQuestionIds, ...source.unrecoveredQuestionIds]
        .filter(id => id === row.questionId).length !== 1
        || (row.status === "correct" && !source.recoveredQuestionIds.includes(row.questionId))) return null;
    const review = studentTrustedOfficialReviewFromUnknown(trustedReview, first);
    const prior = review?.questionResults.find(r => r.questionId === row.questionId);
    if (!review || !prior || (prior.status !== "wrong" && prior.status !== "unanswered")
        || !sameQuestion(prior, row) || !exactResult(first.questionResults, prior)) return null;
    const region = resolveInkRegion(prior, review.questionResults);
    if (!region) return null;
    const signed = await loadMyAttemptHandwriting(sourceId);
    if (!active() || signed.status !== "ok" || !signed.signedUrl) return null;
    const drawings = await downloadRemoteStudentHandwriting(signed.signedUrl);
    if (!active() || !drawings) return null;
    const evidence = extractInkEvidence(drawings, region);
    if (evidence.truncated || !evidence.steps.length) return null;
    const focus = priorAnchorStep(target.comment, sourceId, evidence) ?? undefined;
    return { row: prior, evidence, focus };
}

function Sitting({ title, row, evidence, focus, compact }: SittingInk & { title: string; compact: boolean }) {
    const [step, setStep] = useState(focus ?? null);
    return <section className={styles.sitting} aria-label={title}>
        <div className={styles.title}>
            <strong>{title}</strong>
            <span>{row.selectedAnswer == null ? "제출 없음" : "제출 " + row.selectedAnswer + (row.answerType ? "" : "번")}</span>
            <b data-correct={row.status === "correct"}>{row.status === "correct" ? "정답" : row.status === "wrong" ? "오답" : "미응답"}</b>
        </div>
        {compact ? <InkOverview evidence={evidence} focusStepId={focus} />
            : <InkLens evidence={evidence} selectedStepId={step} focusStepId={focus} onSelectStep={setStep} />}
    </section>;
}

function Pair({ target, identity }: { target: Target; identity: string }) {
    const [state, setState] = useState<"closed" | "loading" | "unavailable" | SittingInk>("closed");
    const [compact, setCompact] = useState(false);
    const card = useRef<HTMLDivElement>(null);
    const mounted = useRef(false);
    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);
    const opened = typeof state === "object";
    async function toggle() {
        if (opened) return setState("closed");
        const active = () => mounted.current && owner(target) === identity;
        if (state === "loading" || !active()) return;
        setState("loading");
        const prior = await earlierWork(target, active).catch(() => null);
        if (!active()) return;
        // The feedback card can also be a narrow sidebar on a large screen.
        const width = card.current?.clientWidth ?? 0;
        setCompact(width >= 185 && width < 480);
        setState(prior ?? "unavailable");
    }
    return <div className={styles.wrap} ref={card}>
        <button type="button" className={styles.toggle} aria-expanded={opened} aria-busy={state === "loading"}
            aria-disabled={state === "loading"} onClick={() => void toggle()}>
            {opened ? <X size={16} aria-hidden /> : <Columns2 size={16} aria-hidden />}
            {opened ? "비교 닫기" : state === "loading" ? "본시험 필기 확인 중…" : state === "unavailable" ? "다시 시도" : "본시험 필기와 비교"}
        </button>
        {state === "unavailable" && <small role="status">본시험 필기를 확인할 수 없어 이번 재시험 필기만 표시합니다.</small>}
        {opened && (hasPriorAnchor(target.comment)
            ? <small role="status">{state.focus
                ? `선생님이 짚은 본시험 ${state.focus}단계와 이번 재시험 ${target.focus}단계를 비교해 보세요.`
                : `본시험에서 선생님이 짚은 줄을 확인할 수 없어 이번 재시험 ${target.focus}단계만 표시했어요.`}</small>
            : <small>각 풀이의 단계 번호는 따로 매겼어요. 선생님이 짚은 곳은 이번 재시험 {target.focus}단계예요.</small>)}
        <div className={styles.columns} data-open={opened} data-compact={opened && compact}>
            {opened && <Sitting {...state} title="본시험" compact={compact} />}
            <Sitting title="이번 재시험" row={target.row} evidence={target.evidence} focus={target.focus}
                compact={opened && compact} />
        </div>
        {opened && <button type="button" className={styles.toggle} onClick={() => setCompact(!compact)}>
            {compact ? "단계별로 펼쳐 보기" : "두 풀이 한눈에 보기"}
        </button>}
    </div>;
}

export default function StudentInkPair(props: Props) {
    const { attempt, comment, results, drawings, currentRemote, trustedReview, serverRecovery } = props;
    const target = useMemo(() => currentTarget({ attempt, comment, results, drawings, currentRemote, trustedReview, serverRecovery }),
        [attempt, comment, results, drawings, currentRemote, trustedReview, serverRecovery]);
    const identity = useSyncExternalStore(subscribe, () => target ? owner(target) : "", () => "");
    if (!target) return <ReturnedInk comment={comment} results={results} drawings={drawings} retakeSourceId={attempt.retake?.sourceAttemptId} />;
    if (!identity) return <small role="status">학생 계정을 다시 확인한 뒤 풀이를 열어 주세요.</small>;
    return <Pair key={JSON.stringify([identity, attempt.id, attempt.examId, target.sourceId, comment.id, target.row.selectedAnswer])}
        identity={identity} target={target} />;
}
