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

    it("keeps a neutral comparison or question number", () => {
        const draft = { ...finding, hint: "②와 ④의 주어가 어떻게 다른가요?", retry: "2번 문항의 두 번째 조건을 다시 읽어 보세요." };
        expect(safePractice(reading, draft)).toBe(draft);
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
