import { describe, expect, it, vi } from "vitest";
import { safePractice } from "./safePractice";
import { analyzeInkVision, type InkDiagnosis } from "./vision.server";

const math = { subject: "math", answerType: "numeric", correctAnswer: 5, sitting: "retake" } as const;
const reading = { subject: "korean", answerType: "choice", correctAnswer: 2, sitting: "retake" } as const;
const finding: InkDiagnosis = {
    kind: "reasoning", stepId: 2, confidence: "high", observed: "5a = 55 + 30",
    explanation: "양변에서 같은 수를 빼는 과정에 부호 오류가 있어요.",
    hint: "왼쪽에서 상수항을 없애려면 어떤 연산을 해야 하나요?",
    retry: "구한 값을 처음 조건에 대입해 보세요.",
};

describe("generated practice for teacher review", () => {
    it("separates a plural expression from a count stated in the cited text", () => {
        const english = { ...reading, subject: "english" } as const;
        const readingTask = {
            ...finding, observed: "one decision only",
            explanation: "원문은 “a sequence of decisions”라고 했어요.",
            hint: "결정이 몇 개로 표현되는지 확인해 보시겠어요?",
            retry: "몇 번 일어나는지 근거를 찾아 써 보세요.",
        };
        const qualified = safePractice(english, readingTask);
        expect(qualified.hint).toContain("어디까지");
        expect(qualified.retry).toContain("원문으로 확인되는");
        expect(qualified.explanation).toBe(readingTask.explanation);
        const stated = { ...readingTask, explanation: "본문에는 “They made three decisions.”라고 적혀 있어요." };
        expect(safePractice(english, stated)).toBe(stated);
        const ordinal = { ...readingTask, hint: "몇 번째 문장인가요?", retry: "몇 번 문항인지 찾아보세요." };
        expect(safePractice(english, ordinal)).toBe(ordinal);
    });

    it.each([
        "정답은 5입니다. 왜 그런지 설명해 보세요.",
        "정답이 ５가 되는 이유는 무엇인가요?",
        "5가 정답이라는 것을 어떻게 확인하나요?",
        "정답인 5를 원래 식에 넣어 보세요.",
        "최종 계산값은 5예요.",
        "a = 5를 원래 식에 넣어 확인해 보세요.",
        "따라서 a의 값은 5입니다. 검산해 볼까요?",
        "The answer is (5). 계산을 확인해 보세요.",
    ])("replaces a disclosed numeric answer in %s", hint => {
        const replaced = safePractice(math, { ...finding, hint });
        expect(replaced.hint).toContain("양변");
        expect(replaced.retry).toBe(finding.retry);
    });

    it.each([
        "정답은 ②번입니다. 그 이유를 설명해 볼까요?",
        "정답인 2번을 고르는 근거를 찾아보세요.",
        "정답 번호는 (2)입니다. 지문과 대조하세요.",
        "②가 맞는 이유를 적어 보세요.",
        "두 번째 선택지가 옳은 근거를 찾으세요.",
        "2번 선지를 다시 골라 보세요.",
        "Choose option 2. 근거를 찾아보세요.",
    ])("replaces a disclosed choice in %s", retry => {
        const replaced = safePractice(reading, { ...finding, retry });
        expect(replaced.retry).toContain("주체와 범위");
        expect(replaced.retry).toContain("정답을 가리고");
        expect(replaced.hint).toBe(finding.hint);
    });

    it.each([
        "2×15+5a=55에서 30을 이항하려면 어떻게 할까요?",
        "5a = 5를 양변에 같은 수를 나누어 정리해 보세요.",
        "k가 1부터 5까지 변할 때 항을 모두 적어 보세요.",
        "정답은 5 이상이어야 한다는 조건을 확인했나요?",
        "함수의 x = 5에서의 기울기를 구해 보세요.",
        "문제에서 주어진 x = 5를 대입한 뒤 식을 정리해 보세요.",
        "x=5일 때와 x=6일 때의 함수값을 비교하세요.",
        "양변에 5를 더하면 어떤 항이 사라질까요?",
        "5단계에서 답이 15가 된 이유는 무엇인가요?",
        "한 변의 길이가 5cm라면 넓이는 얼마인가요?",
        "a = 5b에서 두 변수의 비를 확인해 보세요.",
        "a = 5 + 30이 원래 등식에 맞나요?",
        "x = −5를 넣으면 어떤 결과가 나오나요?",
    ])("retains quantities, labels, and given conditions in %s", hint => {
        const draft = { ...finding, hint };
        expect(safePractice(math, draft)).toBe(draft);
    });

    it.each([
        "선택 번호를 가리고, 해당 문장의 주어 부분을 근거로 ④가 왜 일치하지 않는지 한 문장으로 다시 설명해 보세요.",
        "답을 가리고 글의 주어를 짚어 ④가 원문과 어긋나는 이유를 한 문장으로 설명해 보세요.",
        "4번 선지에서 근거가 되는 단어를 찾아보세요.",
        "４ 번 선택지와 지문의 차이가 무엇인가요?",
        "선지 (4)의 시제를 원문과 비교하세요.",
        "네 번째 보기는 왜 지문과 다른가요?",
        "넷째 선지와 같은 표현을 지문에서 찾아보세요.",
        "❹번과 원문의 주어를 대조해 보세요.",
        "답을 가리고 4번의 표현을 지문과 비교하세요.",
        "②와 ④의 주어가 어떻게 다른가요?",
        "③/④를 비교해 설명해 보세요.",
        "Option 4에서 주어가 누구인가요?",
    ])("removes the key from suggested practice without requiring a verdict in %s", text => {
        const input = { ...reading, subject: "english" as const, correctAnswer: 4 };
        const hintOnly = safePractice(input, { ...finding, hint: text });
        expect(hintOnly.hint).toContain("연결어");
        expect(hintOnly.retry).toBe(finding.retry);
        const retryOnly = safePractice(input, { ...finding, retry: text });
        expect(retryOnly.hint).toBe(finding.hint);
        expect(retryOnly.retry).toContain("주어와 동사");
        expect(retryOnly.retry).not.toMatch(/[④4４]/);
    });

    it.each([
        "①과 ④의 주어가 어떻게 다른가요?",
        "2단계와 2번 줄에서 어떤 조건을 썼나요?",
        "두 번째 문단의 2번째 문장을 확인하세요.",
        "답을 가리고 2번 문항의 두 번째 조건을 다시 읽어 보세요.",
        "12번 문항의 ①에서 단서를 찾아보세요.",
    ])("keeps other choices, question numbers and line numbers in %s", hint => {
        const draft = { ...finding, hint };
        expect(safePractice(reading, draft)).toBe(draft);
    });

    it.each([
        "식 ④와 식 (4)를 비교한 다음 4단계의 부호를 확인하세요.",
        "보기 4x + 1에서 상수항은 무엇인가요?",
        "답을 가리고 4x + 4 = 24에 넣어 검산해 보세요.",
        "동전을 4번 던진 뒤 가능한 결과를 적어 보세요.",
        "이 연산을 4번씩 반복하면 어떻게 되나요?",
    ])("does not confuse a calculation with a math choice in %s", retry => {
        const draft = { ...finding, retry };
        expect(safePractice({ ...math, answerType: "choice", correctAnswer: 4 }, draft)).toBe(draft);
    });

    it("preserves the original evidence, linked steps and teacher review status", () => {
        const diagnosis = {
            ...finding, kind: "supported" as const, hint: "정답은 ②입니다.", retry: "2번이 맞는 이유를 정리하세요.",
            comparison: { change: "repaired" as const, priorStepId: 1, observed: "before", explanation: "근거가 달라졌어요." },
        };
        const revised = safePractice({ ...reading, subject: "english" }, diagnosis);
        expect(revised).toEqual({ ...diagnosis, hint: expect.stringContaining("연결어"), retry: expect.stringContaining("주어와 동사") });
        expect(diagnosis.hint).toBe("정답은 ②입니다.");
    });

    it("uses a matching check for transfer and never asks about a previous line at step one", () => {
        const draft = { ...finding, stepId: 1, hint: "답은 5입니다.", retry: "정답은 5입니다." };
        expect(safePractice(math, draft).hint).toContain("처음 식");
        const transfer = safePractice({ ...math, sitting: "original" }, { ...draft, kind: "transfer" });
        expect(transfer.hint).toContain("제출한 답");
        expect(transfer.retry).toContain("옮겨");
    });

    it("applies to the parsed result before the editor can offer the suggestion", async () => {
        const response = { ...finding, hint: "정답은 5입니다.", retry: "a=5를 대입해서 확인하세요." };
        const fake = vi.fn(async () => Response.json({
            stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(response) }],
        }));
        vi.stubGlobal("fetch", fake);
        vi.stubEnv("ANTHROPIC_API_KEY", "test-only");
        vi.stubEnv("OMR_INK_MODEL", "");
        try {
            const result = await analyzeInkVision({
                ...math, stepIds: [1, 2], selectedAnswer: 17,
                inkPng: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a1sAAAAASUVORK5CYII=",
            });
            expect(result).toEqual({ status: "ok", diagnosis: safePractice(math, response) });
            expect(fake).toHaveBeenCalledOnce();
        } finally {
            vi.unstubAllEnvs();
            vi.unstubAllGlobals();
        }
    });
});
