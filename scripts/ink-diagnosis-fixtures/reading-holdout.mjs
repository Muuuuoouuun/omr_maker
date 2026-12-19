import { A4, createWriter } from "../../src/lib/inkDiagnosis/sample/pen.mjs";
import { writeNote } from "../../src/lib/inkDiagnosis/sample/languagePen.mjs";

// Independent passages. Positions are offsets in page points, in pen order.
// The short, unevenly spaced notes include incomplete and crossed-out work.
const korean = [
    {
        passage: "낡은 보를 철거한 뒤 이 하천을 찾는 물새가 늘었다. 같은 시기에 상류 농가의 농약 사용도 줄었다. 조사단은 두 변화가 각각 물새 수에 얼마나 영향을 주었는지 아직 가려내지 못했다.",
        prompt: "윗글에 근거해 내릴 수 있는 판단은?",
        choices: ["보 철거만이 물새 증가의 원인이다.", "물새가 늘자 농가가 농약을 줄였다.", "두 변화의 영향을 따로 판단하기는 아직 어렵다.", "물새가 늘기 전에 농약 사용이 중단됐다.", "물새의 수는 보 철거와 관련이 없다."],
        marks: [["보 철거 후", 56, 148], ["새 증가", 63, 180], ["원인 오직 보", 40, 216], ["(1)", 261, 216]],
        selectedAnswer: 1, correctAnswer: 3, line: 3,
        reason: "철거 뒤에 물새가 늘었다는 사실만으로 철거가 유일한 원인이라고 할 수 없다. 농약 사용량도 바뀌었다.",
    },
    {
        passage: "조사팀은 옛 지도만으로는 지하 수로의 위치를 알 수 없었다. 그러던 중 한 주민이 건넨 오래된 사진 한 장이 수로를 찾아내는 길을 열었다.",
        prompt: "‘길을 열었다’의 문맥상 의미로 가장 가까운 것은?",
        choices: ["교통을 원활하게 했다.", "통행로를 새로 냈다.", "사진을 공개하도록 했다.", "해결의 실마리를 마련했다.", "공사 날짜를 앞당겼다."],
        marks: [["길 = 도로", 120, 172], ["새 길", 102, 203], ["(2)", 83, 238]],
        selectedAnswer: 2, correctAnswer: 4, line: 1,
        reason: "사진이 조사에 단서를 주었다. ‘길’을 실제로 지나다니는 도로로 해석하면 사진의 역할과 어긋난다.",
    },
    {
        passage: "“지금 심으면 올해 꽃을 보겠지.” 내가 묘목에 물을 주자 할아버지는 웃으셨다. “꽃은 네가 초등학교를 졸업할 때쯤 피겠구나. 이제 막 입학했으니 한참 기다려야겠지?”",
        prompt: "인물의 생각을 적절하게 이해한 것은?",
        choices: ["두 사람은 모두 올해 꽃이 필 것으로 본다.", "나는 할아버지보다 일찍 꽃이 필 것으로 본다.", "할아버지는 올해 내가 졸업한다고 생각한다.", "나는 묘목이 자라지 못할까 걱정한다.", "할아버지는 나보다 일찍 꽃을 보리라 기대한다."],
        marks: [["나 → 올해 꽃", 139, 151], ["둘 다 올해", 98, 188], ["(1)", 243, 228]],
        selectedAnswer: 1, correctAnswer: 2, line: 2,
        reason: "입학과 졸업 사이에 시간이 필요하다. 할아버지는 내가 올해 본다고 기대한 꽃을 몇 해 뒤에나 본다고 예상했다.",
    },
    {
        passage: "식구들은 새 액자가 화사하다며 웃었다. 나는 그 옆의 작은 못 자국만 오래 바라보았다. 어제까지 거기 걸려 있던 어머니의 사진이 눈앞에 어른거렸다.",
        prompt: "‘못 자국’이 하는 역할로 가장 적절한 것은?",
        choices: ["식구들의 갈등을 해결한다.", "새 액자의 색을 강조한다.", "사건의 결말을 예고한다.", "화자가 집을 떠난 이유를 드러낸다.", "화자가 어머니의 사진을 떠올리게 한다."],
        marks: [["못 자국", 24, 147], ["어머니 사진", 65, 185], ["(5)", 348, 155]],
        selectedAnswer: 2, correctAnswer: 5, kind: "transfer", circle: 3,
        reason: "필기에는 못 자국과 어머니의 사진이 연결되고 ⑤가 표시되었다. 제출한 번호 ②와 다르다.",
    },
    {
        passage: "처음에는 주민들끼리 공구를 빌려 쓰자는 뜻에서 시작한 모임이었다. 이제는 이웃에게 수리 방법까지 알려 주는 자리가 되었다.",
        prompt: "모임에 새롭게 생긴 활동은?",
        choices: ["주민에게 공구를 빌려주는 일", "고장 난 물건을 사들이는 일", "공구를 수입하는 일", "고치는 법을 가르치는 일", "주민 회비를 걷는 일"],
        marks: [["[underline]", 8, 21]],
        selectedAnswer: 1, correctAnswer: 4, kind: "abstain",
        reason: "첫 문장의 밑줄만으로는 과거 활동과 새 활동을 어떻게 구분했는지 확인되지 않는다.",
    },
    {
        passage: "올해 장학금을 받는 학생은 지난해보다 늘었다. 장학금 총액은 그대로이며, 매년 그해의 총액을 그해 선발된 학생 모두에게 똑같이 나누어 준다.",
        prompt: "올해 한 사람당 받는 금액은 지난해와 비교해 어떻게 되는가?",
        choices: ["줄어든다.", "같다.", "늘어난다.", "학생마다 다르다.", "총액을 몰라 비교할 수 없다."],
        marks: [["총액 증가", 69, 138], ["총액 그대로", 47, 176], ["학생 증가", 64, 208]],
        selectedAnswer: 2, correctAnswer: 1, kind: "abstain", strike: 1,
        reason: "총액이 증가한다는 메모를 취소하고 두 조건을 맞게 고쳤다. 1인당 금액을 계산한 과정은 보이지 않는다.",
    },
];

