import "next/dist/compiled/server-only";
import type { PDFPageProxy } from "pdfjs-dist";
import type { TextContent, TextItem } from "pdfjs-dist/types/src/display/api";
import type { InkSubject } from "./coaching";
import { maxInkCitationChars } from "./limits";

/** Same order as the approved PNGs. Passage numbering starts at one. */
export type PrintImage = "question" | 1 | 2 | 3;
export type PrintBox = { x: number; y: number; width: number; height: number };
export type PrintEvidence =
    | { status: "unverified" }
    | { status: "verified"; quote: string; image: PrintImage; boxes: PrintBox[] };
export type MatchPrint = {
    (explanation: string, subject: InkSubject): PrintEvidence;
    isBareChoice?(observed: string): boolean;
};

type View = Pick<ReturnType<PDFPageProxy["getViewport"]>, "width" | "height" | "transform">;
type Page = Pick<PDFPageProxy, "pageNumber" | "getTextContent">;
type Crop = { left: number; top: number; width: number; height: number };
type Run = {
    text: string; x: number; y: number; right: number; bottom: number;
    along: number; end: number; baseline: number; em: number; direction: number; marker: boolean;
};
type Line = { text: string; box: PrintBox; wraps: boolean; choice?: string };
type Approved = { image: PrintImage; lines: Line[] };

const MAX_ITEMS = 6_000;
const MAX_CHARS = 24_000;
const MAX_LINES = 320;
// Match dialogue punctuation by shape, never by removing it. Keep the
// explanation's exact substring for display and compare all printed locations.
const normalize = (s: string) => s.normalize("NFKC").replace(/’/g, "'").replace(/[“”]/g, '"')
    .replace(/\s+/gu, " ").trim().toLowerCase();
const cleanMatrix = (m: number[]) => m?.length === 6 && m.every(Number.isFinite);
// Detect labels before NFKC turns ① into a plain 1. A bare number in the
// printed question, or a student's additional judgement, must stay distinct.
const choicePrefix = /^\s*(?:[①-⑤]|\(?[1-5]\)|[1-5]\.\s+)\s*/;

function choiceText(value: string) {
    return normalize(value.replace(choicePrefix, "")).replace(/\s*[.。]$/u, "")
        .replace(/(?<=[가-힣]) (?=[가-힣])/gu, "");
}

// Text is optional. A damaged font or stalled worker must not block a valid
// raster preview. The renderer owns the worker and its document lifetime.
async function readPage(source: Page) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            source.getTextContent({ disableNormalization: true }),
            new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error()), 1200); }),
        ]);
    } finally {
        clearTimeout(timer);
    }
}

// Compose text and viewport transforms before measuring the baseline. In particular
// the viewport already accounts for /Rotate, /UserUnit and nonzero crop-box origins.
function position(item: TextItem, content: TextContent, view: View, crop: Crop): Run | undefined {
    const [a, b, c, d, e, f] = view.transform;
    if (!cleanMatrix(item.transform) || !(item.width > 0 && item.height > 0)
        || !Number.isFinite(item.width + item.height)) throw Error();
    const [p, q, r, s, tx, ty] = item.transform;
    const x = a * tx + c * ty + e - crop.left, y = b * tx + d * ty + f - crop.top;
    const ux = a * p + c * q, uy = b * p + d * q;
    const vx = a * r + c * s, vy = b * r + d * s;
    const scale = Math.hypot(a, b), advance = Math.hypot(ux, uy), em = Math.hypot(vx, vy);
    const width = item.width * scale;
    if (!(advance > 0 && em > 0) || ![x, y, advance, em, width].every(Number.isFinite)) throw Error();
    const dx = ux / advance, dy = uy / advance;
    const style = content.styles?.[item.fontName];
    const ascent = style?.ascent > 0 && style.ascent < 2 ? style.ascent : 1;
    const descent = style?.descent < 0 && style.descent > -1 ? style.descent : -.25;
    const left = x + Math.min(0, dx * width) + Math.min(ascent * vx, descent * vx);
    const top = y + Math.min(0, dy * width) + Math.min(ascent * vy, descent * vy);
    const right = x + Math.max(0, dx * width) + Math.max(ascent * vx, descent * vx);
    const bottom = y + Math.max(0, dy * width) + Math.max(ascent * vy, descent * vy);
    if (right <= 0 || bottom <= 0 || left >= crop.width || top >= crop.height) return;
    if (item.dir !== "ltr" || style?.vertical || Math.min(Math.abs(dx), Math.abs(dy)) > .001
        || (dy * vx - dx * vy) / em < .999 || em < 1) throw Error();

    // A cut glyph blocks its line. Never keep even a substring of a PDF text item
    // that extends beyond the inward-rounded pixels actually shown to the teacher.
    const inside = left >= 0 && top >= 0 && right <= crop.width && bottom <= crop.height;
    const along = dx * x + dy * y;
    return {
        x: left, y: top, right, bottom,
        text: inside ? item.str : "", marker: inside && /^\s*(?:[①-⑤]|\d{1,2}[.)])/.test(item.str),
        along, end: along + width, baseline: dx * y - dy * x, em,
        direction: Math.round(dx) + 2 * Math.round(dy),
    };
}

