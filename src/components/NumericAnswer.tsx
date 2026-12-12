"use client";

export default function NumericAnswer({ number, value, onChange, correct, onFocus, compact }: {
    number: number | string;
    value?: number;
    onChange?: (value: number, timeStamp: number) => void;
    compact?: boolean;
    correct?: number;
    onFocus?: () => void;
}) {
    if (!onChange) return <span style={{ fontVariantNumeric: "tabular-nums" }}>
        {value ?? "—"}{correct !== undefined && correct !== value && <strong> · 정답 {correct}</strong>}
    </span>;
    return <input type="text" inputMode="numeric" pattern="[1-9][0-9]{0,2}" autoComplete="off"
        aria-label={`${number}번 단답형 답안 (1~999)`} placeholder={compact ? "답" : "1~999"}
        className="input-field" value={value ?? ""}
        style={{ width: compact ? "44px" : "5.25em", minHeight: "44px", minWidth: 0, maxWidth: "100%", padding: ".35em .1em", textAlign: "center", fontSize: "16px" }}
        onClick={event => event.stopPropagation()} onFocus={onFocus}
        onChange={event => {
            const text = event.currentTarget.value;
            if (text === "" || /^[1-9]\d{0,2}$/.test(text)) onChange(Number(text), event.timeStamp);
        }} />;
}
