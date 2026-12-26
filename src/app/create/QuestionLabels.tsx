import { ChevronLeft, ChevronRight, List, Rows3 } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { questionChoiceCount, type Question } from "@/types/omr";
import NumericAnswer from "@/components/NumericAnswer";

interface Props {
    questions: Question[];
    selectedId: number | null;
    choices: 4 | 5;
    suggestions: string[];
    select: (id: number) => void;
    editAnswer: (id: number, answer: number) => void;
    editLabel: (id: number, label: string) => void;
    remember: (label: string) => void;
    openBatch: () => void;
    applyRange: (start: number, end: number, label: string) => void;
}

export default function QuestionLabels({
    questions, selectedId, choices, suggestions, select, editAnswer, editLabel, remember, openBatch, applyRange,
}: Props) {
    const [range, setRange] = useState<{ start: string; end: string; label: string } | null>(null);
    const [sheet, setSheet] = useState(false);
    const fields = useRef(new Map<number, HTMLInputElement>());
    const index = Math.max(0, questions.findIndex(q => q.id === selectedId));
    const active = questions[index];
    useLayoutEffect(() => {
        if (sheet) return;
        const input = fields.current.get(0);
        if (input && input === document.activeElement) input.select();
    }, [active?.id, sheet]);
    if (!active) return null;

    function step(from: number, direction: number) {
        const next = questions[from + direction];
        if (!next) return;
        select(next.id);
        const field = fields.current.get(sheet ? next.id : 0);
        field?.focus();
        field?.select();
    }

    function labelField(q: Question, row: number) {
        const key = sheet ? q.id : 0;
        return <input
            ref={input => { if (input) fields.current.set(key, input); else fields.current.delete(key); }}
            data-label="" aria-label={q.number + "번 문항 라벨"}
            className="input-field" placeholder="라벨 입력" autoComplete="off"
            value={q.label ?? ""}
            onFocus={event => { select(q.id); event.currentTarget.select(); }}
            onChange={event => editLabel(q.id, event.target.value)}
            onBlur={event => {
                const text = event.target.value.trim();
                if (text !== event.target.value) editLabel(q.id, text);
                if (text) remember(text);
            }}
            onKeyDown={event => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing || event.keyCode === 229) return;
                event.preventDefault();
                const text = event.currentTarget.value.trim();
                if (!sheet) {
                    if (text !== (q.label ?? "")) editLabel(q.id, text);
                    if (text) remember(text);
                }
                step(row, event.shiftKey ? -1 : 1);
            }}
        />;
    }

    const start = Number(range?.start);
    const end = Number(range?.end);
    const validRange = Number.isInteger(start) && Number.isInteger(end) &&
        start >= 1 && end >= start && end <= questions.length && range?.label.trim();

    return <section className="question-labels" aria-label="문항별 라벨 편집">
        <div className="create-section-label">
            <span>문항 라벨</span>
            <span className="hint">{questions.filter(q => q.label?.trim()).length}/{questions.length} 입력</span>
            <button type="button" className="batch-jump" aria-expanded={!!range}
                onClick={() => setRange(range ? null : {
                    start: String(active.number), end: String(active.number), label: "",
                })}>{range ? "범위 닫기" : "범위로 적용"}</button>
        </div>
        {range && <form className="label-range" aria-label="빠른 라벨 범위" onSubmit={event => {
            event.preventDefault();
            if (!validRange) return;
            applyRange(start, end, range.label.trim());
            if (end === questions.length) {
                setRange(null);
            } else {
                const next = end + 1;
                select(questions[end].id);
                setRange({ start: String(next), end: String(Math.min(questions.length, next + end - start)), label: "" });
                event.currentTarget.querySelector<HTMLInputElement>("input[type=text]")?.focus();
            }
        }}>
            <div>
                <input type="number" aria-label="라벨 시작 번호" min={1} max={questions.length}
                    value={range.start} onChange={e => setRange({ ...range, start: e.target.value })} />
                <span>~</span>
                <input type="number" aria-label="라벨 끝 번호" min={1} max={questions.length}
                    value={range.end} onChange={e => setRange({ ...range, end: e.target.value })} />
                <input type="text" aria-label="범위 라벨" placeholder="라벨" value={range.label}
                    onChange={e => setRange({ ...range, label: e.target.value })}
                    onKeyDown={event => {
                        if (event.key === "Enter" && (event.nativeEvent.isComposing || event.keyCode === 229)) event.preventDefault();
                    }} />
                <button type="submit" disabled={!validRange}>적용</button>
            </div>
            <button className="batch-jump" type="button" onClick={openBatch}>단원·개념·난이도 설정으로 이동</button>
        </form>}
        <div className="label-layout" role="group" aria-label="라벨 편집 방식">
            <button type="button" aria-pressed={!sheet} onClick={() => setSheet(false)}><List size={15}/>연속 입력</button>
            <button type="button" aria-pressed={sheet} onClick={() => setSheet(true)}><Rows3 size={15}/>문항 시트</button>
        </div>
        {sheet ? <div className="label-sheet scroll-custom">
            {questions.map((q, i) => <div key={q.id} className={q.id === active.id ? "active" : ""}>
                <span>{q.number}번</span>
                {q.answerType === "numeric"
                    ? <NumericAnswer compact number={"시트 " + q.number} value={q.answer}
                        onFocus={() => select(q.id)} onChange={answer => editAnswer(q.id, answer)} />
                    : <select className="input-field" aria-label={q.number + "번 시트 정답"}
                        value={q.answer ?? ""} onFocus={() => select(q.id)}
                        onChange={event => editAnswer(q.id, Number(event.target.value))}>
                        <option value="">-</option>
                        {Array.from({ length: questionChoiceCount(q, choices) }, (_, n) =>
                            <option key={n} value={n + 1}>{n + 1}</option>)}
                    </select>}
                {labelField(q, i)}
            </div>)}
        </div> : <>
            <div className="label-line">
                <button type="button" aria-label="이전 라벨 문항" disabled={!index} onClick={() => step(index, -1)}><ChevronLeft size={16}/></button>
                <strong>{active.number}번</strong>
                {labelField(active, index)}
                <button type="button" aria-label="다음 라벨 문항" disabled={index === questions.length - 1} onClick={() => step(index, 1)}><ChevronRight size={16}/></button>
            </div>
            <div className="label-suggestions">
                {suggestions.slice(0, 6).map(label => <button key={label} type="button"
                    title={label} aria-pressed={active.label === label}
                    onClick={() => {
                        select(active.id);
                        editLabel(active.id, label);
                        remember(label);
                        step(index, 1);
                    }}>{label}</button>)}
            </div>
        </>}
        <p>Enter 다음 문항 · Shift + Enter 이전 문항</p>
    </section>;
}
