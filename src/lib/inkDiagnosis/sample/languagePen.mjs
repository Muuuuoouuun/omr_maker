// Short handwritten notes, authored as pen gestures so there are no font,
// OCR, rasterizer or network dependencies. Hangul syllables use the standard
// initial / vowel / final decomposition of Unicode's precomposed syllables.
const circle = "6 0 3 0 1 2 0 6 2 9 5 10 8 9 10 6 9 2 6 0 4 0";
const pen = {
    ㄱ: ["0 0 6 0 10 0 10 5 9 10"],
    ㄴ: ["0 0 0 5 0 10 4 10 10 10"],
    ㄷ: ["0 0 5 0 10 0", "0 1 0 5 0 10 5 10 10 10"],
    ㄹ: ["0 0 5 0 10 0 10 5 6 5 0 5 0 10 4 10 10 10"],
    ㅁ: ["0 0 0 5 0 10", "0 0 5 0 10 0 10 5 10 10", "0 10 4 10 10 10"],
    ㅂ: ["0 0 0 5 0 10", "10 0 10 5 10 10", "0 5 5 5 10 5", "0 10 5 10 10 10"],
    ㅅ: ["6 0 5 4 3 7 0 10", "5 4 7 7 10 10"],
    ㅇ: [circle],
    ㅈ: ["0 1 6 1 10 1", "6 1 5 5 2 8 0 10", "5 5 7 7 10 10"],
    ㅊ: ["3 0 7 0", "0 3 5 3 10 3", "6 3 4 7 0 10", "5 6 10 10"],
    ㅋ: ["0 0 5 0 10 0 10 5 9 10", "0 5 5 5 10 5"],
    ㅌ: ["0 0 5 0 10 0", "0 5 4 5 9 5", "0 0 0 5 0 10 5 10 10 10"],
    ㅍ: ["0 0 10 0", "2 0 3 10", "8 0 7 10", "0 10 10 10"],
    ㅎ: ["3 0 7 0", "0 3 5 3 10 3", "5 4 2 5 1 8 4 10 8 9 9 6 7 4 4 4"],
    ㅏ: ["2 0 2 5 2 10", "2 5 10 5"],
    ㅐ: ["1 0 1 5 1 10", "1 5 9 5", "9 0 9 10"],
    ㅑ: ["2 0 2 10", "2 3 10 3", "2 7 10 7"],
    ㅓ: ["0 5 8 5", "8 0 8 5 8 10"],
    ㅔ: ["0 5 4 5", "4 0 4 10", "10 0 10 10"],
    ㅕ: ["0 3 8 3", "0 7 8 7", "8 0 8 10"],
    ㅗ: ["5 0 5 9", "0 9 5 9 10 9"],
    ㅛ: ["3 0 3 9", "7 0 7 9", "0 9 10 9"],
    ㅜ: ["0 1 5 1 10 1", "5 1 5 10"],
    ㅠ: ["0 1 10 1", "3 1 3 10", "7 1 7 10"],
    ㅡ: ["0 5 5 5 10 5"],
    ㅣ: ["6 0 6 5 6 10"],
    a: ["8 3 5 1 2 2 0 6 1 9 4 10 7 7 9 1 8 8 10 10"],
    b: ["1 -4 0 4 0 10 2 4 5 1 8 2 9 6 7 9 3 10 1 8"],
    c: ["8 3 6 1 2 2 0 6 2 10 6 10 9 8"],
    d: ["8 3 5 1 2 2 0 6 1 9 4 10 8 6 9 -4 8 6 9 10"],
    e: ["1 6 5 6 8 4 6 1 2 2 0 6 2 10 7 10 9 8"],
    f: ["9 -3 6 -4 4 -2 3 4 2 10", "0 2 8 2"],
    g: ["8 3 5 1 2 2 0 6 2 9 6 8 9 1 8 10 7 14 3 15 0 13"],
    h: ["1 -4 1 10 2 5 5 1 8 2 9 10"],
    i: ["4 1 4 6 4 10", "4 -3 4 -2"],
    k: ["1 -4 1 10", "8 1 5 4 2 6 6 8 9 10"],
    l: ["4 -4 3 5 4 10"],
    m: ["0 1 0 10 1 5 3 1 5 2 5 10 6 5 8 1 10 3 10 10"],
    n: ["1 1 1 10 2 5 5 1 8 2 8 8 9 10"],
    o: [circle],
    p: ["1 1 0 15", "1 5 4 1 8 2 9 6 7 9 3 9 1 8"],
    r: ["1 1 1 10 2 5 5 1 8 2"],
    s: ["8 3 6 1 2 1 1 4 4 6 7 7 8 9 4 10 1 9"],
    t: ["4 -3 4 6 5 10 9 9", "0 2 9 2"],
    u: ["0 1 1 8 3 10 6 9 9 1 8 8 10 10"],
    v: ["0 1 4 10 9 1"],
    w: ["0 1 2 10 5 3 8 10 10 1"],
    x: ["0 1 9 10", "9 1 0 10"],
    y: ["0 1 4 9", "9 1 5 10 2 14 0 15"],
    z: ["0 1 5 1 9 1 4 6 0 10 5 10 10 10"],
    "=": ["0 3 10 3", "0 7 10 7"],
    "→": ["0 5 10 5", "7 1 10 5 7 9"],
    "↓": ["5 0 5 10", "0 7 5 10 10 7"],
    "+": ["1 5 9 5", "5 1 5 9"],
};
const initials = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const vowels = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ";
const finals = " ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ";
const doubled = { ㄲ: "ㄱㄱ", ㄸ: "ㄷㄷ", ㅃ: "ㅂㅂ", ㅆ: "ㅅㅅ", ㅉ: "ㅈㅈ", ㄶ: "ㄴㅎ", ㅄ: "ㅂㅅ" };
const mixed = { ㅘ: "ㅗㅏ", ㅙ: "ㅗㅐ", ㅚ: "ㅗㅣ", ㅝ: "ㅜㅓ", ㅞ: "ㅜㅔ", ㅟ: "ㅜㅣ", ㅢ: "ㅡㅣ" };