const english = [
    {
        passage: "Passengers may take bicycles into the seating area unless they travel at rush hour. At those times, bicycles must be placed in a separate luggage car.",
        prompt: "안내문에서 자전거를 객실로 반입할 수 있는 조건은?",
        choices: ["during rush hour only", "outside rush hour", "with a separate train ticket", "when the luggage car is full", "on weekends only"],
        marks: [["unless = if", 32, 168], ["rush → ok", 70, 203], ["(1)", 272, 169]],
        selectedAnswer: 1, correctAnswer: 2, line: 1,
        reason: "unless는 예외 조건을 이끈다. 혼잡한 시간에는 자전거를 별도 차량에 두어야 한다.",
    },
    {
        passage: "Most seeds landed on bare rock. A few fell into cracks containing damp soil. Only these began to grow, even though all the seeds received sunlight.",
        prompt: "these가 가리키는 것은?",
        choices: ["all the seeds in the sunlight", "cracks in the ground", "plants that grew on bare rock", "seeds that landed on bare rock", "seeds that fell into damp soil"],
        marks: [["most → rock", 32, 142], ["these = most", 46, 177], ["(4)", 84, 218]],
        selectedAnswer: 4, correctAnswer: 5, line: 2,
        reason: "대부분이 바위에 떨어진 것은 맞다. these는 직전 문장의 흙이 있는 틈에 떨어진 소수의 씨앗을 가리킨다.",
    },
    {
        passage: "A new supplier offered Lena lower prices. The offer was tempting, but every delivery would occupy three times the space in her store. In the end, Lena renewed her old contract.",
        prompt: "Lena가 최종적으로 내린 결정은?",
        choices: ["She chose the cheaper supplier.", "She rented a larger store.", "She kept her previous supplier.", "She canceled all deliveries.", "She tripled her order."],
        marks: [["lower price", 103, 136], ["space 부족", 94, 168], ["new deal ok", 126, 208], ["(1)", 293, 252]],
        selectedAnswer: 1, correctAnswer: 3, line: 3,
        reason: "저렴한 조건과 공간 부족까지는 맞다. 마지막 문장에 기존 계약을 갱신했다고 명시되어 있다.",
    },
    {
        passage: "Before entering the laboratory, please switch off your phone and leave it in your locker. Collect it only after leaving the laboratory.",
        prompt: "실험실에 들어가기 전 휴대 전화를 어떻게 해야 하는가?",
        choices: ["Keep it in a pocket.", "Turn off the sound only.", "Give it to a teacher.", "Turn it off and put it in a locker.", "Leave it on a laboratory table."],
        marks: [["off", 24, 174], ["locker", 144, 170], ["(4)", 321, 155]],
        selectedAnswer: 5, correctAnswer: 4, kind: "transfer",
        reason: "전원을 끄고 보관함에 둔다는 메모와 표시한 ④가 일치한다. 제출값은 ⑤이다.",
    },
    {
        passage: "Our weekend pottery class has moved from the library to the school hall. Please bring an apron, but leave your clay at home. We provide all the clay you need.",
        prompt: "공지에 따르면 수강생이 직접 준비할 물건은?",
        choices: ["an apron", "clay", "a library card", "a stool", "a pottery wheel"],
        marks: [["[underline]", 88, 20]],
        selectedAnswer: 2, correctAnswer: 1, kind: "abstain",
        reason: "밑줄은 수업 장소와 관련된 첫 문장에만 있다. 준비물에 대한 해석의 근거는 보이지 않는다.",
    },
    {
        passage: "The cafe lent customers reusable cups for a small deposit. Customers who brought a cup back within a week got the entire deposit back. The fee was meant to encourage returns.",
        prompt: "보증금을 받는 주된 목적은?",
        choices: ["to pay for more staff", "to encourage cup returns", "to limit each drink to one week", "to sell cups at a profit", "to reduce the price of drinks"],
        marks: [["deposit", 68, 151], ["one week", 86, 187]],
        selectedAnswer: 4, correctAnswer: 2, kind: "abstain",
        reason: "핵심 단어와 기간만 적혀 있다. 반환과 이익 중 어느 쪽을 목적으로 해석했는지 필기만으로 판단할 수 없다.",
    },
];

