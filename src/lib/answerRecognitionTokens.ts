const ANSWER_MAP: Record<string, number> = {
    "ᄀ": 1, "ᄂ": 2, "ᄃ": 3, "ᄅ": 4, "ᄆ": 5,
    A: 1,
    B: 2,
    C: 3,
    D: 4,
    E: 5,
    "가": 1,
    "나": 2,
    "다": 3,
    "라": 4,
    "마": 5,
};

export function normalizeAnswerValue(value: unknown): number | null {
    if (typeof value === "number") {
        return Number.isInteger(value) && value >= 1 && value <= 5 ? value : null;
    }
    if (typeof value !== "string") return null;

    const token = value.normalize("NFKC").trim().match(/^(?:정답\s*[:：]?\s*)?([1-5A-E가나다라마ᄀᄂᄃᄅᄆ])\s*(?:번)?$/i)?.[1];
    if (!token) return null;
    return /^[1-5]$/.test(token) ? Number(token) : ANSWER_MAP[token.toUpperCase()] ?? null;
}

export function parseQuestionNumber(value: unknown): number | null {
    if (typeof value === "number") return Number.isSafeInteger(value) && value > 0 && value <= 999 ? value : null;
    if (typeof value !== "string") return null;
    const token = value.normalize("NFKC").trim();
    const match = token.match(/^(?:Q\s*|문항(?:\s*번호)?\s*|제\s*)?(\d{1,3})(?:\s*번(?:\s*문제)?)?[.)]?$/i)
        ?? token.match(/^\[(\d{1,3})\]$/)
        ?? token.match(/^\((\d{1,3})\)$/);
    return match && Number(match[1]) > 0 ? Number(match[1]) : null;
}
