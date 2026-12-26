import { questionAnswerMax, questionChoiceCount, type Question } from "@/types/omr";

/** Explicit blank marker retained alongside 0 compatibility. */
export const FAST_ANSWER_BLANK = "-";

export type FastAnswerInputResult =
    | { ok: true; answers: Array<number | undefined> }
    | { ok: false; message: string };

/** Each digit is one question. Separators are ignored; 0/- keep a blank slot. */
export function parseFastAnswerInput(value: string, questions: Question[]): FastAnswerInputResult {
    if (questions.some(question => question.answerType === "numeric")) {
        const tokens = value.trim() ? value.trim().split(/[\s,;]+/) : [];
        if (tokens.length > questions.length) return { ok: false, message: "문항 수보다 정답 칸이 많습니다." };
        const answers = tokens.map(token => token === "-" || token === "0" ? undefined : Number(token));
        const index = tokens.findIndex((token, i) => token !== "-" && token !== "0"
            && (!/^[1-9]\d{0,2}$/.test(token) || Number(token) > questionAnswerMax(questions[i])));
        if (index >= 0) return { ok: false, message: `${questions[index].number}번은 1~${questionAnswerMax(questions[index])}입니다. 문항마다 공백으로 구분하세요.` };
        return { ok: true, answers };
    }
    const compact = value.replace(/[\s,;]+/g, "");
    if (/[^1-5\-0]/.test(compact)) {
        return { ok: false, message: "정답은 1~5, 빈 문항은 0 또는 -로 입력하세요. 잘못된 입력은 적용하지 않았습니다." };
    }
    if (compact.length > questions.length) {
        return { ok: false, message: `현재 ${questions.length}문항보다 정답 칸이 많습니다. 문항 수 또는 입력을 확인하세요. 아직 적용하지 않았습니다.` };
    }
    const answers = Array.from(compact, digit => digit === "0" || digit === "-" ? undefined : Number(digit));
    const incompatibleIndex = answers.findIndex((answer, index) => answer !== undefined && answer > questionChoiceCount(questions[index]));
    if (incompatibleIndex >= 0) {
        return { ok: false, message: `${questions[incompatibleIndex].number}번은 ${questionChoiceCount(questions[incompatibleIndex])}지선다입니다. 선택지 범위를 확인하세요. 아직 적용하지 않았습니다.` };
    }
    return { ok: true, answers };
}

/** Preserve separators and blank markers while editing a covered question on the OMR. */
export function editFastAnswer(value: string, index: number, answer: number | undefined, hasNumeric: boolean): string {
    let position = 0;
    const slot = hasNumeric ? /[^\s,;]+/g : /[^\s,;]/g;
    return value.replace(slot, token => position++ === index ? String(answer || FAST_ANSWER_BLANK) : token);
}

/** Clear only the tail previously covered by a valid quick-entry value. */
export function applyFastAnswers(questions: Question[], answers: Array<number | undefined>, previousAppliedLength: number): Question[] {
    let next = questions;
    const limit = Math.min(questions.length, Math.max(previousAppliedLength, answers.length));
    for (let index = 0; index < limit; index++) {
        const question = questions[index];
        const answer = answers[index];
        if (question.answer === answer) continue;
        if (next === questions) next = questions.slice();
        next[index] = { ...question, answer };
    }
    return next;
}
