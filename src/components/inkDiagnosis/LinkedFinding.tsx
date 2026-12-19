"use client";

import { useId, useState } from "react";
import { ChevronDown, ScanLine, ZoomIn, ZoomOut } from "lucide-react";
import type { InkPreview } from "@/lib/inkDiagnosis/contract";
import type { InkDiagnosis } from "@/lib/inkDiagnosis/vision.server";
import styles from "./LinkedFinding.module.css";

type LinkedFindingProps = {
    comparison: NonNullable<InkDiagnosis["comparison"]>;
    preview?: InkPreview;
    currentStepId: number;
    onSelect(id: number): void;
};

const labels = {
    repaired: "이전 실수 수정",
    repeated: "같은 실수 반복",
    different: "다른 실수 발견",
};

function PriorSheet({ png, title, stepId }: { png: string; title: string; stepId: number }) {
    const [zoomed, setZoomed] = useState(false);
    const [failed, setFailed] = useState(false);
    if (failed) return <p role="status">이전 필기 이미지를 표시할 수 없습니다.</p>;
    const Zoom = zoomed ? ZoomOut : ZoomIn;
    return <figure className={styles.sheet}>
        <figcaption>
            <span>확인할 줄 · 왼쪽 <b>{stepId}</b>번</span>
            <button type="button" onClick={() => setZoomed(value => !value)}>
                <Zoom size={15} aria-hidden />{zoomed ? "폭 맞춤" : "확대"}
            </button>
        </figcaption>
        <div className={styles.viewport} data-zoomed={zoomed} tabIndex={0} role="region" aria-label={title + " 필기 원본"}>
            {/* Display only the same server crop the teacher approved. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={"data:image/png;base64," + png} alt={title + " 단계별 필기 · 비교 지점 " + stepId + "단계"}
                onError={() => setFailed(true)} />
        </div>
    </figure>;
}

function EvidenceActions({ png, title, priorStepId, currentStepId, onSelect }: {
    png?: string; title: string; priorStepId: number;
} & Pick<LinkedFindingProps, "currentStepId" | "onSelect">) {
    const [open, setOpen] = useState(false);
    const panelId = useId();
    return <>
        <div className={styles.actions}>
            {png && <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(value => !value)}>
                <ChevronDown aria-hidden size={16} />이전 필기 {open ? "접기" : "보기"}
            </button>}
            <button type="button" onClick={() => onSelect(currentStepId)}>
                <ScanLine aria-hidden size={16} />이번 {currentStepId}단계 보기
            </button>
        </div>
        {png && <div id={panelId} hidden={!open}>
            {open && <PriorSheet png={png} title={title} stepId={priorStepId} />}
        </div>}
    </>;
}

export default function LinkedFinding({ comparison, preview, currentStepId, onSelect }: LinkedFindingProps) {
    const { priorStepId, change, observed, explanation } = comparison;
    const prior = preview?.previous;
    if (![priorStepId, currentStepId].every(id => Number.isSafeInteger(id) && id > 0)
        || (preview && preview.sitting !== "retake")
        || (prior && !prior.stepIds.includes(priorStepId))) return null;
    const title = prior ? (prior.sitting === "original" ? "본시험" : "이전 재시험") : "이전 응시";
    const answer = (value: number | null) => value === null ? "미응답" : "제출 " + value + (preview?.answerType === "choice" ? "번" : "");
    return <section className={styles.root} aria-label="이전 풀이와 재시험 비교" data-change={change}>
        <div className={styles.heading}>
            <strong>{labels[change]}</strong>
            <small>AI 비교 초안 · 교사 확인 필요</small>
        </div>
        <div className={styles.pair}>
            <div>
                <b>{title} {priorStepId}단계</b>{prior && <small> · {answer(prior.selectedAnswer)}</small>}
                <p>{observed}</p>
            </div>
            <div>
                <b>이번 재시험 {currentStepId}단계</b>{preview && <small> · {answer(preview.selectedAnswer)}</small>}
                <p>{explanation}</p>
            </div>
        </div>
        <EvidenceActions key={[preview?.previewId, priorStepId, currentStepId].join(":")}
            png={prior?.inkPng.startsWith("iVBORw0KGgo") ? prior.inkPng : undefined}
            title={title} priorStepId={priorStepId} currentStepId={currentStepId} onSelect={onSelect} />
    </section>;
}
