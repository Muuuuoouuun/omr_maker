import Link from "next/link";
import { useMemo, useState } from "react";
import type { Attempt } from "@/types/omr";
import { buildMistakeHistory } from "@/lib/mistakeHistory";
import { formatKoreanDateTime } from "@/lib/pure";
import styles from "./MistakeHistory.module.css";

const labels = { wrong: "오답", unanswered: "미응답", correct: "정답", ungraded: "미채점" };

function Reflection({ storageKey }: { storageKey: string }) {
    const [text, setText] = useState(() => {
        try { return localStorage.getItem(storageKey) || ""; } catch { return ""; }
    });
    const [message, setMessage] = useState("");
    return <details>
        <summary>{text ? "내 오답 메모" : "오답 메모 쓰기"}</summary>
        <textarea aria-label="내 오답 메모" value={text} maxLength={700}
            placeholder="어느 단계에서 틀렸나요? 다음에 확인할 조건을 적어 보세요."
            onChange={event => { setText(event.target.value); setMessage("저장 전"); }} />
        <div className={styles.line}>
            <button type="button" className="btn btn-secondary" onClick={() => {
                try {
                    if (text.trim()) localStorage.setItem(storageKey, text);
                    else localStorage.removeItem(storageKey);
                    setMessage(text.trim() ? "저장했습니다." : "삭제했습니다.");
                } catch { setMessage("저장할 수 없습니다. 브라우저 설정을 확인하세요."); }
            }}>{text.trim() ? "메모 저장" : "메모 삭제"}</button>
            <small role="status">{message} 이 브라우저에만 저장됩니다.</small>
        </div>
    </details>;
}

export default function MistakeHistory({ attempts, scope, comparableRetakeIds }: {
    attempts: Attempt[];
    scope: string;
    comparableRetakeIds?: string[];
}) {
    const { notes, log } = useMemo(() => buildMistakeHistory(attempts,
        comparableRetakeIds && new Set(comparableRetakeIds)), [attempts, comparableRetakeIds]);
    const [tab, setTab] = useState<"open" | "fixed" | "log" | null>(null);
    const [limit, setLimit] = useState(8);
    const [query, setQuery] = useState("");
    const fixed = notes.filter(chain => chain.at(-1)?.row.status === "correct").length;
    const search = (attempt: Attempt) => attempt.examTitle.toLowerCase().includes(query.trim().toLowerCase());
    const filtered = notes.filter(chain => search(chain[0].attempt)
        && (chain.at(-1)?.row.status === "correct") === (tab === "fixed"));
    const retakes = log.filter(item => search(item.attempt));
    const count = tab === "log" ? retakes.length : filtered.length;
    if (!log.length && !notes.length) return null;
    return <section className={styles.box} aria-label="오답노트와 재시험 기록">
        <div className={styles.line}>
            {([["open", "오답노트 · 다시 보기", notes.length - fixed], ["fixed", "다시 맞힌 문제", fixed],
                ["log", "재시험 로그", log.length]] as const).map(([key, label, total]) =>
                <button type="button" key={key} aria-expanded={tab === key}
                    className={`btn ${tab === key ? "btn-primary" : "btn-secondary"}`}
                    onClick={() => { setTab(tab === key ? null : key); setLimit(8); setQuery(""); }}>
                    {label} {total}
                </button>)}
        </div>
        {tab && <>
            <div className={styles.line}>
                <h2>{tab === "log" ? "재시험 로그" : "오답노트"}</h2>
                <input type="search" aria-label="시험명 검색" placeholder="시험명 검색" value={query}
                    onChange={event => { setQuery(event.target.value); setLimit(8); }} />
            </div>
            <small>{tab === "log" ? "원본과 연결된 문항 중 오답·미응답에서 정답으로 바뀐 수를 표시합니다."
                : "미응답을 포함합니다. 원본에 연결된 가장 최근 재시험 결과로 분류합니다."}</small>
            {!count && <p>해당하는 기록이 없습니다.</p>}
            {tab === "log" ? retakes.slice(0, limit).map(({ attempt, corrected, compared, missed }) =>
                <article key={attempt.id}>
                    <Link href={`/student/review/${encodeURIComponent(attempt.id)}`}>{attempt.examTitle} · 재시험 보기 →</Link>
                    <small>{formatKoreanDateTime(attempt.finishedAt)} · {attempt.retake?.questionIds.length}문항</small>
                    <span>{compared ? `다시 맞힘 ${corrected}/${compared}문항` : "비교 가능한 이전 오답 없음"} · 오답·미응답 {missed}문항</span>
                </article>) : filtered.slice(0, limit).map(chain => {
                    const { attempt, row } = chain[0];
                    const key = JSON.stringify([scope, attempt.id, row.questionId]);
                    return <article key={key}>
                        <strong>{attempt.examTitle} · {row.questionNumber}번</strong>
                        <div className={styles.line}>{chain.map(({ attempt: item, row: result }) =>
                            <Link key={item.id} href={`/student/review/${encodeURIComponent(item.id)}?questionId=${result.questionId}#student-review-question-panel`}>
                                {formatKoreanDateTime(item.finishedAt)} · {labels[result.status]} {result.selectedAnswer ? `(${result.selectedAnswer}번)` : ""} ↗
                            </Link>)}</div>
                        {comparableRetakeIds
                            ? <Link prefetch={false} href={`/student/notebook/${encodeURIComponent(attempt.id)}#note-${row.questionId}`}>오답 메모 · 해설 보기 →</Link>
                            : <Reflection storageKey={"omr_reflection:" + key} />}
                    </article>;
                })}
            {count > limit && <button type="button" className="btn btn-secondary" onClick={() => setLimit(limit + 8)}>더 보기</button>}
        </>}
    </section>;
}
