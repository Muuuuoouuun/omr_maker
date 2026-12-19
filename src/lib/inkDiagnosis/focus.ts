import type { InkSubject } from "./coaching";

/** Optional review criteria chosen by a teacher. These are never inferred from a grade. */
const criteria = [
    { value: "math.sign", label: "이항과 부호", prompt: "항을 옮기기 전과 후에 양변에 같은 연산을 했는지 확인해 보세요." },
    { value: "math.condition", label: "조건과 범위", prompt: "구한 값이 처음 조건과 범위에 맞는지 대입해 보세요." },
    { value: "math.model", label: "관계를 식으로 옮기기", prompt: "식의 항마다 어떤 양을 뜻하는지 문제에서 찾아보세요." },
    { value: "math.cases", label: "경우 나누기", prompt: "경우를 나눈 기준을 적고 빠지거나 겹친 경우를 찾아보세요." },
    { value: "math.calculation", label: "계산과 검산", prompt: "계산 결과를 가리고 한 줄씩 다시 구해 보세요." },
    { value: "korean.question", label: "발문의 부정 표현", prompt: "발문에서 찾아야 하는 것이 적절한 내용인지, 적절하지 않은 내용인지 표시하세요." },
    { value: "korean.scope", label: "선지의 범위와 단정", prompt: "지문과 선지에서 범위나 확실성을 나타내는 말을 짝지어 보세요." },
    { value: "korean.subject", label: "주체와 관점", prompt: "누구의 말이나 생각인지 근거 문장 옆에 적어 보세요." },
    { value: "korean.cause", label: "원인과 결과", prompt: "지문에 나온 원인과 결과를 화살표로 이어 보세요." },
    { value: "korean.evidence", label: "지문 근거와 선지", prompt: "선지를 고른 근거 한 구절을 찾고 자신의 말로 설명해 보세요." },
    { value: "english.scope", label: "부정과 한정의 범위", prompt: "부정하거나 범위를 제한하는 표현이 어느 말까지 이어지는지 표시하세요." },
    { value: "english.flow", label: "문맥과 전환", prompt: "앞뒤 문장을 비교해 내용이나 감정이 달라지는 단서를 찾아보세요." },
    { value: "english.reference", label: "지시 대상", prompt: "대명사 대신 가리키는 말을 넣고 앞뒤가 자연스러운지 확인하세요." },
    { value: "english.grammar", label: "구문과 어법", prompt: "수식어를 묶고 주어와 동사를 연결해 문장 구조를 확인하세요." },
    { value: "english.meaning", label: "문맥 속 어휘", prompt: "해당 단어를 문맥에 맞는 다른 표현으로 바꾸어 읽어 보세요." },
] as const;

export type InkFocus = typeof criteria[number]["value"];

export function validInkFocus(value: unknown): value is InkFocus {
    return typeof value === "string" && criteria.some(item => item.value === value);
}

export function focusSubject(focus: InkFocus): InkSubject {
    return focus.split(".")[0] as InkSubject;
}

export function focusOptions(subject: InkSubject): readonly { value: InkFocus; label: string; prompt: string }[] {
    return criteria.filter(item => focusSubject(item.value) === subject);
}

export function focusLabel(value: unknown) {
    return criteria.find(item => item.value === value)?.label;
}

export type InkFocusRef = { attemptId: string; examId: string; questionId: number; questionNumber: number };
export type InkFocusHistory = { status: "ok"; matches: InkFocusRef[]; limited: boolean } | { status: "unavailable" };