function hangul(code, draw) {
    const head = initials[Math.floor(code / 588)];
    const vowel = vowels[Math.floor(code / 28) % 21];
    const tail = finals[code % 28];
    const height = tail === " " ? 20 : 12;
    if ("ㅗㅛㅜㅠㅡ".includes(vowel)) {
        draw(head, 3, 0, 12, height * 0.54);
        draw(vowel, 0, height * 0.66, 18, height * 0.34);
    } else if (mixed[vowel]) {
        draw(head, 0, 0, 9, height * 0.52);
        draw(mixed[vowel][0], -1, height * 0.65, 12, height * 0.35);
        draw(mixed[vowel][1], 12, 0, 7, height);
    } else {
        draw(head, 0, 1, 9, height - 2);
        draw(vowel, 11, -1, 7, height + 1);
    }
    if (tail !== " ") draw(tail, 2, 14.6, 14, 6.4);
}

/** Append one note, in replay order. All dimensions are A4 points. */
export function writeNote(writer, text, left, top, scale = 1) {
    if (/^\([1-5]\)$/.test(text)) {
        writer.write(text, left, top, 55);
        return;
    }
    let advance = 0;
    const slope = writer.vary(0.032);
    const lean = 0.05 + writer.vary(0.08);
    for (const c of text) {
        if (c === " ") { advance += 10; continue; }
        const ox = left + advance * scale;
        const oy = top + advance * slope + writer.vary(0.6);
        const sx = scale * (1 + writer.vary(0.055));
        const sy = scale * (1 + writer.vary(0.045));
        function draw(key, x, y, width, height) {
            if (doubled[key]) {
                draw(doubled[key][0], x, y, width * .42, height);
                draw(doubled[key][1], x + width * .58, y, width * .42, height);
                return;
            }
            if (!pen[key]) throw new Error("Missing synthetic note glyph " + key);
            for (const path of pen[key]) {
                const v = path.split(" ").map(Number);
                const points = [];
                for (let j = 0; j < v.length; j += 2) {
                    const yy = y + v[j + 1] / 10 * height;
                    const xx = x + v[j] / 10 * width + lean * (10 - yy);
                    points.push([ox + sx * xx + writer.vary(.16), oy + sy * yy + writer.vary(.16)]);
                }
                writer.stroke(points);
            }
        }
        const code = c.charCodeAt(0) - 0xac00;
        if (code >= 0 && code < 11172) {
            hangul(code, draw);
            advance += 22.7;
        } else {
            const wide = c === "→";
            const narrow = c === "l" || c === "i";
            draw(c, 0, 5, wide ? 22 : 11, 13);
            advance += wide ? 25 : narrow ? 8 : 14;
        }
    }
}
