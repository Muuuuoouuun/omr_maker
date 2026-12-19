import { describe, expect, it } from "vitest";
import type { Question } from "@/types/omr";
import { suggestCsatSkills } from "./csatSkillSuggestions";
import type { PdfTextLocatorItem } from "./pdfQuestionDetection";

const box = { page: 2, x: .06, y: .24, width: .41, height: .22 };
const location = { page: 2, x: .08, y: .246 };
const question: Question = { id: 932, number: 8, pdfLocation: location, pdfRegion: box };
const directions = { page: 2, x: .06, y: .18, width: .41, height: .04 };
const shared: Question = { ...question, passagePdfRegions: [directions] };

function text(str: string, y = .26, x = .08, width = .3): PdfTextLocatorItem {
    return { str, x, y, width, height: .011 };
}

function suggest(subject: string, items: PdfTextLocatorItem[], q = question) {
    return suggestCsatSkills(subject, [q], [{ page: 2, items }]);
}

const tagged = (skill: string) => [{ questionId: question.id, questionNumber: question.number, skill }];

describe("optional CSAT skill suggestions from printed tasks", () => {
    it.each([
        ["영어", "다음 글에 드러난 인물의 심경 변화로 가장 적절한 것은?", "심경 변화"],
        ["영어", "다음 글의 밑줄 친 부분 중 어법상 틀린 것은?", "어법 판단"],
        ["영어", "다음 글의 내용을 한 문장으로 요약하고자 한다. 빈칸에 들어갈 말로 가장 적절한 것은?", "요약문 완성"],
        ["영어", "윗글의 제목으로 가장 적절한 것은?", "제목 추론"],
        ["영어", "다음 도표의 내용과 일치하지 않는 것은?", "도표 해석"],
        ["국어", "윗글의 내용과 일치하지 않는 것은?", "내용 일치"],
        ["국어", "두 학자의 관점을 비교한 내용으로 가장 적절한 것은?", "관점 대조"],
        ["국어", "윗글의 관점에 대한 비판으로 적절한 것은?", "관점 비판"],
        ["국어", "글쓴이의 입장에서 제기할 수 있는 비판으로 적절한 것은?", "관점 적용"],
        ["국어", "<보기>를 참고하여 두 작품을 감상한 내용으로 적절하지 않은 것은?", "보기 활용 감상"],
        ["국어", "윗글을 바탕으로 <보기>를 이해한 내용으로 가장 적절한 것은?", "보기 적용"],
        ["국어", "윗글에서 문맥상 뜻이 가장 가까운 의미로 쓰인 것은?", "문맥상 어휘"],
        ["수학", "다음 함수의 극한값을 구하시오.", "함수의 극한"],
        ["수학", "함수 f에 대하여 lim x→0 f(x)의 값은?", "함수의 극한"],
        ["수학", "함수 f(x)=2sin(x)+1의 주기가 2π일 때 함수의 최댓값은?", "삼각함수의 최댓값"],
        ["수학", "정적분 ∫₀¹ f(x)dx의 값을 구하시오.", "정적분 계산"],
        ["수학", "카드 2장을 나열하는 경우의 수는?", "경우의 수"],
        ["수학", "등차수열에서 세 번째 항의 값은?", "등차수열"],
    ])("recognizes an explicit %s task, %s", (subject, prompt, skill) => {
        expect(suggest(subject, [text("8. " + prompt)])).toEqual(tagged(skill));
    });

    it("sorts split full-width markers, ignores the opposite column and never writes source or answer fields", () => {
        const row = { ...question, answer: 2, tags: { source: "지문", subject: "영어", concept: "기존 개념" } };
        const items = [
            text("것은？ [3점]", .276), text("① 다음 글의 제목으로", .30),
            text("8. 다음 도표의 내용과 일치하는 것은?", .26, .57),
            text("다음 글의 주제로 적절한", .261, .117), text("．", .26, .092, .006), text("８", .26, .08, .01),
        ];
        const before = structuredClone({ row, items });
        expect(suggest("영어", items, row)).toEqual(tagged("주제 파악"));
        expect({ row, items }).toEqual(before);
        const renumbered = { ...row, id: 62, number: 32, answer: 5 };
        expect(suggest("영어", [text("32. 다음 글의 주제로 적절한 것은?")], renumbered))
            .toEqual([{ questionId: 62, questionNumber: 32, skill: "주제 파악" }]);
    });

    it("allows raised mathematical text on the same printed line", () => {
        const items = [
            text("곡선과 직선이 만나는 점의", .255, .11), text("8.", .26, .08, .02),
            text("개수를 구하시오.", .278),
        ];
        expect(suggest("수학", items)).toEqual(tagged("교점의 개수"));
    });

    it.each([
        ["[7～9] 다음 빈칸에 들어갈 말로 가장 적절한 것을 고르시오.", "빈칸 추론"],
        ["[7~8] 주어진 글 다음에 이어질 글의 순서로 가장 적절한 것을 고르시오.", "글의 순서"],
        ["［８∼９］ 글의 흐름으로 보아, 주어진 문장이 들어가기에 가장 적절한 곳을 고르시오.", "문장 삽입"],
    ])("requires the linked direction to cover the printed number, %s", (instruction, skill) => {
        const items = [text(instruction, .196), text("8. After a long winter, a robin arrived.")];
        expect(suggest("영어", items, shared)).toEqual(tagged(skill));
        expect(suggest("영어", items)).toEqual([]);
        expect(suggest("영어", [items[0], text("8.")], shared)).toEqual([]);
        expect(suggest("영어", [items[0], text("9. We walked home.")], shared)).toEqual([]);
        expect(suggest("영어", [text("[9~11] " + instruction.slice(instruction.indexOf(" ") + 1), .2), items[1]], shared)).toEqual([]);
    });

    it("can follow a two-line direction on the previous page, but blocks listening and conflicting tasks", () => {
        const pages = [
            { page: 1, items: [text("[7~8] 글의 흐름으로 보아, 주어진 문장이", .19), text("들어가기에 가장 적절한 곳을 고르시오.", .207)] },
            { page: 2, items: [text("8."), text("Every year we travel.", .278)] },
        ];
        const q = { ...shared, passagePdfRegions: [{ ...directions, page: 1 }] };
        expect(suggestCsatSkills("영어", [q], pages)).toEqual(tagged("문장 삽입"));
        pages[1].items = [text("8. 다음 글의 주제로 적절한 것은?")];
        expect(suggestCsatSkills("영어", [q], pages)).toEqual([]);
        pages[0].items = [text("[7~8] 다음을 듣고, 물음에 답하시오.", .19)];
        expect(suggestCsatSkills("영어", [q], pages)).toEqual([]);
    });

    it.each([
        ["영어", "8. 대화를 듣고, 다음 안내문의 내용과 일치하지 않는 것을 고르시오."],
        ["영어", "다음 글의 주제로 적절한 것은?"],
        ["영어", "8. 다음 글의 제목과 주제를 논하시오."],
        ["영어", "8. 다음 글의 주제로 가장 적절한 ① 어법상 틀린 것은?"],
        ["영어", "8. 다음 글을 읽고 답하시오."],
        ["국어", "8. ㉠의 설명으로 옳은 것은? ① 윗글의 내용과 일치한다."],
        ["국어", "8. 두 글의 서술 방식과 표현상 특징에 대한 설명으로 적절한 것은?"],
        ["국어", "8. 두 인물이 등장하는 이야기에서 적절한 것은?"],
        ["수학", "8. 부정적분의 값을 구하시오."],
        ["수학", "8. 정적분의 값이 4일 때 함수 f의 최댓값은?"],
        ["수학", "8. 수열의 극한값을 구하시오."],
        ["수학", "8. 함수 f에 대하여 lim x→0 f(x)가 1일 때, f(3)의 값은?"],
        ["수학", "8. 등차수열과 등비수열의 첫 항의 합은?"],
        ["수학", "8. \ue05b\ue03c\ue06f의 값은?"],
        ["한국사", "8. 윗글의 내용과 일치하는 것은?"],
    ])("abstains on insufficient or conflicting evidence in %s, %s", (subject, stem) => {
        expect(suggest(subject, [text(stem)])).toEqual([]);
    });

    it("never reuses prior skills, unlinked headings, adjacent choices or malformed locations", () => {
        const prompt = [text("8. 다음 글의 제목으로 가장 적절한 것은?")];
        for (const q of [
            { ...question, tags: { skill: "직접 입력" } }, { ...question, tags: { subject: "수학" } },
            { ...question, contentAnalysis: { status: "reviewed" as const, concepts: [], trapPoints: [], summary: "", appliedTags: { skill: "교사 확정" } } },
            { ...question, pdfLocation: { ...location, page: 3 } }, { ...question, pdfRegion: { ...box, width: NaN } },
            { ...question, pdfRegion: undefined },
        ]) expect(suggest("영어", prompt, q)).toEqual([]);
        const pages = [{ page: 2, items: prompt }];
        expect(suggestCsatSkills("영어", [question, question], pages)).toEqual([]);
        expect(suggestCsatSkills("영어", [question], [...pages, ...pages])).toEqual([]);
        expect(suggest("영어", [text("8. 알맞은 것을 고르시오."), text("① 어법상 틀린 것은?", .28)])).toEqual([]);
        expect(suggest("영어", [...prompt, text("8. 다음 글의 주제로 적절한 것은?", .29)])).toEqual([]);
        expect(suggest("국어", [text("8. 다음 글을 읽으시오."), text("문장을 분석한 내용으로 적절한 것은?", .28)])).toEqual([]);
        expect(suggest("영어", [text("8. 다른 물음은?"), ...prompt.map(p => ({ ...p, y: .34 }))])).toEqual([]);
        expect(suggest("영어", [text("8. 다음 글의 제목으로 적절한 것은?", .26, .445, .32)])).toEqual([]);
        expect(suggest("영어", [text("8. " + "x".repeat(2050))])).toEqual([]);
        expect(suggest("영어", Array(12_001).fill(prompt[0]))).toEqual([]);
    });
});