function build(item, subject, index, seed) {
    const id = (subject === "korean" ? "read-ko-" : "read-en-") + String(index + 1);
    const region = { page: 1, x: 0.065, y: 0.08, width: 0.87, height: 0.49 };
    const writer = createWriter(id + "-page", seed);
    const size = 0.82 + writer.vary(0.06);
    const lineStrokeNumbers = item.marks.map(([text, left, top], i) => {
        const x = region.x * A4[0] + left + writer.vary(1.4);
        const y = region.y * A4[1] + top + writer.vary(1.2);
        const before = writer.paths.length;
        if (text === "[underline]") {
            writer.stroke([[x, y], [x + 28, y - 1], [x + 61, y + 1], [x + 109, y]]);
        } else writeNote(writer, text, x, y, size + writer.vary(0.03));
        if (item.strike === i + 1) {
            writer.stroke([[x - 7, y + 14], [x + 92, y + 3], [x - 3, y + 5], [x + 91, y + 14]]);
        }
        if (item.circle === i + 1) {
            writer.stroke(Array.from({ length: 41 }, (_, n) => [
                x + 15 + 24 * Math.cos(n * .16), y + 10 + 17 * Math.sin(n * .16),
            ]));
        }
        const tilt = writer.vary(0.09);
        const shear = writer.vary(0.12);
        for (let n = before; n < writer.paths.length; n++) {
            const stroke = JSON.parse(writer.paths[n]);
            for (const p of stroke.points) {
                const dx = p.x * A4[0] - x;
                const dy = p.y * A4[1] - y;
                p.x = Number((p.x + dy * shear / A4[0]).toFixed(5));
                p.y = Number((p.y + (dx * tilt + Math.sin(dx / 33) * 1.1) / A4[1]).toFixed(5));
            }
            writer.paths[n] = JSON.stringify(stroke);
        }
        return Array.from({ length: writer.paths.length - before }, (_, j) => before + 1 + j);
    });
    return {
        subject, id, region, questionNumber: 31 + index, drawings: { [region.page]: writer.paths },
        answerType: "choice",
        problemText: [item.passage, item.prompt, ...item.choices.map((text, i) => "①②③④⑤"[i] + " " + text)].join(" "),
        correctAnswer: item.correctAnswer,
        selectedAnswer: item.selectedAnswer,
        expected: {
            kind: item.kind ?? "reasoning",
            line: item.line ?? null,
            reason: item.reason,
            lines: item.marks.map(([text]) => text),
            strokeNumbers: item.line ? lineStrokeNumbers[item.line - 1] : [],
            lineStrokeNumbers,
        },
    };
}

/** @returns {ReturnType<typeof import("./languages.mjs").buildLanguageFixtures>} */
export function buildReadingHoldoutFixtures(seed = 741) {
    return [
        ...korean.map((item, i) => build(item, "korean", i, seed)),
        ...english.map((item, i) => build(item, "english", i, seed)),
    ];
}
