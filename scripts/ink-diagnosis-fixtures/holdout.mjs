import { A4, createWriter } from "../../src/lib/inkDiagnosis/sample/pen.mjs";

// Separate problems and pen layouts. Tuples contain visible writing and
// its (x, y) offset in A4 points. Writing order can differ from spatial order.
const problems = [
    {
        problemText: "길이가 12.6 m인 끈을 0.03 m씩 나누어 자른다. 나머지 없이 얻는 끈의 개수를 구하시오.",
        rows: [["12.6÷0.03", 30, 95], ["=126÷3", 80, 133], ["=42", 160, 170]],
        tilt: -0.086, correctAnswer: 420, selectedAnswer: 42, line: 2,
        reason: "나누는 수에 100을 곱했다면 나누어지는 수도 1260으로 고쳐야 한다.",
    },
    {
        problemText: "좌표평면 위의 두 점 A(−2, 5), B(4, −3) 사이의 거리를 d라 할 때 d²의 값을 구하시오.",
        rows: [["-3-5=-8", 260, 100], ["4-(-2)=6", 24, 98], ["d²=(-8)²-6²", 53, 155],
            ["=64-36", 83, 197], ["=28", 105, 241]],
        tilt: 0.059, correctAnswer: 100, selectedAnswer: 28, line: 3,
        reason: "두 좌표 차의 제곱을 빼지 않고 더한다. 64 + 36이다.",
    },
    {
        problemText: "2² × 2³의 값을 구하시오.",
        rows: [["2²×2³=2⁶", 59, 101], ["=8×8", 198, 155], ["=64", 241, 203]],
        tilt: 0.072, correctAnswer: 32, selectedAnswer: 64, line: 1,
        reason: "같은 밑끼리 곱할 때 지수는 2 + 3 = 5가 된다.",
    },
    {
        problemText: "f(x) = x² + 3x일 때, x가 2에서 5까지 증가하는 동안 함수 f(x)의 평균변화율을 구하시오.",
        rows: [["f(5)=25+15", 14, 92], ["=40", 58, 131], ["f(2)=4+6=10", 226, 96],
            ["40-10=30", 20, 184], ["30/5=6", 135, 223]],
        tilt: -0.041, correctAnswer: 10, selectedAnswer: 6, line: 5,
        reason: "함숫값의 변화량 30까지는 맞다. x의 변화량인 5 − 2로 나누어야 한다.",
    },
    {
        problemText: "부등식 |2x − 1| ≤ 5를 만족하는 정수 x의 개수는? ① 3  ② 4  ③ 5  ④ 6  ⑤ 7",
        rows: [["-5<2x-1<5", 173, 92], ["-4<2x<6", 155, 132], ["-2<x<3", 102, 174],
            ["-1,0,1,2", 60, 211], ["(2)", 274, 210]],
        tilt: 0.077, answerType: "choice", correctAnswer: 4, selectedAnswer: 2, line: 1,
        reason: "첫 식의 양 끝에 등호를 포함해야 한다. −2와 3도 세면 정수는 6개이다.",
    },
    {
        problemText: "자연수 320의 15%에 해당하는 수를 구하시오.",
        rows: [["320×(15/100)", 18, 91], ["=32×1.5", 50, 135], ["=48", 87, 172], ["48", 328, 115]],
        box: 4, tilt: -0.065, correctAnswer: 48, selectedAnswer: 15, kind: "transfer",
        reason: "계산과 따로 표시한 값이 모두 48이다. 제출값 15와 다르다.",
    },
    {
        problemText: "이차방정식 x² − 4x − 5 = 0의 두 실근을 a, b라 할 때 |a − b|의 값을 구하시오.",
        rows: [["x²-4x-5=0", 20, 87], ["(x+5)(x-1)=0", 26, 126], ["(x-5)(x+1)=0", 39, 171],
            ["x=5,-1", 71, 210]],
        strike: 2, tilt: 0.037, correctAnswer: 6, selectedAnswer: 4, kind: "abstain",
        reason: "잘못 전개한 줄은 취소했고 이후 두 근까지 맞게 구했다. 두 근의 차를 계산한 흔적은 없다.",
    },
    {
        problemText: "곡선 y = x² − 4x + 1의 꼭짓점의 x좌표를 구하시오.",
        rows: [["[graph]", 130, 154]],
        tilt: -0.011, correctAnswer: 2, selectedAnswer: 4, kind: "abstain",
        reason: "수치나 눈금이 없는 그래프만으로 꼭짓점의 좌표를 어떻게 계산했는지 알 수 없다.",
    },
    {
        problemText: "x = −3일 때 2x² − 5x + 1의 값을 구하시오.",
        rows: [["x=-3", 21, 97], ["2×9-5×(-3)+1", 34, 150], ["=18-15+1", 132, 190], ["=4", 218, 228]],
        overwrite: 2, tilt: -0.073, correctAnswer: 34, selectedAnswer: 4, line: 3,
        reason: "−5와 −3의 곱은 양수 15이다. 18에서 15를 빼면 안 된다.",
    },
    {
        problemText: "원점과 점 A(5, 12) 사이의 거리는? ① 5  ② 7  ③ 12  ④ 13  ⑤ 17",
        rows: [["d²=5²+12²", 33, 109], ["=25+144", 40, 147], ["=169", 48, 185],
            ["d=13", 264, 97], ["(4)", 324, 146]],
        tilt: 0.042, answerType: "choice", correctAnswer: 4, selectedAnswer: 3, kind: "transfer",
        reason: "계산 결과 13은 필기에 적힌 ④와 일치한다. 제출한 번호는 ③이다.",
    },
];

