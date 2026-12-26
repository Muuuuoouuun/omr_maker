// Original pen trajectories on a 10 × 14 grid. Each string is a pen-down
// gesture, ordered as written. Alternate forms vary with the synthetic writer.
const shapes = {
    "0": ["6 0 3 0 1 3 0 8 1 12 4 14 7 13 9 8 9 3 7 0 5 0"],
    "1": ["1 4 4 1 6 0 5 7 5 14"],
    "2": ["0 4 2 1 5 0 8 1 9 4 7 7 3 11 0 14 4 14 10 13"],
    "3": ["0 2 3 0 7 0 9 2 8 4 5 6 3 6.5 7 7 9 9 8 12 5 14 1 13 0 12"],
    "4": ["6 0 3 4 0 9 4 9 10 9", "7 3 7 8 7 14"],
    "5": ["9 0 5 0 1 0 1 3 0 7 3 6 7 6 9 9 8 12 5 14 1 13 0 12"],
    "6": ["7 0 4 1 1 5 0 10 2 13 5 14 8 12 9 9 7 7 3 7 1 9"],
    "7": ["0 2 0 0 4 0 9 0 7 4 5 8 3 14"],
    "8": ["5 7 1 4 1 2 4 0 7 0 8 2 7 5 3 8 0 10 1 13 5 14 8 13 9 10 7 8 5 7"],
    "9": ["8 5 8 2 6 0 3 0 0 3 1 7 4 8 8 6 8 2 8 8 6 14"],
    "(": ["6 -1 3 3 2 8 3 12 6 16"],
    ")": ["1 -1 4 3 5 8 4 12 1 16"],
    "=": ["0 5 5 5 10 5", "0 9 4 9 10 9"],
    "+": ["0 7 5 7 10 7", "5 2 5 8 5 12"],
    "-": ["0 7 5 7 10 7"],
    "×": ["1 3 5 7 9 11", "9 3 5 7 1 11"],
    "/": ["9 0 4 7 0 15"],
    "÷": ["0 7 5 7 10 7", "5 2 5 3", "5 11 5 12"],
    "|": ["2 -1 2 7 2 15"],
    "<": ["9 2 5 4 0 7 4 9 9 12"],
    ">": ["1 2 5 4 10 7 6 9 1 12"],
    ",": ["3 12 2 15 0 17"],
    ".": ["1 13 1 14"],
    "'": ["3 -1 2 2 1 4"],
    x: ["1 5 3 5 5 8 7 13 10 13", "10 4 7 6 4 10 2 13 0 13"],
    a: ["8 6 6 4 2 6 0 10 1 13 5 13 8 9 9 4 8 13 10 14"],
    d: ["7 6 4 5 1 7 0 12 2 14 6 12 8 8 9 -1 8 8 8 13 10 13"],
    f: ["9 1 7 0 5 1 4 6 3 12 2 16 0 17", "0 6 4 6 8 6"],
    y: ["0 4 1 11 3 13 7 11 9 4 8 12 6 17 3 19 1 18"],
    s: ["8 6 5 5 1 6 2 9 7 10 8 12 6 14 1 13"],
    i: ["3 5 3 10 3 14", "3 1 3 2"],
    S: ["9 2 7 0 3 0 1 2 1 5 5 7 8 8 9 11 7 14 3 14 0 12"],
    "°": ["3 -1 1 0 1 3 3 4 5 3 5 0 3 -1"],
    n: ["1 5 1 14 2 8 5 5 8 6 8 12 9 14"],
};
const alternates = {
    "1": ["4 0 4 7 4 14"],
    "4": ["7 0 4 4 0 9 4 9 10 9", "7 0 7 6 7 14"],
    "5": ["2 0 1 4 0 7 4 6 8 7 9 10 7 13 4 14 0 13", "1 0 4 0 9 0"],
    "7": ["0 0 4 0 9 0 6 5 4 10 3 14", "1 7 4 7 8 7"],
    x: ["0 4 4 8 9 14", "9 4 5 8 0 14"],
};

