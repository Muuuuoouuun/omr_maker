import { describe, expect, it, vi } from "vitest";
import { extractAnswersFromText, parseAnswerKeyPdf } from "./answerParser";
import { describeAnswerKey } from "@/app/create/useAnswerKeyDetection";
import { isCsatNumeric } from "@/lib/csatImport";

const pdf = vi.hoisted(() => ({ getDocument: vi.fn(), destroy: vi.fn(async () => {}) }));
vi.mock("@/lib/pdfjsRuntime", () => ({
    loadPdfJs: async () => pdf, PDF_CMAP_OPTIONS: {},
}));

function mockPdf(...pages: string[][]) {
    pdf.getDocument.mockReturnValueOnce({
        destroy: pdf.destroy,
        promise: Promise.resolve({
            numPages: pages.length,
            getPage: async (number: number) => ({
                getTextContent: async () => ({
                    items: pages[number - 1].map((str, i) => ({ str, transform: [1, 0, 0, 1, i, 0] })),
                }),
                cleanup() {},
            }),
        }),
    });
    return new File(["%PDF"], "답지.pdf", { type: "application/pdf" });
}

function mathKey(form: string) {
    const tokens = ["2027학년도 대학수학능력시험", "수학 영역 정답표", `( ${form} ) 형`, "확률과 통계", "미적분", "기하", "배점"];
    for (let n = 1; n <= 30; n++) {
        for (let j = 0; j < (n <= 22 ? 1 : 3); j++) {
            const value = n === 16 ? "2" : String(168 + j);
            tokens.push(String(n), isCsatNumeric(n) ? value : (form === "홀수" ? "④" : "③"), n <= 10 ? "4" : "3");
        }
    }
    return tokens;
}

describe("answer key upload detection", () => {
    it("shares an in-flight read and its cached result without conflating files with identical names", async () => {
        const file = mockPdf(["문항 1 2 정답 ③ ② 배점 2 3"]);
        const read = vi.spyOn(file, "arrayBuffer");
        const first = await Promise.all([parseAnswerKeyPdf(file, "detect"), parseAnswerKeyPdf(file, "detect")]);
        expect(first[0]).toBe(first[1]);
        expect(describeAnswerKey(first[0])).toBe("정답 2개 감지 · 총 5점");
        expect((await parseAnswerKeyPdf(file))[0].answer).toBe(3);
        expect(read).toHaveBeenCalledTimes(1);
        const replacement = mockPdf(["1. ⑤ 2. ④"]);
        expect((await parseAnswerKeyPdf(replacement))[0].answer).toBe(5);
    });

    it("separates both forms and all three electives before the teacher chooses", async () => {
        const file = mockPdf(mathKey("홀수"), mathKey("짝수"));
        const result = await parseAnswerKeyPdf(file, "detect");
        expect(result.answers).toEqual([]);
        expect(describeAnswerKey(result)).toBe("수능 수학 · 30문항 · 6개 유형");
        expect(result.variants[1].answers[28]).toMatchObject({ answer: 169, score: 3, answerType: "numeric" });
        expect(result.variants[1].answers[15]).toMatchObject({ answer: 2, answerType: "numeric" });
        expect(result.variants[4].answers[0].answer).toBe(3);
        await expect(parseAnswerKeyPdf(file)).rejects.toThrow("유형");
    });

    it("keeps scans empty and refuses ambiguous or truncated keys", async () => {
        expect(await parseAnswerKeyPdf(mockPdf([]))).toEqual([]);
        await expect(parseAnswerKeyPdf(mockPdf(["1. ①"], ["1. ②"]))).rejects.toThrow("페이지마다");
        await expect(parseAnswerKeyPdf(mockPdf(mathKey("짝수").slice(0, -3)))).rejects.toThrow("누락");
    });

    it("extracts only aligned points and never shifts incomplete table rows", () => {
        const table = extractAnswersFromText("문항 번호 정답 배점 1 ① 2.5점 2 ④ 3점");
        expect(table.map(r => [r.questionNum, r.answer, r.score])).toEqual([[1,1,2.5],[2,4,3]]);
        expect(extractAnswersFromText("문항 정답 배점 1 ① 2 2 ③")).toEqual([]);
        expect(extractAnswersFromText("문항 1 2 정답 ⑤④ 배점 3").map(row => row.score)).toEqual([undefined, undefined]);
    });
});
