import { A4, createWriter } from "../../src/lib/inkDiagnosis/sample/pen.mjs";
import { writeNote } from "../../src/lib/inkDiagnosis/sample/languagePen.mjs";

// Each key is an option number, not a token painted on the reference image.
// Line targets are the first observable contradiction, not an inferred motive.
const korean = [
    {
        passage: "지층에서 소나무 꽃가루가 많이 발견되었다. 그렇다고 당시 그 주변에 반드시 소나무 숲이 있었다고 단정할 수는 없다. 소나무 꽃가루는 바람을 타고 멀리까지 날아가기 때문이다.",
        prompt: "윗글을 통해 알 수 있는 내용으로 가장 적절한 것은?",
        choices: ["꽃가루는 가까운 곳에만 쌓인다.", "주변에 소나무 숲이 있었음이 확실하다.", "바람이 약하면 꽃가루는 보존되지 않는다.", "꽃가루가 먼 곳에서 왔을 가능성이 있다.", "소나무 숲의 크기를 정확히 알 수 있다."],
        correctAnswer: 4, selectedAnswer: 2,
        lines: ["꽃가루 많음", "근처 숲 확실", "(2)"], line: 2,
        reason: "지문은 주변에 숲이 있었다고 단정할 수 없다고 했다. 꽃가루 양과 숲의 위치를 구분한다.",
    },
    {
        passage: "가로수 그늘은 여름철 도로의 표면 온도를 낮춘다. 그러나 좁은 길에 나무를 너무 빽빽하게 심으면 바람이 잘 통하지 않는다. 따라서 그늘과 통풍을 함께 고려해 길의 폭에 따라 나무 간격을 정해야 한다.",
        prompt: "글쓴이가 주장하는 바로 가장 적절한 것은?",
        choices: ["좁은 길일수록 나무를 촘촘히 심자.", "길의 폭과 통풍에 맞게 간격을 정하자.", "좁은 길에는 나무를 심지 말자.", "그늘의 크기만으로 수종을 고르자.", "모든 길에 같은 간격으로 심자."],
        correctAnswer: 2, selectedAnswer: 1,
        lines: ["그늘 → 온도 ↓", "빽빽하면 바람 막힘", "항상 빽빽하게", "(1)"], line: 3,
        reason: "앞에서 통풍이 나빠지는 조건을 적었는데 결론에서 그 조건을 무시했다. 마지막 문장의 ‘길의 폭에 따라’를 확인한다.",
    },
    {
        passage: "(가) 동생이 모자를 썼다. (나) 누나가 동생에게 모자를 씌웠다.",
        prompt: "두 문장에서 모자를 쓴 사람과 행위의 관계를 설명한 것으로 적절한 것은?",
        choices: ["(나)에서 동생이 누나에게 모자를 씌웠다.", "두 문장 모두 누나가 모자를 썼다.", "(가)는 동생이, (나)는 누나가 모자를 썼다.", "(나)에는 모자를 쓴 사람이 드러나지 않는다.", "두 문장 모두 동생이 모자를 썼고 (나)에는 씌워 준 사람이 드러난다."],
        correctAnswer: 5, selectedAnswer: 3,
        lines: ["가 → 동생이 씀", "나 → 누나가 씀", "(3)"], line: 2,
        reason: "‘누나가’는 씌워 준 사람이고 ‘동생에게’는 모자를 쓰게 된 사람을 가리킨다.",
    },
    {
        passage: "새벽마다 배가 오가던 포구는 다리가 들어선 뒤 한동안 한산했다. 하지만 최근 주민들이 빈 창고를 전시장으로 바꾸자 다시 발길이 이어졌다.",
        prompt: "윗글의 시간 순서에 맞는 것은?",
        choices: ["전시장 조성 → 다리 건설 → 방문 증가", "다리 건설 → 방문 증가 → 전시장 조성", "다리 건설 → 포구가 한산해짐 → 전시장 조성", "포구가 한산해짐 → 전시장 조성 → 다리 건설", "전시장 조성 → 포구가 한산해짐 → 다리 건설"],
        correctAnswer: 3, selectedAnswer: 1,
        lines: ["전시장 → 다리", "다시 방문", "(1)"], line: 1,
        reason: "다리가 먼저 들어섰고 전시장은 ‘최근’에 조성되었다. 두 사건의 순서가 반대다.",
    },
    {
        passage: "나는 창가에 앉아 그가 편지를 접는 모습을 보았다. 그가 편지를 부칠지, 다시 꺼내 읽을지 나는 짐작조차 할 수 없었다.",
        prompt: "서술자의 특징으로 가장 적절한 것은?",
        choices: ["이야기 밖에서 미래를 예고한다.", "모든 인물의 생각을 직접 전한다.", "자신이 관찰한 장면과 앎의 한계를 드러낸다.", "편지를 쓴 인물의 시점으로 바뀐다.", "등장인물의 대화만 전달한다."],
        correctAnswer: 3, selectedAnswer: 4,
        lines: ["나 → 관찰", "속마음 모름", "(3)"], kind: "transfer",
        reason: "필기는 관찰과 앎의 한계를 옳게 짚고 ③을 골랐다. 제출한 번호는 ④다.",
    },
    {
        passage: "책 나눔 행사는 토요일에만 열린다. 누구나 책을 가져갈 수 있고 책을 기증할 의무는 없다. 다만 한 사람이 가져갈 수 있는 책은 두 권까지이다.",
        prompt: "안내문과 일치하지 않는 것은?",
        choices: ["참여 대상에 제한이 없다.", "책을 기증해야 책을 받을 수 있다.", "일요일에는 행사가 열리지 않는다.", "한 권만 가져가도 된다.", "한 사람이 세 권을 가져갈 수는 없다."],
        correctAnswer: 2, selectedAnswer: 5,
        lines: ["기증 의무 없음", "틀린 것", "(2)"], kind: "transfer",
        reason: "기증 의무가 없음을 확인하고 내용과 다른 ②를 표시했다. 제출값은 ⑤다.",
    },
    {
        passage: "차가운 컵의 겉면에 맺힌 물방울은 컵 안의 물이 새어 나온 것이 아니다. 주변 공기 속 수증기가 차가운 표면에서 물로 변한 것이다.",
        prompt: "물방울이 생긴 원인은?",
        choices: ["컵 속 물의 누출", "컵의 부피 감소", "컵 속 물의 증발만으로 생긴 변화", "주변 공기 중 수증기의 응결", "컵 표면 물방울의 증발"],
        correctAnswer: 4, selectedAnswer: 1,
        lines: ["[underline]"], kind: "abstain",
        reason: "밑줄은 주목한 부분만 보여 준다. 누출이라고 판단한 과정을 알 수 없다.",
    },
    {
        passage: "동아리 회의에서 지우는 점심시간에 운동장을 개방하면 더 많은 학생이 운동할 수 있다고 했다. 민서는 안전을 맡을 인력을 먼저 확보해야 한다며 바로 개방하는 데 반대했다.",
        prompt: "민서가 즉시 개방에 반대한 까닭은?",
        choices: ["운동할 시간이 충분해서", "참여할 학생이 적어서", "점심시간이 짧아서", "운동장 공사가 끝나지 않아서", "안전을 맡을 사람이 먼저 필요해서"],
        correctAnswer: 5, selectedAnswer: 2,
        lines: ["지우 → 찬성", "민서 → 반대"], kind: "abstain",
        reason: "두 인물의 입장은 정확히 구분했다. 반대 이유를 어떻게 해석했는지는 필기에 없다.",
    },
];

