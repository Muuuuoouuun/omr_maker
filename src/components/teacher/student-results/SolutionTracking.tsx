import { strokeTime, validSolutionEvents } from "@/lib/solutionEvents";
import Link from "next/link";
import dynamic from "next/dynamic";
import type { DiagnosisControls, LoadSitting } from "@/components/inkDiagnosis/DiagnosisPanel";
import { canOpenRelatedWork } from "@/lib/inkDiagnosis/relatedWork";
import { buildAnswerPatternIndex } from "@/lib/inkDiagnosis/answerPattern";
import { historyCoach } from "@/lib/inkDiagnosis/history";
import { useMemo, useState } from "react";
import type { Attempt, PdfDrawings, QuestionResult } from "@/types/omr";
import { buildRelatedMistakeIndex, reviewSignals } from "@/lib/mistakeHistory";
import { buildStudentResultHref } from "@/lib/studentResultHub";
import { formatKoreanDateTime } from "@/lib/pure";
import styles from "@/components/MistakeHistory.module.css";

const DiagnosisPanel = dynamic(() => import("@/components/inkDiagnosis/DiagnosisPanel"), {
    loading: () => <p role="status">필기 도구를 여는 중입니다.</p>,
});

const RelatedWork = dynamic(() => import("@/components/inkDiagnosis/RelatedWork"), {
    loading: () => <p role="status">이전 필기 도구를 여는 중입니다.</p>,
});

function metric(n?: number, unit = "회") {
    return n === undefined ? "기록 없음" : n + unit;
}

function elapsed(start: string, time?: string) {
    if (!time) return undefined;
    const delta = Math.round((Date.parse(time) - Date.parse(start)) / 1000);
    return delta >= 0 ? `${Math.floor(delta / 60)}분 ${delta % 60}초` : undefined;
}