export const A4 = [595.28, 841.89];
const widths = { "|": 4, i: 6, "°": 6, "(": 7, ")": 7, ",": 4, ".": 4, "'": 4, "1": 8, " ": 4 };
const raised = { "²": "2", "³": "3", "⁶": "6" };
const lowered = { "₁": "1", "₂": "2", "₅": "5", "₈": "8" };
const advance = c => (widths[c] ?? 10) + 2.6;
const scale = c => raised[c] || lowered[c] ? 0.62 : 1;
const round = v => Math.round(v * 1e5) / 1e5;

function randomFor(id, seed) {
    let state = seed | 0;
    for (const c of id) state = Math.imul(31, state) + c.charCodeAt(0) | 0;
    return () => {
        state = Math.imul(1664525, state) + 1013904223 | 0;
        return (state >>> 0) / 4294967296;
    };
}

export function createWriter(id, seed) {
    const rand = randomFor(id, seed);
    const vary = amount => (2 * rand() - 1) * amount;
    const paths = [];
    const angle = 0.08 + vary(0.14);
    const size = 1.2 + vary(0.18);
    const width = round(1.4 + vary(0.25));
    const color = ["#14204a", "#18212c", "#16378a"][Math.floor(rand() * 3)];
    const writer = { ...shapes };
    for (const [char, form] of Object.entries(alternates)) if (rand() < 0.5) writer[char] = form;
    let completedAt = 1788181200000 + Math.floor(rand() * 1200000);

    // Densify the hand-placed control points, with per-gesture pressure and
    // short correlated jitter. The viewer smooths successive samples on replay.
    function stroke(points, mode = "pen", weight = width) {
        const samples = [points[0]];
        let distance = 0;
        for (let i = 1; i < points.length; i++) {
            const [ax, ay] = points[i - 1];
            const dx = points[i][0] - ax;
            const dy = points[i][1] - ay;
            const length = Math.hypot(dx, dy);
            distance += length;
            const count = Math.ceil(length / (mode === "pen" ? 2.4 : 6));
            for (let j = 1; j <= count; j++) {
                samples.push([ax + dx * (j / count), ay + dy * (j / count)]);
            }
        }
        completedAt += Math.floor(108 + distance * (5 + vary(1.2)) + vary(36));
        const peak = 0.45 + vary(0.12);
        let dx = 0, dy = 0;
        paths.push(JSON.stringify({
            completedAt, mode, width: weight,
            color: mode === "highlighter" ? "#ffe980" : color,
            points: samples.map(([x, y], i) => {
                dx = dx * 0.6 + vary(0.15);
                dy = dy * 0.6 + vary(0.15);
                const t = i / Math.max(1, samples.length - 1);
                const pressure = 0.2 + peak * Math.sin(t * Math.PI) + vary(0.05);
                return { x: round((x + dx) / A4[0]), y: round((y + dy) / A4[1]),
                    ...(mode === "pen" ? { p: round(pressure) } : {}) };
            }),
        }));
    }

    function write(text, x, y, maxWidth) {
        const glyphs = Array.from(text);
        const length = glyphs.reduce((sum, c) => sum + advance(c) * scale(c), 0);
        const stretch = Math.min(size * (1 + vary(0.08)), maxWidth / (length + 3));
        const slope = vary(0.025);
        let offset = 0;
        completedAt += Math.floor(900 + rand() * 2200);
        for (const c of glyphs) {
            const cx = x + offset + vary(0.35);
            const cy = y + offset * slope + vary(0.68) + (raised[c] ? -4 : lowered[c] ? 8 : 0);
            const sx = stretch * scale(c) * (1 + vary(0.075));
            const sy = size * scale(c) * (1 + vary(0.085));
            const slant = angle + vary(0.08);
            offset += advance(c) * stretch * scale(c);
            if (c === " ") continue;
            const paths = writer[raised[c] ?? lowered[c] ?? c];
            if (!paths) throw new Error("Missing pen gesture for " + c);
            for (const path of paths) {
                const values = path.split(" ").map(Number);
                const points = [];
                for (let j = 0; j < values.length; j += 2) {
                    const yy = values[j + 1] + vary(0.22);
                    points.push([cx + (values[j] + slant * (7 - yy) + vary(0.24)) * sx, cy + yy * sy]);
                }
                stroke(points);
            }
        }
    }
    return { paths, stroke, write, vary };
}
