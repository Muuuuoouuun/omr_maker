"use client";

import { useId, useRef, useState } from "react";
import { BookOpenText, ChevronUp, ZoomIn, ZoomOut } from "lucide-react";
import type { InkPreview } from "@/lib/inkDiagnosis/contract";
import type { PrintBox, PrintEvidence } from "@/lib/inkDiagnosis/printEvidence.server";
import styles from "./PrintedProof.module.css";

function safeBox({ x, y, width, height }: PrintBox) {
    return [x, y, width, height].every(Number.isFinite) && x >= 0 && y >= 0 && width > 0 && height > 0
        && x + width <= 1 + Number.EPSILON && y + height <= 1 + Number.EPSILON;
}

function Print({ png, title, boxes = [] }: { png: string; title: string; boxes?: PrintBox[] }) {
    const [zoomed, zoom] = useState(false);
    const [failed, fail] = useState(false);
    const viewport = useRef<HTMLDivElement>(null);
    function center() {
        const view = viewport.current;
        if (!view || !boxes.length) return;
        // Move only the image viewport. Keep keyboard focus on the disclosure.
        const middle = (boxes[0].y + boxes.at(-1)!.y + boxes.at(-1)!.height) / 2;
        view.scrollTop = middle * view.scrollHeight - view.clientHeight / 2;
        view.scrollLeft = boxes[0].x * view.scrollWidth - 12;
    }
    if (failed) return <small role="status">{title} 이미지를 표시할 수 없습니다.</small>;
    const Zoom = zoomed ? ZoomOut : ZoomIn;
    return <figure>
        <figcaption>
            <strong>{title}</strong>
            <button type="button" onClick={() => { zoom(!zoomed); requestAnimationFrame(center); }}>
                <Zoom aria-hidden size={15} />{zoomed ? "폭 맞춤" : "확대"}
            </button>
        </figcaption>
        {zoomed && <small>이미지를 좌우로 밀거나 화살표 키로 움직여 보세요.</small>}
        <div ref={viewport} className={styles.viewport} role="region" aria-label={title + " 원문"} tabIndex={0}>
            <div className={styles.image} data-zoom={zoomed}>
                {/* Use the approved local pixels with their original aspect ratio. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img alt={title + (boxes.length ? " 인용 구절이 있는 줄" : " 전송한 이미지")} src={"data:image/png;base64," + png}
                    onLoad={center} onError={() => fail(true)} />
                {boxes.map((box, index) => <span aria-hidden key={index} style={{
                    top: box.y * 100 + "%", left: box.x * 100 + "%",
                    width: box.width * 100 + "%", height: box.height * 100 + "%",
                }} />)}
            </div>
        </div>
    </figure>;
}

export default function PrintedProof({ evidence, preview }: { evidence: PrintEvidence; preview?: InkPreview }) {
    const [open, setOpen] = useState(false);
    const id = useId();
    const approved = preview?.problemPng ? [
        { png: preview.problemPng, title: "문제" },
        ...(preview.passagePngs ?? []).map((png, i) => ({ png, title: "공통 지문 " + (i + 1) })),
    ] : [];
    const found = evidence.status === "verified" && evidence.boxes.length > 0 && evidence.boxes.length <= 3
        && evidence.boxes.every(safeBox) && approved[evidence.image === "question" ? 0 : evidence.image];
    const Icon = open ? ChevronUp : BookOpenText;
    return <div className={styles.root}>
        {evidence.status === "verified" && (found || !approved.length)
            ? <small>인용 구절 “{evidence.quote}” · 문맥과 해석은 선생님이 확인해 주세요.</small>
            : <small>PDF 글자에서 인용 구절의 위치를 확인할 수 없어요. 원문과 직접 대조해 주세요.</small>}
        {approved.length > 0 && <>
            <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
                <Icon size={16} aria-hidden />{open ? "원문 접기" : found ? "인용한 줄 보기" : "원문 직접 확인"}
            </button>
            <div id={id} hidden={!open}>
                {open && (found && evidence.status === "verified"
                    ? <Print {...found} boxes={evidence.boxes} />
                    : approved.map(image => <Print key={image.title} {...image} />))}
            </div>
        </>}
    </div>;
}
