"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { loadPriorInkFocus } from "@/app/actions/inkFocusHistory";
import { canonicalUtcTimestampMicrosecondKey as time } from "@/lib/canonicalCollectionContract";
import { buildCanonicalQuestionResultEvidence } from "@/lib/canonicalQuestionResultManifest";
import { isInkComment, MAX_INK_COMMENT } from "@/lib/inkDiagnosis/feedback";
import {
    focusOptions, focusSubject, validInkFocus, type InkFocus, type InkFocusHistory as Result,
} from "@/lib/inkDiagnosis/focus";
import { resolveInkRegion } from "@/lib/inkDiagnosis/geometry";
import { resolveInkSubject } from "@/lib/inkDiagnosis/resolveSubject";
import { compareInkSittings } from "@/lib/inkDiagnosis/retakes";
import { isMiss } from "@/lib/mistakeHistory";
import { getAttemptQuestionResults } from "@/lib/premiumAnalytics";
import { formatKoreanDateTime } from "@/lib/pure";
import { canonicalQuestionIdFor } from "@/lib/questionBank";
import { buildStudentResultHref } from "@/lib/studentResultHub";
import { questionAnswerMax, type Attempt, type QuestionFeedbackComment, type QuestionResult } from "@/types/omr";
import styles from "./InkFocusHistory.module.css";

type Props = {
    attempt: Attempt;
    row: QuestionResult;
    history: readonly Attempt[];
    comment?: QuestionFeedbackComment;
    readOnly?: boolean;
    disabled: boolean;
    onChange(next: QuestionFeedbackComment): void;
};

function registered(a: Attempt) {
    const start = time(a.startedAt);
    return a.status === "completed" && !a.questionResultsSource && a.identityType === "registered" && !a.guestId
        && !!a.studentId && a.studentId === a.studentProfileId && !/^guest:/i.test(a.studentId)
        && [a.id, a.examId, a.studentId, a.organizationId].every(id => !!id && id.trim() === id)
        && !!start && time(a.finishedAt) >= start;
}

// The action returns locators only. Recheck the exact graded row in the
// teacher's current history before showing any exam title, grade or link.
function submitted(a: Attempt, id: number, number: number, history: readonly Attempt[]) {
    try {
        if (!registered(a) || !a.answers || !a.questionResults?.length) return;
        const rows = getAttemptQuestionResults({ id: a.examId, title: a.examTitle, createdAt: a.startedAt, questions: [] }, a);
        const row = rows.find(r => r.questionId === id);
        if (!row || row.questionNumber !== number || rows.some(r => r !== row && r.questionNumber === number)
            || row.canonicalQuestionId !== canonicalQuestionIdFor(a.examId, id)
            || row.selectedAnswer !== a.answers[id] || !row.correctAnswer
            || Math.max(row.correctAnswer, row.selectedAnswer ?? 0) > questionAnswerMax(row)
            || row.retakeSourceAttemptId !== a.retake?.sourceAttemptId || row.retakeMode !== a.retake?.mode) return;
        const region = resolveInkRegion(row, rows);
        if (!region) return;
        if (!a.retake) return isMiss(row) ? row : undefined;
        if (a.retake.mode !== "wrong" || !a.retake.questionIds.includes(id)) return;
        const peers = history.filter(p => p.examId === a.examId && p.studentId === a.studentId
            && p.organizationId === a.organizationId && registered(p));
        const pair = compareInkSittings(a, row, peers);
        const source = pair?.items.find(item => item.attempt.id === a.retake?.sourceAttemptId);
        if (!source || !isMiss(source.row) || time(source.attempt.finishedAt) > time(a.startedAt)
            || peers.filter(p => p.id === source.attempt.id).length !== 1
            || resolveInkSubject(source.row, source.attempt.examTitle) !== resolveInkSubject(row, a.examTitle)) return;
        const original = source.attempt.questionResults!;
        const prior = resolveInkRegion(source.row, original);
        const misses = original.filter(isMiss);
        const requested = new Set(a.retake.questionIds);
        if (prior && prior.page === region.page && prior.x === region.x && prior.y === region.y
            && prior.width === region.width && prior.height === region.height
            && misses.length === requested.size && misses.every(item => requested.has(item.questionId))) return row;
    } catch {
        return;
    }
}

type Target = Pick<Props, "attempt" | "row" | "history" | "disabled"> & { focus: InkFocus };

function matchedRows({ attempt, history, focus }: Pick<Target, "attempt" | "history" | "focus">, result: Result) {
    if (result.status !== "ok" || !Array.isArray(result.matches)) return;
    const wanted = new Set(result.matches.map(m => m?.attemptId));
    const indexed = new Map<string, Attempt | null>();
    for (const peer of history) {
        if (wanted.has(peer.id)) indexed.set(peer.id, indexed.has(peer.id) ? null : peer);
    }
    const seen = new Set<string>();
    return result.matches.flatMap(ref => {
        const prior = indexed.get(ref?.attemptId);
        if (!prior || prior.examId !== ref.examId || prior.id === attempt.id || prior.examId === attempt.examId
            || prior.organizationId !== attempt.organizationId || prior.studentId !== attempt.studentId
            || time(prior.finishedAt) >= time(attempt.startedAt)) return [];
        const key = JSON.stringify([prior.id, ref.questionId]);
        if (seen.has(key)) return [];
        const row = submitted(prior, ref.questionId, ref.questionNumber, history);
        if (!row || resolveInkSubject(row, prior.examTitle) !== focusSubject(focus)) return [];
        seen.add(key);
        return [{ prior, row, key }];
    });
}

