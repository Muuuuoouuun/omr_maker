// Only this short enum may cross the provider boundary. Metadata is teacher-supplied.
export type InkSubject = "math" | "korean" | "english" | "other";

export function inkSubject(value?: string): InkSubject {
    if (typeof value !== "string" || value.length > 80) return "other";
    const label = value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, "");
    if (/^(?:수학(?:영역|[iⅠ]{1,2}|[12]|상|하)?|대수|확률과통계|미적분|기하|math(?:ematics)?)$/.test(label)) return "math";
    if (/^(?:국어(?:영역)?|독서|문학|언어와매체|화법과작문|korean)$/.test(label)) return "korean";
    if (/^(?:영어(?:영역|독해|[iⅠ]{1,2}|[12])?|english)$/.test(label)) return "english";
    return "other";
}

const guides = {
    math: {
        name: "수학", focus: "조건 · 식 변형 · 계산",
        check: "바로 앞 식에서 이 줄로 넘어올 때 양변에 어떤 연산을 했나요?",
        retry: "부호와 괄호를 표시하고, 구한 값을 처음 조건에 대입해 보세요.",
        recovered: "답을 구하는 데 쓴 식 한 줄을 고르고, 그 변형이 성립하는 이유를 설명해 보세요.",
    },
    korean: {
        name: "국어", focus: "발문 · 지문 근거 · 선지 판단",
        check: "선택한 보기의 어느 표현을 지문의 어떤 문장과 연결했나요?",
        retry: "주체와 범위를 표시한 뒤, 지문에 없는 단정이나 예외가 선지에 더해졌는지 확인하세요.",
        recovered: "발문이 무엇을 묻는지 확인하고, 이번 선지를 고른 이유를 지문 한 문장으로 설명해 보세요.",
    },
    english: {
        name: "영어", focus: "구문 · 어휘 · 문맥 단서",
        check: "어떤 연결어나 지시어가 앞뒤 문장의 관계를 결정하나요?",
        retry: "주어와 동사를 찾고, 앞뒤 두 문장을 연결하는 말의 뜻을 살려 다시 읽어 보세요.",
        recovered: "선택의 근거가 된 영어 표현을 짚고, 앞뒤 문장과 연결해 뜻을 설명해 보세요.",
    },
    other: {
        name: "풀이", focus: "조건 · 근거 · 답안",
        check: "이 단계의 판단은 문제의 어느 조건에서 나온 것인가요?",
        retry: "조건과 직접 확인한 사실을 나눠 적고 마지막 답과 대조해 보세요.",
        recovered: "정답을 고른 근거를 한 가지 짚고, 다음에도 적용할 방법을 적어 보세요.",
    },
};

export function subjectGuide(value?: string) {
    return guides[inkSubject(value)];
}
