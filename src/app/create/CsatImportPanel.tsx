"use client";

import { useEffect, useRef, useState } from "react";
import { CSAT, prepareCsatImport, type CsatSelection } from "@/lib/csatImport";
import { loadPdfJs, PDF_CMAP_OPTIONS } from "@/lib/pdfjsRuntime";
import styles from "./CsatImportPanel.module.css";

type Result = Awaited<ReturnType<typeof prepareCsatImport>>;

function SkillReview({ result, disabled, onReady, cancel }: {
    result: Result; disabled: boolean; onReady(result: Result): void; cancel(): void;
}) {
    const [chosen, setChosen] = useState<number[]>([]);
    function apply() {
        const selected = new Map(result.suggestions.filter(item => chosen.includes(item.questionId))
            .map(item => [item.questionId, item] as const));
        const questions = result.questions.map(question => {
            const item = selected.get(question.id);
            if (!item || item.questionNumber !== question.number || question.tags?.skill) return question;
            return { ...question, tags: { ...question.tags, skill: item.skill } };
        });
        onReady({ ...result, questions });
    }
    return <fieldset className={styles.review} disabled={disabled}>
        <legend>{result.title} · 풀이 유형 확인</legend>
        {result.suggestions.length ? <>
            <p>문제지 문구에서 찾은 유형입니다. 이전 시험의 오답과 연결할 문항을 선택하세요.</p>
            <div className={styles.options}>
                {result.suggestions.map(item => <label key={item.questionId}>
                    <input type="checkbox" checked={chosen.includes(item.questionId)} onChange={e => {
                        const checked = e.target.checked;
                        setChosen(previous => checked ? [...previous, item.questionId] : previous.filter(id => id !== item.questionId));
                    }} />
                    <span>{item.questionNumber}번 · {item.skill}</span>
                </label>)}
            </div>
        </> : <p>문구로 확인할 수 있는 유형이 없어 유형 태그를 비워 둡니다.</p>}
        <div className={styles.actions}>
            {!!result.suggestions.length && <button type="button" className="btn btn-secondary" onClick={() => {
                setChosen(chosen.length === result.suggestions.length ? [] : result.suggestions.map(s => s.questionId));
            }}>{chosen.length === result.suggestions.length ? "전체 해제" : "전체 선택"}</button>}
            <button type="button" className="btn btn-secondary" onClick={cancel}>돌아가기</button>
            <button type="button" className="btn btn-primary" onClick={apply}>
                {chosen.length ? chosen.length + "개 유형을 포함해 계속" : "유형 태그 없이 계속"}
            </button>
        </div>
    </fieldset>;
}

export default function CsatImportPanel({ problem, answerKey, disabled, onReady }: {
    problem: File;
    answerKey: File | null;
    disabled: boolean;
    onReady: (result: Result) => void;
}) {
    const [subject, setSubject] = useState<CsatSelection["subject"]>("수학");
    const [option, setOption] = useState(0);
    const [form, setForm] = useState<CsatSelection["form"]>("홀수");
    const [busy, setBusy] = useState(false);
    const [suggest, setSuggest] = useState(false);
    const [pending, setPending] = useState<{ result: Result; paper: File; key: File | null }>();
    const review = pending?.paper === problem && pending.key === answerKey ? pending.result : null;
    const [error, setError] = useState("");
    const generation = useRef(0);
    useEffect(() => {
        const token = ++generation.current;
        return () => { generation.current = token + 1; };
    }, [problem, answerKey]);

    async function analyze() {
        const token = generation.current;
        setBusy(true);
        setError("");
        try {
            const pdfjs = await loadPdfJs();
            const [problemData, detection] = await Promise.all([
                problem.arrayBuffer(),
                answerKey && import("@/services/answerParser").then(parser => parser.parseAnswerKeyPdf(answerKey, "detect")),
            ]);
            if (answerKey && !detection?.csatTokens) throw new Error("수능 정답표 PDF를 확인하세요.");
            if (token !== generation.current) return;
            const paper = pdfjs.getDocument({ ...PDF_CMAP_OPTIONS, data: problemData });
            try {
                const requested = suggest && subject !== "한국사";
                const result = await prepareCsatImport(await paper.promise, detection?.csatTokens ?? null, { subject, form, option }, requested);
                if (token !== generation.current) return;
                if (requested) setPending({ result, paper: problem, key: answerKey });
                else onReady(result);
            } finally {
                await paper.destroy();
            }
        } catch (failure) {
            if (token === generation.current) setError(failure instanceof Error ? failure.message : "PDF를 확인하세요.");
        } finally {
            setBusy(false);
        }
    }

    return <details style={{ marginBlock: ".75rem", fontSize: ".85rem" }}>
        <summary style={{ cursor: "pointer", fontWeight: 700 }}>수능 원본에서 유형·선택과목 분리</summary>
        <p style={{ marginBlock: ".6rem", lineHeight: 1.6 }}>
            공통 문항과 선택한 과목만 새 PDF로 묶고 문항 위치를 찾습니다.
            {answerKey ? " 등록한 정답표에서 정답과 배점도 읽습니다." : " 정답과 배점도 가져오려면 먼저 수능 정답표 PDF를 등록하세요."}
        </p>
        <fieldset disabled={busy || disabled || !!review} style={{ display: "flex", flexWrap: "wrap", gap: ".5rem", border: 0, padding: 0 }}>
            <select className="input-field" aria-label="수능 영역" value={subject}
                onChange={event => { setSubject(event.target.value as CsatSelection["subject"]); setOption(0); }}>
                {Object.keys(CSAT).map(name => <option key={name}>{name}</option>)}
            </select>
            {CSAT[subject].options.length > 0 && <select className="input-field" aria-label="수능 선택과목" value={option}
                onChange={event => setOption(Number(event.target.value))}>
                {CSAT[subject].options.map((name, index) => <option key={name} value={index}>{name}</option>)}
            </select>}
            <select className="input-field" aria-label="수능 문제지 유형" value={form}
                onChange={event => setForm(event.target.value as CsatSelection["form"])}>
                <option value="홀수">홀수형</option><option value="짝수">짝수형</option>
            </select>
            {subject !== "한국사" && <label className={styles.offer}>
                <input type="checkbox" checked={suggest} onChange={e => setSuggest(e.target.checked)} />
                이전 오답 연결용 풀이 유형 제안받기
            </label>}
            <button type="button" className="btn btn-secondary" onClick={analyze}>
                {busy ? "수능 문제지 분석 중…" : "분리 결과 확인"}
            </button>
        </fieldset>
        {review && <SkillReview result={review} disabled={busy || disabled} cancel={() => setPending(undefined)}
            onReady={result => { setPending(undefined); onReady(result); }} />}
        {error && <p role="alert" style={{ color: "var(--error)" }}>{error}</p>}
    </details>;
}