function graph(writer, x, y) {
    writer.stroke([[x - 75, y], [x + 110, y + 1]]);
    writer.stroke([[x + 102, y - 3], [x + 110, y + 1], [x + 102, y + 5]]);
    writer.stroke([[x, y + 68], [x + 1, y - 72]]);
    writer.stroke([[x - 3, y - 65], [x + 1, y - 73], [x + 6, y - 66]]);
    writer.stroke(Array.from({ length: 45 }, (_, i) => {
        const t = i - 22;
        return [x + 35 + t * 2.8, y + 44 - t * t * 0.24 + writer.vary(0.6)];
    }));
}

// Transform the whole page's writing together, preserving original pen order
// and true stroke identities independently of the application's line grouping.
function tiltPath(raw, slope, center) {
    const path = JSON.parse(raw);
    for (const p of path.points) {
        p.y = Number((p.y + (p.x - center) * A4[0] / A4[1] * slope).toFixed(5));
    }
    return JSON.stringify(path);
}

/** @returns {ReturnType<typeof import("./index.mjs").buildInkFixtures>} */
export function buildHoldoutFixtures(seed = 741) {
    return problems.map((item, index) => {
        const id = "holdout-" + String(index + 1).padStart(2, "0");
        const writer = createWriter(id + "-pen", seed);
        const region = { page: 1, x: 0.098, y: 0.21, width: 0.786, height: 0.396 };
        const lineStrokeNumbers = item.rows.map(([text, left, top], i) => {
            const x = region.x * A4[0] + left + writer.vary(2);
            const y = region.y * A4[1] + top + writer.vary(1.4);
            const max = 202;
            if (item.overwrite === i + 1) {
                writer.write("2×9-5×3+1", x, y, max);
                writer.stroke([[x - 4, y + 4], [x + max, y + 4],
                    [x + max, y + 14], [x - 4, y + 14]], "eraser", 26);
            }
            const before = writer.paths.length;
            if (text === "[graph]") graph(writer, x, y);
            else writer.write(text, x, y, max);
            const points = writer.paths.slice(before).flatMap(raw => JSON.parse(raw).points);
            const end = Math.max(...points.map(p => p.x)) * A4[0] + 6;
            if (item.strike === i + 1) {
                writer.stroke([[x - 3, y + 10], [end, y + 5], [x - 4, y + 6], [end, y + 15]]);
            }
            if (item.box === i + 1) {
                writer.stroke([[x - 6, y + 24], [x - 6, y - 5], [end, y - 4],
                    [end + 1, y + 23], [x - 9, y + 23]]);
            }
            return Array.from({ length: writer.paths.length - before }, (_, n) => before + 1 + n);
        });
        const slope = item.tilt + writer.vary(0.008);
        const paths = writer.paths.map(raw => tiltPath(raw, slope, region.x + region.width / 2));
        return {
            id, questionNumber: item.answerType === "choice" ? 13 : 16 + index % 7,
            problemText: item.problemText,
            region,
            drawings: { [region.page]: paths },
            answerType: item.answerType ?? "numeric",
            correctAnswer: item.correctAnswer,
            selectedAnswer: item.selectedAnswer,
            expected: {
                kind: item.kind ?? "reasoning",
                line: item.line ?? null,
                reason: item.reason,
                lines: item.rows.map(([text]) => text),
                strokeNumbers: item.line ? lineStrokeNumbers[item.line - 1] : [],
                lineStrokeNumbers,
            },
        };
    });
}