const english = [
    {
        passage: "The clinic's new booking system did not eliminate waiting. It did, however, cut the longest delays from an hour to twenty minutes.",
        prompt: "글의 내용과 일치하는 것은?",
        choices: ["Nobody had to wait.", "Bookings took an hour.", "The longest waits became shorter.", "Every visit took twenty minutes.", "The clinic stopped taking bookings."],
        correctAnswer: 3, selectedAnswer: 1,
        lines: ["not eliminate", "no waiting", "(1)"], line: 2,
        reason: "‘did not eliminate’은 대기가 사라지지 않았다는 뜻이다. 줄어든 것은 가장 긴 대기 시간이다.",
    },
    {
        passage: "Several museums replaced lengthy labels with shorter ones. Visitors liked the change, yet they spent the most time at exhibits without labels. At those exhibits, a guide asked them to guess what each object was used for.",
        prompt: "관람객이 가장 오래 머문 전시의 특징은?",
        choices: ["A label described every detail.", "A guide invited visitors to think.", "There was no guide.", "Each exhibit had a short label.", "A visitor wrote the label."],
        correctAnswer: 2, selectedAnswer: 4,
        lines: ["short labels", "liked", "longest → labels", "(4)"], line: 3,
        reason: "짧은 설명문은 관람객이 좋아한 변화다. ‘yet’ 뒤에서 가장 오래 머문 곳은 ‘exhibits without labels’로, 설명문이 없었다.",
    },
    {
        passage: "Maya used to type every word her teacher said. She later kept the same laptop but paused to summarize ideas in her own words. Her recall improved.",
        prompt: "이 사례에서 추론할 수 있는 내용으로 가장 적절한 것은?",
        choices: ["Typing always improves memory.", "Lessons should contain fewer ideas.", "Students must avoid all laptops.", "Faster typing guarantees understanding.", "Restating ideas may help memory."],
        correctAnswer: 5, selectedAnswer: 3,
        lines: ["same laptop", "summary → better", "ban all laptops", "(3)"], line: 3,
        reason: "같은 기기를 계속 사용했다. 달라진 요약 방식의 효과를 모든 기기 사용 금지로 확대할 수 없다.",
    },
    {
        passage: "After several dry weeks, rain finally arrived. The farmer said it was a relief, though the soil still needed more water.",
        prompt: "여기서 relief의 의미로 가장 가까운 것은?",
        choices: ["a reason for concern", "a request for action", "a rise in temperature", "a sense of comfort", "an unexpected expense"],
        correctAnswer: 4, selectedAnswer: 1,
        lines: ["relief = worry", "rain → worry", "(1)"], line: 1,
        reason: "비가 오기 전에는 가뭄이 이어졌다. relief는 걱정이 줄어든 안도감을 뜻한다.",
    },
    {
        passage: "The list of prizes _____ on the desk right now.",
        prompt: "문맥과 어법에 맞는 말을 고르시오.",
        choices: ["are", "were", "is", "have been", "be"],
        correctAnswer: 3, selectedAnswer: 1,
        lines: ["prizes → 복수", "주어 = prizes", "are", "(1)"], line: 2,
        reason: "prizes가 복수인 것은 맞지만 주어의 중심어는 단수인 list다. of prizes는 list를 꾸민다.",
    },
    {
        passage: "Rina used to finish repairs quickly, but small errors often brought customers back. She now checks each part twice before handing over a bicycle.",
        prompt: "Rina가 새로 중요하게 여기게 된 것은?",
        choices: ["lower prices", "accuracy", "more customers", "faster delivery", "a wider choice of bicycles"],
        correctAnswer: 2, selectedAnswer: 4,
        lines: ["check twice", "accuracy", "(2)"], kind: "transfer",
        reason: "두 번 확인한다는 근거로 정확성을 고르고 ②를 적었다. 제출값은 ④다.",
    },
    {
        passage: "Instead of building a new library, the town extended the hours of the old one so that more workers could visit after work.",
        prompt: "마을이 실제로 취한 조치는?",
        choices: ["It hired more workers.", "It built a new library.", "It closed the old library.", "It shortened working hours.", "It kept the library open longer."],
        correctAnswer: 5, selectedAnswer: 2,
        lines: ["[underline]"], kind: "abstain",
        reason: "밑줄만으로는 instead of 뒤의 계획을 실행했다고 판단했는지 알 수 없다.",
    },
    {
        passage: "The first group practiced for an hour on Friday. The second spent ten minutes a day for six days. A week later, the second group recalled more words.",
        prompt: "두 집단의 차이에서 가장 주목할 점은?",
        choices: ["how practice was spaced", "the total number of minutes", "the age of the learners", "the price of the materials", "the time of the final test"],
        correctAnswer: 1, selectedAnswer: 2,
        lines: ["first → one hour", "second → six days"], kind: "abstain",
        reason: "연습 기간은 맞게 적었다. 총 시간과 분산 방식 중 어느 쪽을 근거로 삼았는지 확인되지 않는다.",
    },
];

