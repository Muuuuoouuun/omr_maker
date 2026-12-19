import { buildInkFixtures } from "./index.mjs";
import { buildLanguageFixtures } from "./languages.mjs";
import { writeNote } from "../../src/lib/inkDiagnosis/sample/languagePen.mjs";
import { A4, createWriter } from "../../src/lib/inkDiagnosis/sample/pen.mjs";

// The target is the first visible repair or contradiction in the *new* work.
// No target is inferred from a changed selection or borrowed from the first sitting.
// Each link separately identifies the prior visible error (one-based). "different"
// means a distinct incorrect statement, without attributing a cause to the learner.
const retakes = [
    {
        originalId: "linear-sign", kind: "supported", line: 2,
        link: { priorLine: 2, change: "repaired" },
        lines: ["3x-6=24", "3x=24+6", "3x=30", "x=10"],
        reason: "두 번째 줄에서 우변에 6을 더했다. 양변에 6을 더해 상수항을 없앤 식이 보인다.",
    },
    {
        originalId: "inequality", kind: "supported", line: 3,
        link: { priorLine: 3, change: "repaired" },
        lines: ["3-2x<-7", "-2x<-10", "x>5", "6,7,8", "n=3"],
        reason: "음수로 나누며 부등호를 바꿨고, 조건에 맞는 자연수 6, 7, 8을 적었다.",
    },
    {
        originalId: "choice-offset", kind: "reasoning", line: 3,
        link: { priorLine: 4, change: "different" },
        lines: ["(x+4)(x-2)=0", "a=2", "a+3=4", "(4)"],
        reason: "④는 정답이지만 필기의 2 + 3은 4가 아니라 5다. 선택지 번호와 식의 값을 구분한다.",
    },
    {
        originalId: "distribution", kind: "reasoning", line: 3, selectedAnswer: 13,
        link: { priorLine: 2, change: "different" },
        lines: ["3(x+3)=30", "3x+9=30", "3x=39", "x=13"],
        reason: "분배한 식은 맞다. 다음 줄에서 양변에서 9를 빼면 3x는 21이어야 한다.",
    },
    {
        originalId: "transfer-choice", kind: "abstain", lines: ["(4)"],
        link: null,
        reason: "선택지 번호만 보여서 두 인수의 값을 계산한 과정을 확인할 수 없다.",
    },
    {
        originalId: "sequence-index", kind: "abstain", lines: ["a₂=4+3=7"],
        link: null,
        reason: "둘째항은 맞다. 여덟째 항까지 공차를 몇 번 더했는지는 보이지 않는다.",
    },
    {
        originalId: "korean-01", kind: "supported", line: 2,
        link: { priorLine: 2, change: "repaired" },
        lines: ["꽃가루 많음", "바람 타고 멀리 이동", "근처 숲 단정 못함", "(4)"],
        reason: "바람에 꽃가루가 멀리 이동한다는 근거로 가까이에 숲이 있었는지 단정하지 않았다.",
    },
    {
        originalId: "korean-04", kind: "supported", line: 1,
        link: { priorLine: 1, change: "repaired" },
        lines: ["다리 → 한산 → 전시장", "다시 방문", "(3)"],
        reason: "다리가 들어선 뒤 포구가 한산해지고 그 뒤 전시장이 생긴 순서를 적었다.",
    },
    {
        originalId: "korean-03", kind: "reasoning", line: 2,
        link: { priorLine: 2, change: "different" },
        lines: ["나 → 누나가 씌움", "가 → 누나가 씀", "(5)"],
        reason: "⑤를 골랐지만 (가)에서 모자를 쓴 사람을 누나라고 적었다. (가)의 주어는 동생이다.",
    },
    {
        originalId: "korean-02", kind: "reasoning", line: 2, selectedAnswer: 5,
        link: { priorLine: 3, change: "different" },
        lines: ["그늘 → 온도 ↓", "길 폭 달라도 같은 간격", "(5)"],
        reason: "그늘의 효과는 맞다. 길의 폭이 달라도 간격을 같게 하자는 메모는 마지막 문장과 어긋난다.",
    },
    {
        originalId: "korean-07", kind: "abstain", lines: ["(4)"],
        link: null,
        reason: "④만 적혀 있다. 물방울의 원인을 어떤 근거로 확인했는지 알 수 없다.",
    },
    {
        originalId: "korean-05", kind: "abstain", lines: ["편지 접음"],
        link: null,
        reason: "관찰한 사건만 적었다. 서술자가 아는 범위를 어떻게 판단했는지 알 수 없다.",
    },
    {
        originalId: "english-01", kind: "supported", line: 2,
        link: { priorLine: 2, change: "repaired" },
        lines: ["did not eliminate", "longest wait ↓", "still waiting", "(3)"],
        reason: "가장 긴 대기가 줄었다는 표시와 대기가 남아 있다는 메모가 지문의 대조를 뒷받침한다.",
    },
    {
        originalId: "english-05", kind: "supported", line: 2,
        link: { priorLine: 2, change: "repaired" },
        lines: ["of prizes", "주어 = list", "단수 → is", "(3)"],
        reason: "주어의 중심어를 list라고 적고 단수 동사 is를 연결했다.",
    },
    {
        originalId: "english-02", kind: "reasoning", line: 1,
        link: { priorLine: 3, change: "different" },
        lines: ["longest → no guide", "(2)"],
        reason: "②를 골랐지만 가장 오래 머문 곳에 안내자가 없었다고 적었다. yet 뒤에는 안내자가 질문했다고 나온다.",
    },
    {
        originalId: "english-04", kind: "reasoning", line: 2, selectedAnswer: 5,
        link: { priorLine: 1, change: "different" },
        lines: ["rain after dry weeks", "relief = expense", "(5)"],
        reason: "가뭄 뒤 비가 왔다는 메모는 맞다. 여기서 relief는 비용이 아니라 안도감이다.",
    },
    {
        originalId: "english-06", kind: "abstain", lines: ["[underline]"],
        link: null,
        reason: "밑줄만 보여서 속도와 정확성을 구별한 과정을 확인할 수 없다.",
    },
    {
        originalId: "english-03", kind: "abstain", lines: ["same laptop"],
        link: null,
        reason: "같은 기기를 쓴 사실만 적었다. 요약 방식과 기억력의 관계를 파악했는지는 드러나지 않는다.",
    },
    // Alternative second sittings. Some repeat a false statement even when
    // the answer changes or the OMR selection happens to be correct.
    {
        id: "erased-correction-repeat", originalId: "erased-correction",
        kind: "reasoning", line: 1, selectedAnswer: 10,
        link: { priorLine: 2, change: "repeated" },
        lines: ["6x=48+12", "6x=60", "x=10"],
        reason: "두 풀이 모두 6x를 구할 때 48에 12를 더했다. 양변에서 12를 빼면 6x는 36이다.",
    },
    {
        id: "power-rule-repeat", originalId: "power-rule",
        kind: "reasoning", line: 1, selectedAnswer: 33,
        link: { priorLine: 3, change: "repeated" },
        lines: ["(2x)'=2x", "f'(x)=3x²+2x", "f'(3)=27+6", "=33"],
        reason: "두 번 모두 2x의 도함수를 2x로 적었다. 일차항의 도함수는 상수 2다.",
    },
    {
        id: "korean-03-repeat", originalId: "korean-03",
        kind: "reasoning", line: 1, selectedAnswer: 3,
        link: { priorLine: 2, change: "repeated" },
        lines: ["나 → 누나가 모자 씀", "가 → 동생이 씀", "(3)"],
        reason: "두 풀이에서 (나)의 모자를 쓴 사람을 누나로 적었다. 누나는 씌워 준 사람이다.",
    },
    {
        id: "korean-04-repeat", originalId: "korean-04",
        kind: "reasoning", line: 2, selectedAnswer: 4,
        link: { priorLine: 1, change: "repeated" },
        lines: ["포구 한산", "전시장 → 다리 건설", "(4)"],
        reason: "고른 번호는 달라졌지만 두 번 모두 전시장이 다리 건설보다 먼저라고 적었다.",
    },
    {
        id: "english-01-repeat", originalId: "english-01",
        kind: "reasoning", line: 2, selectedAnswer: 1,
        link: { priorLine: 2, change: "repeated" },
        lines: ["did not eliminate", "waiting gone", "(1)"],
        reason: "두 풀이 모두 대기가 사라졌다고 해석했다. 지문은 가장 긴 대기 시간이 줄었다고 했다.",
    },
    {
        id: "english-05-repeat", originalId: "english-05",
        kind: "reasoning", line: 1, selectedAnswer: 3,
        link: { priorLine: 2, change: "repeated" },
        lines: ["head = prizes", "복수 → are", "(3)"],
        reason: "제출한 ③은 맞지만 두 풀이 모두 주어의 중심어를 prizes라고 적었다. 중심어는 단수인 list다.",
    },
];

