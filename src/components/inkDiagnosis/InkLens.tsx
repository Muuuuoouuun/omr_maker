"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { FileText, Focus, Pause, Play, ZoomIn, ZoomOut } from "lucide-react";
import type { InkEvidence, InkFragment, InkStep } from "@/lib/inkDiagnosis/types";
import type { QuestionPdfRegion } from "@/types/omr";
import styles from "./InkLens.module.css";

export interface InkLensProps {
    evidence: InkEvidence;
    selectedStepId: number | null;
    onSelectStep: (id: number) => void;
    /** Only a grounded finding gets a pencil mark. Selecting a step is neutral. */
    focusStepId?: number | null;
    /** Local raster image of exactly evidence.region, with no student ink. */
    backgroundUrl?: string;
    /** Full page width / height. */
    pageAspectRatio?: number;
}

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
type Box = Pick<QuestionPdfRegion, "x" | "y" | "width" | "height">;

function project({ x, y, width, height }: Box, pageHeight: number): Box {
    return { x: x * PAGE_WIDTH, y: y * pageHeight, width: width * PAGE_WIDTH, height: height * pageHeight };
}

function pad(box: Box, amount: number) {
    return { x: box.x - amount, y: box.y - amount, width: box.width + amount * 2, height: box.height + amount * 2 };
}

function visibleArea(steps: Step[]) {
    const x = Math.min(...steps.map(step => step.box.x));
    const y = Math.min(...steps.map(step => step.box.y));
    const width = Math.max(...steps.map(step => step.box.x + step.box.width)) - x;
    const height = Math.max(...steps.map(step => step.box.y + step.box.height)) - y;
    return pad({ x, y, width, height }, Math.max(10, width * .06));
}

function pathData({ points }: InkFragment, pageHeight: number) {
    // The geometry already follows the smoothed pen path. A zero-length segment
    // with a round line cap preserves a single tap, e.g. a decimal point.
    const pairs = points.map(({ x, y }) => `${(x * PAGE_WIDTH).toFixed(2)} ${(y * pageHeight).toFixed(2)}`);
    return "M" + pairs.join("L") + (pairs.length === 1 ? "l0 0" : "");
}

function prepareStep(step: InkStep, pageHeight: number) {
    // Erased gaps must remain gaps, but both halves replay in one tick.
    const strokes = new Map<number, InkFragment[]>();
    for (const fragment of step.fragments) {
        if (!fragment.points.length) continue;
        const current = strokes.get(fragment.strokeNumber);
        if (current) current.push(fragment);
        else strokes.set(fragment.strokeNumber, [fragment]);
    }
    return {
        id: step.id,
        box: project(step.bounds, pageHeight),
        strokes: Array.from(strokes).sort(([a], [b]) => a - b).map(([number, fragments]) => ({
            number,
            completedAt: fragments[0].completedAt ??
                (number === step.firstStroke ? step.startedAt : number === step.lastStroke ? step.endedAt : undefined),
            // Preserve each element across ticks. Replaying one step only adds
            // the newly visible strokes to the SVG instead of rebuilding it.
            ink: <g key={number}>
                {fragments.map((fragment, index) => <path key={index} d={pathData(fragment, pageHeight)}
                    strokeWidth={Math.max(.5, Math.min(10, fragment.width ?? 2))} />)}
            </g>,
        })),
    };
}

type Step = ReturnType<typeof prepareStep>;

function prepareSteps(evidence: InkEvidence, pageHeight: number) {
    return evidence.steps.filter(step => step.bounds.page === evidence.region.page)
        .map(step => prepareStep(step, pageHeight)).filter(step => step.strokes.length);
}

/** Keep both complete solutions in view on phones; no inferred alignment of steps. */
export function InkOverview({ evidence, focusStepId }: Pick<InkLensProps, "evidence" | "focusStepId">) {
    const steps = useMemo(() => prepareSteps(evidence, PAGE_HEIGHT), [evidence]);
    if (!steps.length || evidence.truncated) return null;
    const focus = steps.find(step => step.id === focusStepId);
    const view = visibleArea(steps);
    return <svg className={styles.overview} role="img"
        aria-label={focus ? `문항 전체 필기 · ${focus.id}단계 확인 지점` : "문항 전체 필기"}
        viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}>
        {focus && <rect {...pad(focus.box, 3)} rx="3" fill="#ffedb6" opacity=".72" />}
        <g stroke="#132139" fill="none" strokeLinecap="round" strokeLinejoin="round">
            {steps.map(step => <g key={step.id}>{step.strokes.map(stroke => stroke.ink)}</g>)}
        </g>
        {focus && <PencilBrackets box={focus.box} />}
    </svg>;
}

const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul", hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

function timeRange(first?: number, last?: number) {
    if (!last || !Number.isSafeInteger(last) || last < 0 || last > 8640000000000000) return null;
    const end = clock.format(last);
    if (!first || !Number.isSafeInteger(first) || first < 0) return end;
    if (first > last) return null;
    const start = clock.format(first);
    // Keep a midnight crossing explicit in Korean time.
    const day = (at: number) => Math.floor((at + 9 * 3600000) / 86400000);
    const days = day(last) - day(first);
    if (days) return `${start} ~ ${end} (+${days}일)`;
    return start === end ? end : `${start} ~ ${end}`;
}