// Invisible OCR and white-on-white text can survive getTextContent(). Check
// only the interior of the rendered run for visible contrast. Skia's RGBA
// channels are premultiplied, so a transparent pixel also represents paper.
function visible(pixels: Uint8Array, stride: number, { x, y, right, bottom }: Pick<Run, "x" | "y" | "right" | "bottom">) {
    const w = right - x, h = bottom - y;
    const stepX = Math.max(1, Math.ceil(w / 256)), stepY = Math.max(1, Math.ceil(h / 24));
    const left = Math.ceil(x + w * .05), end = Math.floor(right - w * .05);
    let edges = 0;
    for (let row = Math.ceil(y + h * .1); row < Math.floor(bottom - h * .1); row += stepY) {
        let previous: number | undefined;
        for (let col = left; col < end; col += stepX) {
            const pos = 4 * (row * stride + col);
            const ink = pixels[pos + 3] - Math.min(pixels[pos], pixels[pos + 1], pixels[pos + 2]);
            if (previous !== undefined && Math.abs(ink - previous) >= 32 && ++edges >= 4) return true;
            previous = ink;
        }
    }
    return false;
}

function readLines(content: TextContent, view: View, crop: Crop, pixels?: Uint8Array): Line[] {
    const runs: Run[] = [];
    if (content.items.length > MAX_ITEMS) throw Error();
    let chars = 0;
    for (const item of content.items) {
        if (!("str" in item)) continue;
        chars += item.str.length;
        if (chars > MAX_CHARS * 2 || item.str.length > 2_000) throw Error();
        if (!item.str.trim()) continue;
        const run = position(item, content, view, crop);
        if (!run) continue;
        if (runs.length && runs[0].direction !== run.direction) throw Error();
        runs.push(run);
    }
    runs.sort((a, b) => a.baseline - b.baseline);
    const lines: Line[] = [];
    let previous: Run | undefined;
    for (let i = 0; i < runs.length;) {
        const anchor = runs[i++];
        const row = [anchor];
        while (i < runs.length && runs[i].baseline - anchor.baseline < anchor.em * .2) row.push(runs[i++]);
        row.sort((a, b) => a.along - b.along);
        const first = row[0], em = first.em;
        let { x, y, right, bottom } = first;
        let text = "", blocked = false;
        for (let j = 0; j < row.length; j++) {
            const run = row[j], gap = j ? run.along - row[j - 1].end : 0;
            // Avoid merging columns, tables, overprinted text or superscripts.
            if (!run.text || gap > em * 1.1 || gap < -em * .16 || Math.abs(run.em - em) > em * .3
                || (pixels && row.length > 1 && (run.text.length >= 2 || /[\d+−±안못-]/.test(run.text))
                    && !visible(pixels, crop.width, run))) {
                blocked = true;
                break;
            }
            text += (gap > em * .14 ? " " : "") + run.text;
            x = Math.min(x, run.x); y = Math.min(y, run.y);
            right = Math.max(right, run.right); bottom = Math.max(bottom, run.bottom);
        }
        if (blocked || (pixels && !visible(pixels, crop.width, { x, y, right, bottom }))) {
            previous = undefined;
            continue;
        }
        const wraps = !!previous && !first.marker && Math.abs(first.along - previous.along) <= em * 1.4
            && Math.abs(previous.em - em) < em * .15
            && first.baseline - previous.baseline >= em && first.baseline - previous.baseline <= em * 1.95;
        if (lines.length >= MAX_LINES) throw Error();
        const choice = choicePrefix.test(text) ? choiceText(text) : undefined;
        lines.push({ text: normalize(text), wraps, choice, box: {
            x: x / crop.width, y: y / crop.height,
            width: (right - x) / crop.width, height: (bottom - y) / crop.height,
        } });
        previous = first;
    }
    return lines;
}