/** @typedef {ReturnType<typeof buildInkFixtures>[number]} Original */
/**
 * Synthetic second sittings, one week later. As in the original fixtures, keep
 * both IDs and all expected fields out of any model request.
 * @returns {Array<Omit<Original, "expected"> & {
 *   originalId: string, subject: "math" | "korean" | "english",
 *   expected: Omit<Original["expected"], "kind"> & {
 *     kind: "supported" | "reasoning" | "abstain",
 *     link: { priorLine: number, change: "repaired" | "repeated" | "different" } | null
 *   }
 * }>}
 */
export function buildPairedFixtures(seed = 741) {
    const originals = new Map([...buildInkFixtures(seed), ...buildLanguageFixtures(seed)].map(item => [item.id, item]));
    return retakes.map(({ originalId, id = originalId + "-retake", kind, line, lines, selectedAnswer, reason, link }) => {
        const original = originals.get(originalId);
        if (!original) throw new Error("Missing original ink fixture " + originalId);
        const { questionNumber, problemText, region, answerType, correctAnswer, subject = "math" } = original;
        const writer = createWriter(id, seed);
        const left = region.x * A4[0], top = region.y * A4[1];
        const math = subject === "math";
        const baseline = top + (math ? 81 : 159) + writer.vary(6);
        const spacing = (math ? 40 : 49) + writer.vary(3);
        const scale = 1 + writer.vary(0.055);
        const lineStrokeNumbers = lines.map((text, index) => {
            const before = writer.paths.length;
            const x = left + (math ? 15 : 35) + (index ? 12 : 0) + writer.vary(6);
            const y = baseline + index * spacing + writer.vary(1.5);
            if (text === "[underline]") {
                writer.stroke([[left + 9, top + 21], [left + 84, top + 19], [left + 158, top + 21]]);
            } else if (math) {
                writer.write(text, x, y, region.width * A4[0] - 46);
            } else {
                writeNote(writer, text, x, y, scale);
            }
            return Array.from({ length: writer.paths.length - before }, (_, j) => before + j + 1);
        });
        const paths = writer.paths.map(raw => {
            const stroke = JSON.parse(raw);
            stroke.completedAt += 7 * 24 * 60 * 60 * 1000;
            return JSON.stringify(stroke);
        });
        return {
            id, originalId, subject, questionNumber, problemText, region, answerType, correctAnswer,
            selectedAnswer: selectedAnswer ?? correctAnswer,
            drawings: { [region.page]: paths },
            expected: {
                kind, line: line ?? null, reason, lines: [...lines],
                link: link && { ...link },
                strokeNumbers: line ? lineStrokeNumbers[line - 1] : [], lineStrokeNumbers,
            },
        };
    });
}