function PencilBrackets({ box }: { box: Box }) {
    // Keep both marks outside the ink. The faint, broken second passes follow
    // the main pencil line without drawing over a sign or a decimal point.
    const { x, y, width, height } = pad(box, 4);
    const hook = Math.min(8, width * .24);
    const bracket = `M${hook} -0.5 Q-0.8 0 0 2 Q-1 ${height * .52} .4 ${height} L${hook} ${height - .5}`;
    return <g className={styles.brackets} transform={`translate(${x} ${y})`}>
        {[0, 1].map(side => <g key={side} transform={side ? `translate(${width} 0) scale(-1 1)` : undefined}>
            <path d={bracket} strokeWidth="2.4" opacity=".76" />
            <path d={bracket} strokeWidth="1.1" transform="translate(-.65 .45)" opacity=".52" strokeDasharray="3 1 4 .6 1 1" />
            <path d={bracket} strokeWidth=".8" transform="translate(.9 -.3)" opacity=".72" strokeDasharray="1 1.4 2 .9" />
        </g>)}
    </g>;
}

function StepPicker({ steps, current, focus, onSelect }: {
    steps: Step[];
    current: Step;
    focus?: Step;
    onSelect(id: number): void;
}) {
    const strip = useRef<HTMLDivElement>(null);
    // Scroll the strip only. The surrounding review must not jump to this panel.
    useEffect(() => {
        const row = strip.current;
        const active = row?.querySelector<HTMLButtonElement>('[aria-checked="true"]');
        if (!row || !active) return;
        const diff = active.offsetLeft - row.scrollLeft;
        if (diff < 0 || diff + active.offsetWidth > row.clientWidth) {
            row.scrollLeft = active.offsetLeft + (active.offsetWidth - row.clientWidth) / 2;
        }
    }, [current.id]);

    return <div className={styles.steps} role="radiogroup" aria-label="필기 단계" ref={strip}>
        {steps.map(({ id }, index) => <button
            type="button" role="radio" key={id}
            aria-checked={id === current.id}
            aria-label={`${id}단계${id === focus?.id ? " · 확인 지점" : ""}`}
            tabIndex={id === current.id ? 0 : -1}
            data-marked={id === focus?.id}
            onClick={() => onSelect(id)}
            onKeyDown={event => {
                const offset = ["ArrowLeft", "ArrowUp"].includes(event.key) ? -1
                    : ["ArrowRight", "ArrowDown"].includes(event.key) ? 1 : 0;
                const next = event.key === "Home" ? 0 : event.key === "End" ? steps.length - 1
                    : offset ? (index + offset + steps.length) % steps.length : -1;
                if (next === -1) return;
                event.preventDefault();
                (strip.current?.children[next] as HTMLButtonElement)?.focus({ preventScroll: true });
                onSelect(steps[next].id);
            }}
        >{id}</button>)}
    </div>;
}