function excerpt(explanation: string, english: boolean) {
    if (typeof explanation !== "string" || explanation.length > 1_200) return;
    // Double quotes are the source convention. Single quotes often enclose the
    // student's own notes in the same explanation, including incorrect claims.
    // Keep one level of quoted speech inside the citation. Stopping at the
    // dialogue's closing mark could verify a sentence with an invented ending.
    const pattern = /[“”"「」]/u.test(explanation)
        ? /“(?:[^“”\n]|“[^“”\n]+”)+”|"[^"\n]+"|「[^」\n]+」|[“”"「」]/gu
        : /‘(?:[^’\n]|’(?=[a-zA-Z]))+’|(?<![a-zA-Z])'(?:[^'\n]|'(?=[a-zA-Z]))+'/gu;
    let found: string | undefined;
    for (const match of explanation.matchAll(pattern)) {
        // An unmatched delimiter makes any inner quotation ambiguous.
        if (match[0].length === 1) return;
        const quote = match[0].slice(1, -1).trim();
        const phrase = normalize(quote);
        if (quote.length > maxInkCitationChars(english) || /…|\.{2}|[\p{Cc}\p{Cf}]/u.test(quote)) return;
        // Standalone cue words are never joined to surrounding quotations.
        if (english ? (phrase.match(/[a-z]/g)?.length ?? 0) < 10 || (phrase.match(/[a-z]+/g)?.length ?? 0) < 2
            : (phrase.match(/[\p{Script=Hangul}\p{Script=Han}]/gu)?.length ?? 0) < 6) continue;
        if (found && found !== quote) return;
        found = quote;
    }
    return found;
}

