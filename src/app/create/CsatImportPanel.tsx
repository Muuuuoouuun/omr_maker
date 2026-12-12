"use client";

import { useEffect, useRef, useState } from "react";
import { CSAT, prepareCsatImport, type CsatSelection } from "@/lib/csatImport";
import { loadPdfJs, PDF_CMAP_OPTIONS } from "@/lib/pdfjsRuntime";

type Result = Awaited<ReturnType<typeof prepareCsatImport>>;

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
                const result = await prepareCsatImport(await paper.promise, detection?.csatTokens ?? null, { subject, form, option });
                if (token === generation.current) onReady(result);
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
        <fieldset disabled={busy || disabled} style={{ display: "flex", flexWrap: "wrap", gap: ".5rem", border: 0, padding: 0 }}>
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
            <button type="button" className="btn btn-secondary" onClick={analyze}>
                {busy ? "수능 문제지 분석 중…" : "분리 결과 확인"}
            </button>
        </fieldset>
        {error && <p role="alert" style={{ color: "var(--error)" }}>{error}</p>}
    </details>;
}
