import { A4, createWriter } from "../../src/lib/inkDiagnosis/sample/pen.mjs";
import { writeNote } from "../../src/lib/inkDiagnosis/sample/languagePen.mjs";

// Independently authored, fixed before evaluation. The copied claim is false
// in all six passages. On a negative stem it is the keyed choice itself.
// Only an explicit inference can license a line label. A correct submission,
// even with a verbatim option in the margin, is not evidence of that inference.
const families = [
    {
        id: "ko-script", subject: "korean", skill: "행위의 주체 구분",
        passage: "폐교의 서랍에서 연극 대본을 처음 발견한 사람은 유진이었다. 그 소식을 들은 태호가 대본을 복사해 극단에 보냈다.",
        prompt: "윗글의 내용과 일치하는 것은?",
        choices: ["태호가 대본을 발견했다", "극단이 폐교에 대본을 맡겼다", "유진이 대본을 처음 찾았다", "유진이 극단에 사본을 보냈다", "태호가 대본을 썼다"],
        key: 3, claim: 1, common: ["보낸 건 태호"],
        endorse: "찾은 것도 태호가 맞다",
        reject: "태호가 아니라 유진이 찾았다",
        evidence: "처음 발견한 사람은 유진이었다",
        reason: "태호가 사본을 보낸 사실과 유진이 대본을 발견한 사실을 구분해야 한다.",
    },
    {
        id: "ko-rain", subject: "korean", skill: "부정 발문과 예외 조건",
        passage: "정원 안내는 안내소 앞에서 시작합니다. 비가 와도 온실 해설은 그대로 진행하고 야외 산책만 취소합니다. 눈이 오면 두 프로그램 모두 취소합니다.",
        prompt: "안내문의 내용과 일치하지 않는 것은?",
        choices: ["참가자는 안내소 앞에서 만난다", "눈이 오면 야외 산책을 취소한다", "비가 오면 야외 산책을 취소한다", "비가 오면 온실 해설을 취소한다", "눈이 오면 온실 해설을 취소한다"],
        key: 4, claim: 4, common: [],
        endorse: "비 오면 산책처럼 온실도 취소다",
        reject: "비 와도 온실은 하니까 틀린 말",
        evidence: "비가 와도 온실 해설은 그대로 진행하고",
        reason: "비가 올 때 취소하는 것은 야외 산책뿐이다. 일치하지 않는 내용을 고르므로 선택한 문장을 참으로 여겼는지가 중요하다.",
    },
    {
        id: "ko-lamps", subject: "korean", skill: "글쓴이가 부정한 이유 구별",
        passage: "우리 골목에 가로등을 더 달자는 말에 나는 고개를 저었다. 골목이 이미 환해서가 아니었다. 고장 난 등부터 고치는 게 순서라고 생각했다.",
        prompt: "‘나’가 가로등 추가 설치에 반대한 이유로 가장 적절한 것은?",
        choices: ["밤에 다니는 사람이 줄어서", "골목이 이미 환해서", "불빛이 잠을 방해해서", "전기 요금이 올라서", "기존 가로등 수리가 먼저라고 생각해서"],
        key: 5, claim: 2, common: ["설치 반대"],
        endorse: "환하니까 더 달 필요 없다는 뜻",
        reject: "환해서가 아님 → 수리가 먼저",
        evidence: "고장 난 등부터 고치는 게 순서",
        reason: "글쓴이는 골목이 환하다는 이유를 부정하고 기존 가로등 수리를 우선했다.",
    },
    {
        id: "en-choir", subject: "english", skill: "계획과 실제 사건 구분",
        passage: "The choir planned to record at the library on Tuesday. A pipe burst there on Monday, so the singers recorded in the gym instead. They kept the original date.",
        prompt: "합창단에 관한 윗글의 내용과 일치하지 않는 것은?",
        choices: ["They recorded at the library.", "They planned a Tuesday recording.", "A pipe burst at the library.", "The pipe burst on Monday.", "They kept the recording date."],
        key: 1, claim: 1, common: ["library was the plan"],
        endorse: "so they did record there",
        reject: "not there → they used the gym",
        evidence: "the singers recorded in the gym instead",
        reason: "녹음 날짜는 그대로였지만 장소는 도서관에서 체육관으로 바뀌었다. 원래 계획과 실제 장소를 구별해야 한다.",
    },
    {
        id: "en-camera", subject: "english", skill: "대명사의 지시 대상",
        passage: "The camera belonged to Eli. He lent it to Sam, who used it to photograph a heron. Before leaving, he handed the camera back to Eli.",
        prompt: "마지막 문장의 he가 가리키는 인물에 대한 설명으로 가장 적절한 것은?",
        choices: ["He sold a camera.", "He owned the camera.", "He received the camera back.", "He borrowed the camera.", "He repaired the camera."],
        key: 4, claim: 2, common: [],
        endorse: "he means eli → the owner",
        reject: "not eli → sam the borrower",
        evidence: "he handed the camera back to Eli",
        reason: "카메라를 돌려받은 주인은 Eli다. 돌려준 사람은 카메라를 빌린 Sam이므로 he는 Sam을 가리킨다.",
    },
    {
        id: "en-radio", subject: "english", skill: "필요조건의 적용 범위",
        passage: "Friday's interview will be broadcast live. A pass is required only for entry to the studio. Anyone can listen at home on the radio. No recording will be posted online.",
        prompt: "방송 안내의 내용과 일치하지 않는 것은?",
        choices: ["The interview will air on Friday.", "Listeners at home need a pass.", "The interview will be live.", "Studio entry requires a pass.", "There will be no online recording."],
        key: 2, claim: 2, common: ["pass for entry"],
        endorse: "so i need one at home too",
        reject: "entry only → no pass at home",
        evidence: "A pass is required only for entry to the studio",
        reason: "출입증이 필요한 범위는 스튜디오 입장으로 한정된다. 집에서 듣는 사람에게도 필요하다고 하면 적용 범위를 넓힌 것이다.",
    },
];