function boundaries(before: string, phrase: string, after: string, english: boolean) {
    if (/[\p{L}\p{N}_]$/u.test(before) || /(?:\b(?:not|never|without|no)|n't|(?:^|\s)[안못])\s+$/u.test(before)) return false;
    if (english && (/^[\p{L}\p{N}_]/u.test(after) || /^'[a-z]/.test(after) || /[a-z]'$/.test(before)
        || /^\s+(?:not|never)\b/.test(after))) return false;
    if (/^\d/.test(phrase) && /(?:[+−\-±]|\d[.,])\s*$/.test(before)) return false;
    if (/\d$/.test(phrase) && /^(?:\d|[.,]\d|%)/.test(after)) return false;
    return english || !/^\s*(?:지\s*)?(?:않|못하|아니)/.test(after);
}

// Keep spaces within a line. Only a real, aligned line break can split a
// Korean word between syllables, without adding a space to the citation.
function span(lines: Line[], i: number, at: number, phrase: string, english: boolean) {
    let offset = 0;
    for (let j = i; j < i + 3; j++) {
        const text = lines[j].text, start = j === i ? at : 0;
        const length = Math.min(phrase.length - offset, text.length - start);
        if (!text.startsWith(phrase.slice(offset, offset + length), start)) return 0;
        offset += length;
        if (offset === phrase.length) {
            const prefix = lines[i].wraps ? lines[i - 1].text.slice(-20) + " " : "";
            const suffix = lines[j + 1]?.wraps ? " " + lines[j + 1].text.slice(0, 20) : "";
            const before = (prefix + lines[i].text.slice(0, at)).slice(-20);
            const after = (text.slice(start + length) + suffix).slice(0, 20);
            return boundaries(before, phrase, after, english) ? j - i + 1 : 0;
        }
        const next = lines[j + 1];
        if (!next?.wraps) return 0;
        if (phrase[offset] === " ") offset++;
        else if (english || !/[가-힣]$/.test(text) || !/^[가-힣]/.test(next.text)) return 0;
    }
    return 0;
}

// Deliberately outside the builder so a cached matcher cannot retain PDF pages,
// the asynchronous text extraction context or text outside the approved crops.
function matcher(approved: Approved[]): MatchPrint {
    const choices = new Set<string>();
    const rows = approved.find(item => item.image === "question")?.lines ?? [];
    for (let i = 0; i < rows.length; i++) {
        let value = rows[i].choice;
        if (!value) continue;
        while (rows[i + 1]?.wraps && rows[i + 1].choice === undefined) {
            value += " " + rows[++i].text;
        }
        if (/\p{L}/u.test(value)) choices.add(choiceText(value));
    }
    const match: MatchPrint = (explanation, subject) => {
        const unknown = { status: "unverified" } as const;
        if (subject !== "korean" && subject !== "english") return unknown;
        const english = subject === "english";
        const quote = excerpt(explanation, english);
        if (!quote) return unknown;
        const phrase = normalize(quote);
        let hit: PrintEvidence | undefined;
        for (const { image, lines } of approved) {
            for (let i = 0; i < lines.length; i++) {
                const text = lines[i].text;
                for (let at = text.indexOf(phrase[0]); at >= 0; at = text.indexOf(phrase[0], at + 1)) {
                    const count = span(lines, i, at, phrase, english);
                    if (!count) continue;
                    if (hit) return unknown;
                    hit = { status: "verified", image, quote, boxes: lines.slice(i, i + count).map(line => ({ ...line.box })) };
                }
            }
        }
        return hit ?? unknown;
    };
    if (choices.size) match.isBareChoice = text => choices.has(choiceText(text));
    return match;
}

/** Short-lived builder, one per approved PDF. Only finish()'s value is safe to cache. */
export function createPrintEvidenceIndex() {
    const pages = new Map<number, Promise<TextContent>>();
    const crops = new Map<PrintImage, Line[]>();
    let invalid = false, closed = false, pending = 0;
    async function add(source: Page, view: View, crop: Crop, image: PrintImage, pixels?: Uint8Array) {
        if (closed || invalid) return;
        pending++;
        try {
            const [a, b, c, d] = view.transform;
            if (crops.has(image) || !["question", 1, 2, 3].includes(image)
                || !Number.isSafeInteger(source.pageNumber) || source.pageNumber < 1
                || !cleanMatrix(view.transform) || ![view.width, view.height].every(Number.isFinite)
                || !(Math.hypot(a, b) > 0) || a !== -d || b !== c
                || ![crop.left, crop.top, crop.width, crop.height].every(Number.isSafeInteger)
                || crop.left < 0 || crop.top < 0 || crop.width < 1 || crop.height < 1
                || (pixels && pixels.length !== crop.width * crop.height * 4)
                || crop.left + crop.width > view.width || crop.top + crop.height > view.height) throw Error();
            crops.set(image, []);
            let page = pages.get(source.pageNumber);
            if (!page) {
                page = readPage(source);
                pages.set(source.pageNumber, page);
            }
            const content = await page;
            if (!closed && !invalid) crops.set(image, readLines(content, view, crop, pixels));
        } catch {
            invalid = true;
        } finally {
            pending--;
        }
    }
    function finish(): MatchPrint | undefined {
        if (closed) return;
        closed = true;
        pages.clear();
        const approved = Array.from(crops, ([image, lines]) => ({ image, lines }));
        crops.clear();
        if (invalid || pending) return;
        const lines = approved.flatMap(crop => crop.lines);
        if (!lines.length || lines.length > MAX_LINES || lines.reduce((n, l) => n + l.text.length, 0) > MAX_CHARS) return;
        return matcher(approved);
    }
    return { add, finish };
}