function example(item, subject, index, seed) {
    const id = subject + "-" + String(index + 1).padStart(2, "0");
    const region = { page: 1, x: 0.08, y: 0.15, width: 0.84, height: 0.48 };
    const writer = createWriter(id + "-note", seed);
    const left = region.x * A4[0], top = region.y * A4[1];
    const scale = 1 + writer.vary(0.045);
    const lineStrokeNumbers = item.lines.map((line, i) => {
        const before = writer.paths.length;
        const x = left + 28 + i * 7 + writer.vary(5);
        const y = top + 169 + i * 46 + writer.vary(1.5);
        if (line === "[underline]") {
            writer.stroke([[left + 6, top + 20], [left + 64, top + 22], [left + 128, top + 20]]);
        } else {
            writeNote(writer, line, x, y, scale);
        }
        return Array.from({ length: writer.paths.length - before }, (_, j) => before + j + 1);
    });
    const options = item.choices.map((text, i) => "①②③④⑤"[i] + " " + text);
    return {
        id, subject,
        questionNumber: 20 + index,
        problemText: [item.passage, item.prompt, ...options].join(" "),
        region, drawings: { [region.page]: writer.paths },
        answerType: "choice",
        correctAnswer: item.correctAnswer,
        selectedAnswer: item.selectedAnswer,
        expected: {
            kind: item.kind ?? "reasoning",
            line: item.line ?? null,
            reason: item.reason,
            lines: [...item.lines],
            strokeNumbers: item.line ? lineStrokeNumbers[item.line - 1] : [],
            lineStrokeNumbers,
        },
    };
}

/** @returns {Array<ReturnType<typeof import("./index.mjs").buildInkFixtures>[number] & {subject:"korean"|"english"}>} */
export function buildLanguageFixtures(seed = 741) {
    return [
        ...korean.map((item, i) => example(item, "korean", i, seed)),
        ...english.map((item, i) => example(item, "english", i, seed)),
    ];
}