function Replay({ steps, current, focus, region, background, zoomed, onSelect }: {
    steps: Step[];
    current: Step;
    focus?: Step;
    region: Box;
    background?: string;
    zoomed: boolean;
    onSelect(id: number): void;
}) {
    const total = current.strokes.length;
    // Keep the full-page SVG across step changes. A magnified line has its
    // own scroll position so an ongoing pan cannot spill into another step.
    const [cursor, setCursor] = useState<{ step: Step; count: number; playing: boolean } | null>(null);
    const activeCursor = cursor?.step === current ? cursor : null;
    if (cursor && !activeCursor) setCursor(null);
    const count = activeCursor?.count ?? total;
    const playing = activeCursor?.playing ?? false;
    useEffect(() => {
        if (!playing) return;
        const next = Math.min(total, count + Math.ceil(total / 60));
        const timer = window.setTimeout(() => {
            setCursor(next < total ? { step: current, count: next, playing: true } : null);
        }, Math.max(80, Math.min(300, 4400 / total)));
        return () => window.clearTimeout(timer);
    }, [count, playing, total, current]);

    const visible = zoomed ? [current] : steps;
    const view = background && !zoomed ? pad(region, 7) : visibleArea(visible);
    // A full-width line barely grows when removing the other steps. Give the
    // vector ink a readable minimum scale and let the paper pan independently.
    const paper = useRef<HTMLDivElement>(null);
    const [canPan, setCanPan] = useState(false);
    useEffect(() => {
        const node = paper.current;
        if (!node || !zoomed || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(() => {
            setCanPan(node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1);
        });
        observer.observe(node);
        if (node.firstElementChild) observer.observe(node.firstElementChild);
        return () => observer.disconnect();
    }, [zoomed, current]);
    const enlarged = zoomed ? {
        minWidth: `max(${steps.length === 1 ? 150 : 100}%, ${view.width / 10}rem)`,
        minHeight: `${view.height / 10}rem`,
    } : undefined;
    const first = current.strokes[0];
    const stroke = current.strokes[count - 1];
    const times = timeRange(first.completedAt, stroke.completedAt);
    const marked = current.id === focus?.id;
    return <>
        <div className={styles.paper} key={zoomed ? current.id : "all"} ref={paper} tabIndex={zoomed && canPan ? 0 : undefined}
            role={zoomed && canPan ? "region" : undefined}
            aria-label={zoomed && canPan ? `${current.id}단계 확대 필기` : undefined}>
            <svg role="img" aria-label={`필기 ${current.id}단계 · ${count}/${total}획${marked ? " · 확인 지점" : ""}`}
                style={enlarged} viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`}>
                {background && <image href={background} {...region} preserveAspectRatio="none" opacity=".6" />}
                <rect {...pad(current.box, 3)} rx="3" fill={marked ? "#ffedb6" : "#e1e9ff"} opacity=".72" />
                {visible.map(step => <rect key={step.id} {...pad(step.box, 2)} fill="transparent"
                    cursor="pointer" onClick={() => onSelect(step.id)} />)}
                <g stroke="#132139" fill="none" strokeLinecap="round" strokeLinejoin="round">
                    {visible.map(step => <g key={step.id} onClick={() => onSelect(step.id)} cursor="pointer"
                        opacity={current.id === step.id ? 1 : .64}>
                        {step.strokes.slice(0, step.id === current.id ? count : undefined).map(item => item.ink)}
                    </g>)}
                </g>
                {focus && (marked || !zoomed) && <PencilBrackets box={focus.box} />}
            </svg>
        </div>
        {zoomed && canPan && <small className={styles.source}>밀거나 방향키로 필기를 이동해 보세요.</small>}
        <div className={styles.playback}>
            <button type="button" className={styles.control} disabled={total < 2}
                onClick={() => setCursor({ step: current, count: count === total ? 1 : count, playing: !playing })}>
                {playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
                {playing ? "일시정지" : "획 재생"}
            </button>
            <input type="range" min={1} max={total} value={count} disabled={total < 2}
                aria-label={`${current.id}단계 표시할 획 수`}
                aria-valuetext={`${total}획 중 ${count}획 · 원본 ${stroke.number}번째 획`}
                onChange={event => setCursor({ step: current, count: Number(event.target.value), playing: false })} />
            <span>{count}/{total}획</span>
        </div>
        <div className={styles.source}>
            <span>원본 {first.number}{first !== stroke && `~${stroke.number}`}번째 획</span>
            {times && <span>{times} (한국 시각)</span>}
        </div>
    </>;
}

export default function InkLens({ evidence, selectedStepId, onSelectStep, focusStepId, backgroundUrl, pageAspectRatio }: InkLensProps) {
    const [zoomed, setZoomed] = useState(false);
    const [showProblem, setShowProblem] = useState(false);
    const pageHeight = pageAspectRatio && Number.isFinite(pageAspectRatio) && pageAspectRatio > 0
        ? PAGE_WIDTH / pageAspectRatio : PAGE_HEIGHT;
    const { region } = evidence;
    const steps = useMemo(() => prepareSteps(evidence, pageHeight), [evidence, pageHeight]);
    const focus = !evidence.truncated ? steps.find(s => s.id === focusStepId) : undefined;
    const current = steps.find(s => s.id === selectedStepId) ?? focus ?? steps[0];
    const image = backgroundUrl && /^(?:blob:|data:image\/(?:png|jpeg|webp);base64,)/i.test(backgroundUrl)
        ? backgroundUrl : undefined;

    if (!current) return <p role="status">{evidence.truncated
        ? "필기 기록이 길어 이 문항을 표시할 수 없습니다." : "이 문항에서 표시할 필기를 찾지 못했습니다."}</p>;

    return <section className={styles.lens} aria-label="필기 자세히 보기">
        <div className={styles.toolbar}>
            <strong aria-live="polite">{region.page}쪽 · {current.id}단계</strong>
            {focus && <button type="button" className={styles.focus} onClick={() => onSelectStep(focus.id)}>
                <Focus size={16} aria-hidden /> 확인 지점 {focus.id}
            </button>}
            <div className={styles.tools}>
                {image && <button type="button" className={styles.control} aria-pressed={showProblem}
                    onClick={() => {
                        if (!showProblem) setZoomed(false);
                        setShowProblem(!showProblem);
                    }}>
                    <FileText size={16} aria-hidden /> 문제 함께 보기
                </button>}
                <button type="button" className={styles.control} onClick={() => setZoomed(!zoomed)}>
                    {zoomed ? <ZoomOut size={16} aria-hidden /> : <ZoomIn size={16} aria-hidden />}
                    {zoomed ? "전체 보기" : "단계 확대"}
                </button>
            </div>
        </div>
        <Replay steps={steps} current={current} focus={focus}
            region={project(region, pageHeight)} background={showProblem ? image : undefined}
            zoomed={zoomed} onSelect={onSelectStep} />
        {steps.length > 1 && <StepPicker steps={steps} current={current} focus={focus} onSelect={onSelectStep} />}
        {evidence.truncated && <p className={styles.notice}>기록이 길어 필기 일부만 표시됩니다.</p>}
    </section>;
}