export default function SolutionTracking({ attempt, misses, history, historyStatus, requested, peers, loadSitting, loadArchive, controls }: {
    attempt: Attempt;
    misses: QuestionResult[];
    history: Attempt[];
    historyStatus: string;
    requested?: number | null;
    peers?: Attempt[];
    loadSitting?: LoadSitting;
    loadArchive?: (attempt: Attempt) => Promise<PdfDrawings | undefined>;
    controls?: DiagnosisControls;
}) {
    const [number, setNumber] = useState(requested);
    const [limit, setLimit] = useState(4);
    const [opened, setOpened] = useState<string>();
    const choices = useMemo(() => {
        const scope = attempt.retake && new Set(attempt.retake.questionIds);
        const rows = attempt.questionResults ?? [];
        const candidates = scope ? [...misses, ...rows.filter(item => item.status === "correct")] : misses;
        // Links use printed numbers. Exclude ambiguous numbers even if only one
        // of their rows would normally appear in the picker.
        const byNumber = new Map<number, QuestionResult | null>();
        for (const item of candidates) {
            if (scope && !scope.has(item.questionId)) continue;
            byNumber.set(item.questionNumber, byNumber.has(item.questionNumber) ? null : item);
        }
        const seen = new Set<number>();
        for (const item of rows) {
            const candidate = byNumber.get(item.questionNumber);
            if (candidate && (candidate.questionId !== item.questionId || seen.has(item.questionNumber))) {
                byNumber.set(item.questionNumber, null);
            }
            seen.add(item.questionNumber);
        }
        return Array.from(byNumber.values()).filter(item => item !== null);
    }, [attempt, misses]);
    const row = number == null ? choices[0] : choices.find(item => item.questionNumber === number);
    const index = useMemo(() => buildRelatedMistakeIndex(attempt, history), [attempt, history]);
    const answerPatterns = useMemo(() => buildAnswerPatternIndex(attempt, history), [attempt, history]);
    const related = useMemo(() => row && index.query(row), [index, row]);
    const pattern = row && answerPatterns.query(row);
    const coach = useMemo(() => row && related && historyCoach(row, related), [row, related]);
    const events = useMemo(() => (attempt.questionTimings ?? []).flatMap(item =>
        validSolutionEvents(item.events) ? item.events.map(event => ({ ...event, number: item.questionNumber })) : []
    ).sort((a, b) => a.order - b.order), [attempt]);
    const header = <div className={styles.line}>
        <h2>풀이 추적 <small>Academy</small></h2>
        {!!choices.length && <select aria-label={attempt.retake ? "비교할 재시험 문항" : "분석할 오답"} value={row?.questionNumber ?? ""}
            onChange={event => { setNumber(Number(event.target.value)); setLimit(4); setOpened(undefined); }}>
            {!row && <option value="" disabled>문항 선택</option>}
            {choices.map(item => <option key={item.questionId} value={item.questionNumber}>
                {item.questionNumber}번 · {item.status === "correct" ? "정답" : item.status === "wrong" ? "오답" : "미응답"} {item.concept}
            </option>)}
        </select>}
    </div>;
    if (!row || !related) return number == null ? null : <section className={styles.box} aria-label="풀이 추적">
        {header}
        <p role="status">{number}번 문항을 풀이 추적에서 확인할 수 없습니다.
            {!!choices.length && " 목록에서 다른 문항을 선택해 주세요."}</p>
    </section>;
    const { hints, touches, visits, seconds, timing } = reviewSignals(attempt, row);
    const first = elapsed(attempt.startedAt, timing?.firstVisitedAt);
    const last = elapsed(attempt.startedAt, timing?.lastAnsweredAt);
    const { inspected, matches } = related;
    const tests = new Set(matches.map(item => item.attempt.examId)).size;
    return <section className={styles.box} aria-label="풀이 추적">
        {header}
        <div className={styles.line}>
            <div data-step><small>풀이 시간</small><strong>{metric(seconds, "초")}</strong>
                {!!row.expectedTimeSec && <small>예상 {row.expectedTimeSec}초</small>}</div>
            <div data-step><small>재방문</small><strong>{metric(visits)}</strong></div>
            <div data-step><small>선택·변경·취소 합계</small><strong>{metric(touches)}</strong></div>
            <div data-step><small>최종 답안</small><strong>{row.selectedAnswer || "미응답"}{row.correctAnswer && ` · 정답 ${row.correctAnswer}`}</strong></div>
        </div>
        {(first || last) && <small>시험 시작 후 {first && `첫 방문 ${first}`}{first && last && " · "}{last && `마지막 답안 조작 ${last}`}</small>}
        {loadSitting && (attempt.handwritingArchived || attempt.retake || peers?.some(p => p.retake?.sourceAttemptId === attempt.id)) &&
            <DiagnosisPanel key={attempt.id} attempt={attempt} row={row} rows={attempt.questionResults ?? []}
                peers={peers ?? []} loadSitting={loadSitting} controls={controls} history={history} />}
        {coach && <article aria-label="이전 기록으로 준비한 확인 질문">
            <strong>{coach.observation}</strong><span>{coach.prompt}</span>
            {coach.references.map(ref => <Link key={ref.attemptId} prefetch={false}
                href={buildStudentResultHref(ref.attemptId, "report", ref.questionNumber)}>
                이전 풀이 · {ref.examTitle} {ref.questionNumber}번 ↗
            </Link>)}
        </article>}
        {pattern && historyStatus !== "loading" && historyStatus !== "idle" && historyStatus !== "error" &&
            <article aria-label="이전 시험과 같은 답안 변경 순서">
                <strong>{pattern.observation}</strong>
                <span>{pattern.prompt}</span>
                <small>학생 기기에 남은 답안 기록을 대조했습니다. 답을 바꾼 이유는 필기와 함께 확인해 주세요.</small>
                {pattern.matches.map(({ attempt: previous, row: prior }) =>
                    <Link key={previous.id} prefetch={false} href={buildStudentResultHref(previous.id, "report", prior.questionNumber)}>
                        {previous.examTitle} · {prior.questionNumber}번 · {prior.status === "unanswered"
                            ? "선택 후 미응답" : "정답 선택 후 오답 제출"} ↗
                    </Link>)}
            </article>}
        {!!events.length && <article>
            <strong>문항 이동과 답안 입력 순서</strong>
            <small>학생 기기 기록 · 한국 시각 · 문항별 최근 64건 · 단답형은 입력 중인 숫자도 포함합니다.</small>
            <div style={{ maxHeight: "8rem", overflowY: "auto", lineHeight: 1.9 }}>
                {events.filter(event => event.kind === "visit").map(event =>
                    <span key={event.order} style={{ color: event.number === row.questionNumber ? "var(--primary)" : undefined }}>
                        {event.number}번　</span>)}
            </div>
            {events.filter(event => event.number === row.questionNumber).map(event =>
                <span key={event.order}>
                    #{event.order} · {strokeTime(event.at)} · {event.kind === "answer"
                        ? `답안 ${event.value}${!row.answerType && event.value === row.correctAnswer ? " (정답 선택)" : ""}`
                        : event.kind === "clear" ? "답안 지움" : "문항 열기"}
                </span>)}
        </article>}
        {!!hints.length && <ul>{hints.map(hint => <li key={hint}>{hint}</li>)}</ul>}
        <div className={styles.line}>
            <Link href={buildStudentResultHref(attempt.id, "answers", row.questionNumber)}>답안 확인 →</Link>
            {attempt.handwritingArchived && <Link href={buildStudentResultHref(attempt.id, "handwriting", row.questionNumber)}>필기 순서 확인 →</Link>}
        </div>
        {row.status !== "correct" && <><article>
            <strong>이 학생의 이전 오답과 연결</strong>
            {historyStatus === "loading" || historyStatus === "idle" ? <p role="status">이전 기록을 확인 중입니다.</p>
                : historyStatus === "error" ? <p>이전 기록을 확인하지 못했습니다.</p>
                : <>
                    {historyStatus !== "ready" && <small>동기화된 일부 기록만 반영했습니다.</small>}
                    {!inspected ? <span>비교할 이전 오답이 없습니다.</span>
                        : <span>이전 오답·미응답 {inspected}건 중 {tests}개 시험의 {matches.length}건과 공통점이 있습니다.</span>}
                    {related.patterns.map(pattern => <span key={pattern.field}>
                        <strong>{pattern.label}</strong> · 풀이 기록이 있는 이전 오답 {pattern.known}건 중 {pattern.repeated}건에서 관찰
                    </span>)}
                    {!!related.repeated.length && <div className={styles.line}>
                        {related.repeated.map(([reason, count]) => <span data-step key={reason}>{reason} · {count}건</span>)}
                    </div>}
                    <small>시험 문항과 등록된 태그를 비교합니다. 공통점만으로 실수 원인을 확정할 수 없습니다.</small>
                </>}
        </article>
        {matches.slice(0, limit).map(({ attempt: past, row: prior, reasons }) => {
            const key = JSON.stringify([attempt.id, row.questionId, attempt.questionResultsFullEvidenceHash,
                past.id, prior.questionId, past.questionResultsFullEvidenceHash]);
            const open = key === opened;
            return <article key={key}>
                <Link href={buildStudentResultHref(past.id, "answers", prior.questionNumber)}>
                    {past.examTitle} · {prior.questionNumber}번 ↗
                </Link>
                <span>{reasons.join(" / ")}</span>
                <small>{formatKoreanDateTime(past.finishedAt)} · {prior.status === "wrong" ? "오답" : "미응답"}
                    {past.retake && " · 재시험"}{prior.timeSec !== undefined && ` · 풀이 ${prior.timeSec}초`}</small>
                {loadArchive && loadSitting && canOpenRelatedWork({ attempt, row, candidate: past, previousRow: prior }) && <>
                    <div className={styles.line}>
                        <button type="button" className="btn btn-secondary" aria-expanded={open}
                            onClick={() => setOpened(open ? undefined : key)}>
                            {open ? "이전 필기 접기" : "이전 필기 펼치기"}
                        </button>
                    </div>
                    {open && <RelatedWork attempt={attempt} row={row} candidate={past} previousRow={prior}
                        loadArchive={loadArchive} loadSitting={loadSitting} />}
                </>}
            </article>;
        })}
        {matches.length > limit && <button className="btn btn-secondary" type="button" onClick={() => setLimit(limit + 8)}>관련 오답 더 보기</button>}</>}
    </section>;
}
