import { useEffect, useMemo, useState } from "react";
import { strokeTime } from "@/lib/solutionEvents";
import { parseStoredDrawingPath } from "@/lib/drawingPath";
import type { QuestionPdfRegion } from "@/types/omr";
import styles from "@/components/MistakeHistory.module.css";

export interface ReplayTarget {
    number: number;
    region: QuestionPdfRegion;
}

export default function StrokeReplay({ paths, page, target, onSeek, onInsert }: {
    paths: string[];
    page: number;
    target?: ReplayTarget;
    onSeek: (count: number) => void;
    onInsert?: (text: string) => void;
}) {
    const [playing, setPlaying] = useState(false);
    const [count, setCount] = useState(paths.length);
    const [inserted, setInserted] = useState("");
    const completedAt = count && paths[count - 1] ? parseStoredDrawingPath(paths[count - 1])?.completedAt : undefined;
    const region = target?.region;
    const first = useMemo(() => !region ? -1 : paths.findIndex(path => {
        const stroke = parseStoredDrawingPath(path);
        return stroke && stroke.mode !== "eraser" && stroke.points.some(({ x, y }) =>
            x >= region.x && x <= region.x + region.width && y >= region.y && y <= region.y + region.height);
    }), [paths, region]);
    useEffect(() => {
        if (!playing) return;
        const timer = window.setTimeout(() => {
            setCount(Math.min(count + 1, paths.length));
            if (count + 1 >= paths.length) setPlaying(false);
        }, 180);
        return () => window.clearTimeout(timer);
    }, [count, playing, paths.length]);
    useEffect(() => { onSeek(count); }, [count, onSeek]);
    function seek(next: number) {
        setPlaying(false);
        setCount(next);
    }
    return <section aria-label="필기 순서 재생" style={{ background: "var(--surface)", padding: ".65rem", fontSize: ".82rem" }}>
        <div className={styles.line}>
            <strong>{page}쪽 · {count}/{paths.length}획</strong>
            {completedAt && <span>획 완료 {strokeTime(completedAt)} (한국 시각)</span>}
            <button className="btn btn-secondary" type="button" onClick={() => {
                if (count === paths.length) setCount(0);
                setPlaying(!playing);
            }}>{playing ? "일시정지" : "필기 재생"}</button>
            <input type="range" min={0} max={paths.length} value={count} aria-label="표시할 필기 획 수"
                style={{ flex: "1 1 8rem", minWidth: 0 }} onChange={event => seek(Number(event.target.value))} />
            {target && first >= 0 && <button type="button" className="btn btn-secondary" onClick={() => seek(first + 1)}>
                {target.number}번 영역 첫 획
            </button>}
            <button type="button" className="btn btn-secondary" onClick={() => seek(paths.length)}>전체 보기</button>
            {onInsert && <button type="button" className="btn btn-secondary" disabled={!count} onClick={() => {
                setPlaying(false);
                const position = `${page}쪽 ${count}번째 획`;
                onInsert(`[${position}] `);
                setInserted(position + " 위치를 피드백에 넣었습니다. 설명을 적고 저장하세요.");
            }}>이 지점을 피드백에 넣기</button>}
        </div>
        <small>이 페이지에 저장된 획 순서를 일정한 속도로 보여줍니다. {target && first < 0 && `${target.number}번 영역에 연결된 획이 없습니다.`}</small>
        {onInsert && <div role="status">{inserted}</div>}
    </section>;
}