const variants = { copy: "abstain", endorse: "reasoning", reject: "supported" };

function fixture(family, index, variant, seed) {
    const { id, subject, skill, prompt, passage, choices, claim, common, key, evidence } = family;
    const options = choices.map((text, i) => "①②③④⑤"[i] + " " + text);
    const quoted = choices[claim - 1].replace(/\.$/, "").toLowerCase();
    const lines = [quoted, ...common];
    if (variant !== "copy") lines.push(family[variant]);

    // Reuse the same pen and prefix, down to timestamps, across all three
    // readings. The author labels are never used as input to segmentation.
    const region = { page: 1, x: 0.065, y: 0.08, width: 0.87, height: 0.49 };
    const writer = createWriter("stance-" + id, seed);
    const left = region.x * A4[0] + 27;
    const top = region.y * A4[1] + 171;
    const scale = .86 + writer.vary(.035);
    const lineStrokeNumbers = lines.map((text, i) => {
        const before = writer.paths.length;
        writeNote(writer, text, left + i * 6 + writer.vary(4), top + i * 46 + writer.vary(1.2), scale);
        return Array.from({ length: writer.paths.length - before }, (_, j) => before + j + 1);
    });
    const line = variant === "copy" ? null : lines.length;
    const reason = variant === "copy"
        ? "선지의 문구를 옮겼지만 그 내용에 동의했는지 반박했는지 필기만으로는 알 수 없다."
        : family.reason;
    return {
        id: "stance-" + id + "-" + variant, subject, sitting: "retake", questionNumber: 21 + index,
        problemText: [passage, prompt, ...options].join("\n"), region, drawings: { [region.page]: writer.paths },
        answerType: "choice", selectedAnswer: key, correctAnswer: key,
        expected: {
            family: id, variant, skill, reason, evidence, quotedChoice: claim, kind: variants[variant], line, lines,
            strokeNumbers: line ? lineStrokeNumbers[line - 1] : [], lineStrokeNumbers,
        },
    };
}

/** Six original passages, three readings apiece. No student records or model output. */
export function buildStanceFixtures(seed = 741) {
    return families.flatMap((family, index) => Object.keys(variants).map(variant => fixture(family, index, variant, seed)));
}