function Lookup(props: Target) {
    const { attempt, row, focus, history, disabled } = props;
    const [state, setState] = useState<"idle" | "loading" | Result>("idle");
    const matches = useMemo(() => typeof state === "object" ? matchedRows({ attempt, history, focus }, state) : undefined,
        [attempt, history, focus, state]);
    async function load() {
        if (disabled || state === "loading") return;
        setState("loading");
        try {
            const result = await loadPriorInkFocus({ attemptId: attempt.id, questionId: row.questionId, focus });
            setState(result?.status === "ok" && Array.isArray(result.matches) ? result : { status: "unavailable" });
        } catch {
            setState({ status: "unavailable" });
        }
    }
    return <>
        <button type="button" className="btn btn-secondary" disabled={disabled || state === "loading"}
            onClick={() => void load()}>이 기준의 이전 풀이 찾기</button>
        {state === "loading" && <small role="status">이전 시험에서 같은 기준을 찾고 있습니다.</small>}
        {typeof state === "object" && state.status === "unavailable" &&
            <small role="alert">이전 풀이를 확인하지 못했습니다. 다시 시도해 주세요.</small>}
        {typeof state === "object" && state.status === "ok" && matches && <>
            <small role="status">{matches.length
                ? `선생님이 같은 기준을 남긴 이전 풀이 ${matches.length}건입니다.`
                : "이 기준으로 확인된 이전 풀이가 없습니다."}
                {(state.limited || matches.length < state.matches.length) && " 일부 기록만 확인했습니다."}</small>
            {matches.map(({ prior, row: previous, key }) =>
                <Link key={key} prefetch={false} target="_blank" rel="noopener noreferrer"
                    href={buildStudentResultHref(prior.id, "report", previous.questionNumber)}>
                    <span>{prior.examTitle} · {previous.questionNumber}번</span>
                    <small>{previous.status === "correct" ? "정답" : previous.status === "wrong" ? "오답" : "미응답"}
                        {prior.retake && " · 재시험"}{!prior.handwritingArchived && " · 보관 필기 없음"} · {formatKoreanDateTime(prior.finishedAt)} · 새 탭</small>
                </Link>)}
        </>}
    </>;
}

type Options = ReturnType<typeof focusOptions>;

function Criteria({ options, saved, ...props }: Props & { options: Options; saved?: InkFocus }) {
    const { comment, readOnly, disabled, onChange } = props;
    const [choice, setChoice] = useState<InkFocus | undefined>(saved);
    const [alternate, setAlternate] = useState(false);
    const selected = options.find(option => option.value === choice);
    const fixed = readOnly && options.find(option => option.value === saved);
    return <div className={styles.criteria}>
        {fixed && <div className={styles.actions}>
            <strong>반환한 기준 · {fixed.label}</strong>
            <button type="button" className={styles.remove} disabled={disabled} aria-expanded={alternate}
                onClick={() => { setChoice(saved); setAlternate(!alternate); }}>
                {alternate ? "반환한 기준으로 돌아가기" : "다른 기준으로 찾기"}
            </button>
        </div>}
        {(!fixed || alternate) && <label>
            {readOnly ? "이전 풀이 조회 기준" : "다음 시험에서 확인할 기준"}
            <select disabled={disabled} value={choice ?? ""} onChange={e => {
                const value = e.target.value;
                setChoice(validInkFocus(value) ? value : undefined);
            }}>
                <option value="">선택 안 함</option>
                {options.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
        </label>}
        {selected && <p>{selected.prompt}</p>}
        {comment && !readOnly && <div className={styles.actions}>
            {selected && selected.value !== saved && <button type="button" className="btn btn-secondary"
                disabled={disabled} onClick={() => onChange({ ...comment, inkFocus: selected.value })}>기준 반영</button>}
            {saved && <button type="button" className={styles.remove} disabled={disabled} onClick={() => {
                const next = { ...comment };
                delete next.inkFocus;
                onChange(next);
            }}>기준 삭제</button>}
        </div>}
        {!comment && !readOnly && <small>기준을 메모에 남기려면 먼저 필기 피드백을 추가하세요.</small>}
        {readOnly && (!fixed || alternate) && <small>조회해도 학생에게 반환한 피드백은 바뀌지 않습니다.</small>}
        {selected && <Lookup key={selected.value} {...props} focus={selected.value} />}
    </div>;
}

export default function InkFocusHistory(props: Props) {
    const { attempt, row, history, comment } = props;
    const options = useMemo(() => {
        const verified = submitted(attempt, row.questionId, row.questionNumber, history);
        if (!verified) return [];
        if (verified !== row) {
            const hash = (r: QuestionResult) => buildCanonicalQuestionResultEvidence(attempt, [r]).questionResultsFullEvidenceHash;
            try { if (hash(verified) !== hash(row)) return []; } catch { return []; }
        }
        return focusOptions(resolveInkSubject(verified, attempt.examTitle));
    }, [attempt, row, history]);
    if (!options.length) return null;
    const active = comment && comment.questionId === row.questionId && comment.questionNumber === row.questionNumber
        && isInkComment(comment) && typeof comment.body === "string" && comment.body.trim()
        && comment.body.length <= MAX_INK_COMMENT ? comment : undefined;
    const saved = options.find(item => item.value === active?.inkFocus);
    const scope = JSON.stringify([attempt.id, attempt.organizationId, attempt.studentId, attempt.examId,
        attempt.questionResultsFullEvidenceHash, row.questionId, row.questionNumber]);
    return <details key={scope} className={styles.panel}>
        <summary>다른 시험의 풀이와 연결</summary>
        <Criteria key={JSON.stringify([active?.id, saved?.value, props.readOnly])}
            {...props} comment={active} options={options} saved={saved?.value} />
    </details>;
}
