// Synthetic submissions only. The two terminal values are what the writer submitted.
// Grading uses the supplied edition and the existing historical fixture at runtime.
import assert from "node:assert/strict";
import { A4, createWriter } from "../../src/lib/inkDiagnosis/sample/pen.mjs";
import { writeNote } from "../../src/lib/inkDiagnosis/sample/languagePen.mjs";

function pair(year, subject, number, priorStepId, stepId, change, before, after) {
    const id = "kice-" + year + "-" + subject + "-" + String(number).padStart(2, "0");
    const submitted = lines => Number(lines.at(-1).match(/(?:=|\()(\d+)\)?$/)[1]);
    return {
        year, subject, number, id, priorStepId, stepId, change, before, after,
        original: submitted(before), retake: submitted(after),
    };
}

export const csatPairs = [
    pair(2027, "math", 2, 2, 1, "repaired",
        ["f'(1)", "f'(x)=8x³", "f'(1)=8", "(3)"], ["f'(x)=8x³+2", "f'(1)=8+2", "=10", "(5)"]),
    pair(2027, "math", 16, 2, 1, "repaired",
        ["25=5²", "x=2(x-3)", "x=2x-6", "x=6"], ["x=-2(x-3)", "x=-2x+6", "3x=6", "x=2"]),
    pair(2027, "math", 18, 2, 2, "different",
        ["1+4+9+16+25=55", "30+a=55", "a=25"], ["2×15+5a=55", "5a=55+30", "5a=85", "a=17"]),
    pair(2027, "korean", 2, 2, 2, "repaired",
        ["탐색 태도", "깊이보다 양이 우선", "(2)"], ["적절하지 않은 것", "양보다 깊이가 우선", "양 우선은 틀림", "(4)"]),
    pair(2027, "korean", 11, 1, 2, "repaired",
        ["히트 → 실행 중지", "운영 체제가 처리", "(1)"], ["번호 쌍 있으면 히트", "히트 → 즉시 처리", "실행 중지 없음", "(2)"]),
    pair(2027, "korean", 43, 1, 2, "repeated",
        ["작은 영화관도 기업 운영", "(3)"], ["민간은 주로 기업", "작은 영화관도 기업 운영", "(4)"]),
    pair(2027, "english", 19, 2, 2, "repaired",
        ["frustrated at first", "rises → discouraged", "(4)"], ["frustrated at first", "rises → excited", "(1)"]),
    pair(2027, "english", 26, 1, 2, "repaired",
        ["she wrote alone", "fieldwork", "(3)"], ["kenya fieldwork", "wrote with husband", "단독 집필은 틀림", "(4)"]),
    pair(2027, "english", 31, 2, 1, "repeated",
        ["many actions", "one decision only", "(2)"], ["one decision only", "many actions", "(1)"]),
    pair(2025, "korean", 2, 2, 1, "repaired",
        ["같은 말 반복", "매번 바로 밑줄", "(5)"], ["중요도 판단 후 밑줄", "나만의 기호로 표시", "(4)"]),
    pair(2025, "korean", 11, 1, 2, "repeated",
        ["역확산에서 학습", "(2)"], ["생성기는 순확산만", "학습은 역확산에서", "(1)"]),
    pair(2026, "korean", 3, 2, 1, "repaired",
        ["b는 단어 식별 못함", "듣기로도 파악 못함", "(5)"], ["b는 듣기로 파악", "글로는 파악 못함", "글로 파악은 틀림", "(4)"]),
    pair(2026, "korean", 12, 2, 2, "different",
        ["b가 더 휨", "b의 반지름이 더 큼", "(2)"], ["b의 반지름이 더 작음", "a의 민감도가 더 큼", "(5)"]),
];

function noteWidth(line) {
    return [...line].reduce((sum, c) => sum + (c === " " ? 10 : /[가-힣]/.test(c) ? 22.7
        : c === "→" ? 25 : /[il]/.test(c) ? 8 : 14), 0);
}

// Stable seeds, A4 coordinates and per-line stroke groups let segmentation fail
// independently of model grading. Move the second sitting forward one week.
export function drawCsatPair(item, region, retake) {
    const lines = retake ? item.after : item.before;
    const writer = createWriter(item.id + (retake ? "-new" : "-prior"), item.year === 2027 ? 30271 : 30275);
    const w = region.width * A4[0], h = region.height * A4[1];
    const spacing = Math.min(39, (h - 38) / (lines.length - 1));
    const top = region.y * A4[1] + (h - 22 - spacing * (lines.length - 1)) * 0.6;
    const scale = Math.min(1.03, (w - 38) / Math.max(...lines.map(noteWidth)));
    assert.ok(spacing > 24);
    const groups = lines.map((line, i) => {
        const first = writer.paths.length;
        const x = region.x * A4[0] + 12 + (i ? 5 : 0) + writer.vary(2.2);
        const y = top + i * spacing + writer.vary(1.1);
        if (item.subject === "math") writer.write(line, x, y, w - 36);
        else writeNote(writer, line, x, y, scale);
        return Array.from({ length: writer.paths.length - first }, (_, k) => first + k + 1);
    });
    const paths = writer.paths.map(raw => {
        const stroke = JSON.parse(raw);
        if (retake) stroke.completedAt += 7 * 86400000;
        return JSON.stringify(stroke);
    });
    return { drawings: { [region.page]: paths }, groups };
}
