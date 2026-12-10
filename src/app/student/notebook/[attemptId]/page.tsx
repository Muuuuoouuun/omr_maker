"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { studentMistakeNotebook } from "@/app/actions/studentAttempts";
import type { NotebookQuestion, NotebookResult } from "@/lib/studentMistakeNotebook";
import styles from "../../../teacher/remediation/remediation.module.css";

function QuestionNote({ attemptId, question }: { attemptId: string; question: NotebookQuestion }) {
    const [body, setBody] = useState(question.body);
    const [saved, setSaved] = useState({ body: question.body, revision: question.revision });
    const [conflict, setConflict] = useState(false);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    async function save() {
        if (busy) return;
        setBusy(true);
        try {
            const result = await studentMistakeNotebook(attemptId, { questionId: question.id, body, revision: saved.revision });
            if (result.status === "saved") {
                setSaved({ body, revision: result.revision });
                setConflict(false);
                setMessage("저장했습니다.");
            } else if (result.status === "conflict") {
                setSaved({ body: result.body, revision: result.revision });
                setConflict(body !== result.body);
                setMessage(body === result.body ? "같은 내용이 이미 저장되었습니다." : "다른 화면에서 메모를 수정했습니다. 두 내용을 확인해주세요.");
            } else if (result.status === "error") setMessage(result.message);
        } catch { setMessage("저장하지 못했습니다. 다시 시도해주세요."); }
        finally { setBusy(false); }
    }
    return <article className={styles.card}>
        <h2>{question.number}번 {question.label}</h2>
        <p>내 답 {question.selected || "미응답"}</p>
        <details><summary>정답과 해설 확인</summary><p>정답 {question.correct ?? "정보 없음"}</p>
            {question.explanation && <p>{question.explanation}</p>}</details>
        <div className={styles.form}><label className={styles.field} htmlFor={`note-${question.id}`}>틀린 이유와 다음 풀이
        <textarea id={`note-${question.id}`} rows={3} maxLength={1500} value={body} disabled={busy}
            onChange={e => { setBody(e.target.value); setMessage(""); }} /></label>
        {conflict && <div><p>최근 저장된 메모</p><p className={styles.note}>{saved.body || "빈 메모"}</p>
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => {
                setBody(saved.body); setConflict(false); setMessage("최근 저장된 메모를 가져왔습니다.");
            }}>저장된 메모 사용</button></div>}
        <button type="button" className="btn btn-secondary" onClick={save} disabled={busy || body === saved.body}>{busy ? "저장 중…" : conflict ? "내 메모로 다시 저장" : "메모 저장"}</button></div>
        {message && <p role="status">{message}</p>}
    </article>;
}

function Notebook({ attemptId }: { attemptId: string }) {
    const [result, setResult] = useState<NotebookResult | null>(null);
    const [retry, setRetry] = useState(0);
    useEffect(() => {
        let current = true;
        studentMistakeNotebook(attemptId).then(next => { if (current) setResult(next); }, () => {
            if (current) setResult({ status: "error", message: "오답노트를 불러오지 못했습니다." });
        });
        return () => { current = false; };
    }, [attemptId, retry]);
    return <main id="main-content" className={styles.main}>
        <Link className={styles.link} href={`/student/review/${encodeURIComponent(attemptId)}`}>← 시험 결과</Link>
        <h1>나의 오답노트</h1>
        {!result && <p role="status">오답노트를 불러오고 있습니다…</p>}
        {result?.status === "error" && <><p role="alert">{result.message}</p>
            <button className="btn btn-secondary" onClick={() => { setResult(null); setRetry(n => n + 1); }}>다시 확인</button></>}
        {result?.status === "loaded" && <><p>{result.title} · 오답·미응답 {result.questions.length}문항</p>
            {result.questions.length === 0 && <p>이 시험에서 다시 풀 오답이나 미응답이 없습니다.</p>}
            <div className={styles.grid}>{result.questions.map(q => <QuestionNote key={q.id} question={q} attemptId={attemptId} />)}</div></>}
        <Link className={styles.link} href="/student/notebook">시험별 오답노트 목록</Link>
    </main>;
}

export default function StudentNotebookPage() {
    const { attemptId } = useParams<{ attemptId: string }>();
    return <Notebook key={attemptId} attemptId={attemptId} />;
}
