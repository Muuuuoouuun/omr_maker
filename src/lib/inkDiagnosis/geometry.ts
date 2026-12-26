import { parseStoredDrawingPath } from "@/lib/drawingPath";
import { inferQuestionPdfRegions } from "@/lib/handwritingAnalytics";
import type { PdfDrawings, QuestionPdfRegion, QuestionResult } from "@/types/omr";
import { MAX_REGION_FRACTION } from "./limits";
import type { InkEvidence, InkFragment, InkStep } from "./types";

// The archived format normalizes coordinates but stores widths in CSS px,
// without a viewport size. Use the same reference page as legacy SVG drawings.
const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MASK_SCALE = 2;
const MASK_WIDTH = Math.ceil(PAGE_WIDTH * MASK_SCALE) + 1;
const MASK_HEIGHT = Math.ceil(PAGE_HEIGHT * MASK_SCALE) + 1;
const MAX_PAGE_PATHS = 4096;
const MAX_PAGE_CHARS = 4 * 1024 * 1024;
const MAX_PATH_CHARS = 128 * 1024;
const MAX_PAGE_POINTS = 100_000;
const MAX_FRAGMENTS = 512;
const MAX_POINTS = 16_000;
const MAX_STEPS = 24;

type Point = InkFragment["points"][number];
type Box = { left: number; top: number; right: number; bottom: number };
type Stroke = Box & { fragments: InkFragment[] };
type Glyph = { stroke: Stroke; x: number; y: number; height: number };

// Submitted coordinates have independently rounded six-decimal edges.
const EPSILON = 0.000001 + Number.EPSILON;
type RegionRow = Pick<QuestionResult, "questionId" | "questionNumber" | "pdfRegion" | "pdfLocation"
    | "pdfPage" | "retakeSourceAttemptId" | "passagePdfRegions">;

function validPosition(p: Point & { page: number }) {
    return Number.isSafeInteger(p.page) && p.page >= 1 && p.page <= 2000
        && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.x < 1 && p.y >= 0 && p.y < 1;
}

export function isSafeInkRegion(r: QuestionPdfRegion) {
    return !!r && validPosition(r) && Number.isFinite(r.width) && Number.isFinite(r.height)
        && r.width >= 0.025 && r.height >= 0.02 && r.width * r.height <= MAX_REGION_FRACTION
        && r.x + r.width <= 1 + EPSILON && r.y + r.height <= 1 + EPSILON;
}

export function inkRegionsOverlap(a: QuestionPdfRegion, b: QuestionPdfRegion) {
    return a.page === b.page && Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > EPSILON
        && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > EPSILON;
}

// Older two-column imports forced a 12% minimum height, even when the
// next marker was closer. Only recognize that exact historical geometry.
function autoColumn(row: RegionRow) {
    const r = row.pdfRegion, marker = row.pdfLocation;
    if (!r || !marker || Math.abs(marker.y - r.y - 0.004) > EPSILON
        || marker.x < r.x || marker.x > r.x + 0.018 + EPSILON) return false;
    const right = r.x + r.width;
    return Math.abs(right - 0.488) <= EPSILON || Math.abs(right - 0.965) <= EPSILON;
}

function boundedCrop(row: RegionRow, rows: readonly RegionRow[], inferred: QuestionPdfRegion | undefined, isTarget: boolean) {
    const r = row.pdfRegion ?? inferred;
    if (!r || (row.pdfRegion && (Math.abs(r.height - 0.12) > EPSILON || !autoColumn(row)))) return r;
    const next = rows.find(p => p?.questionNumber === row.questionNumber + 1);
    const below = next?.pdfRegion;
    let bottom = r.y + r.height;
    if (next && below?.page === r.page && autoColumn(next) && below.y > r.y && Math.abs(below.x - r.x) <= EPSILON
        && Math.abs(below.width - r.width) <= EPSILON) {
        bottom = Math.min(bottom, below.y - 0.002);
    }
    // The following question may be in another column or on the next page,
    // while its shared passage starts here (e.g. English 42 → 43).
    if (Array.isArray(next?.passagePdfRegions)) {
        for (const passage of next.passagePdfRegions) {
            if (isSafeInkRegion(passage) && inkRegionsOverlap(r, passage)) {
                if (passage.y <= r.y) return null;
                bottom = Math.min(bottom, passage.y - 0.002);
            }
        }
    }
    if (bottom < r.y + r.height) return { ...r, height: bottom - r.y };
    // A partial retake cannot prove that an omitted marker is outside
    // the old minimum-height box. Never guess from the next retained row.
    return isTarget && row.retakeSourceAttemptId ? null : r;
}

/** Use the submitted question rows, including correct answers, for both preview and server extraction. */
export function resolveInkRegion(row: RegionRow, rows: readonly RegionRow[]): QuestionPdfRegion | null {
    if (!row || !Array.isArray(rows)) return null;
    const matches = rows.filter(r => r?.questionId === row.questionId);
    const target = matches[0];
    // A retake omits the unattempted questions. Its next row is not a safe boundary.
    if (matches.length !== 1 || target.questionNumber !== row.questionNumber
        || (target.retakeSourceAttemptId && !target.pdfRegion)) return null;
    const page = target.pdfRegion?.page ?? target.pdfLocation?.page;
    if (!page) return null;
    const peers = rows.filter(r => r && (r.pdfRegion?.page === page || r.pdfLocation?.page === page || r.pdfPage === page));
    for (const peer of peers) {
        if ((!peer.pdfRegion && !peer.pdfLocation)
            || (peer.pdfRegion && (!isSafeInkRegion(peer.pdfRegion) || peer.pdfRegion.page !== page))
            || (peer.pdfLocation && (!validPosition(peer.pdfLocation) || peer.pdfLocation.page !== page))
            || (peer.pdfPage !== undefined && peer.pdfPage !== page)) return null;
    }
    const inferred = peers.every(peer => peer.pdfRegion) ? null : inferQuestionPdfRegions(peers.map(peer => ({
        id: peer.questionId, number: peer.questionNumber, pdfLocation: peer.pdfLocation, pdfRegion: peer.pdfRegion,
    })));
    const crop = (peer: RegionRow) => boundedCrop(peer, rows, inferred?.get(peer.questionId), peer === target);
    const region = crop(target);
    if (!region || !isSafeInkRegion(region)) return null;
    for (const peer of peers) {
        if (peer === target) continue;
        const adjacent = crop(peer);
        if (!adjacent || !isSafeInkRegion(adjacent) || inkRegionsOverlap(region, adjacent)) return null;
    }
    const { x, y, width, height } = region;
    return { page, x, y, width: Math.min(1 - x, width), height: Math.min(1 - y, height) };
}

function box(points: Point[]): Box {
    let left = 1, right = 0, top = 1, bottom = 0;
    for (const point of points) {
        left = Math.min(left, point.x);
        right = Math.max(right, point.x);
        top = Math.min(top, point.y);
        bottom = Math.max(bottom, point.y);
    }
    return { left, top, right, bottom };
}

function distance(dx: number, dy: number) {
    return Math.hypot(dx * PAGE_WIDTH, dy * PAGE_HEIGHT);
}

// Approximate PDFViewer's quadratic joins to within a fraction of a point.
// Never propagate pressure, colors, extra fields or serialized input to the model.
function polyline(points: Point[]): Point[] {
    const path: Point[] = [{ x: points[0].x, y: points[0].y }];
    for (let i = 1; i < points.length - 1; i++) {
        const start = path[path.length - 1];
        const c = points[i], next = points[i + 1];
        const end = { x: (c.x + next.x) / 2, y: (c.y + next.y) / 2 };
        const bend = distance(start.x - 2 * c.x + end.x, start.y - 2 * c.y + end.y);
        const n = Math.max(1, Math.ceil(Math.sqrt(bend)));
        for (let j = 1; j < n; j++) {
            const t = j / n, u = 1 - t;
            path.push({
                x: u * u * start.x + 2 * u * t * c.x + t * t * end.x,
                y: u * u * start.y + 2 * u * t * c.y + t * t * end.y,
            });
        }
        path.push(end);
        if (path.length > MAX_POINTS) break;
    }
    if (points.length > 1) {
        const last = points[points.length - 1];
        path.push({ x: last.x, y: last.y });
    }
    return path;
}

// Dense stylus samples should not exhaust the output budget on an otherwise
// ordinary solution. Simplify *after* erasing, never join across a missing arc.
function simplify(piece: Point[]): Point[] {
    if (piece.length < 24) return piece;
    const result = [piece[0]];
    function append(start: number, end: number, depth: number) {
        if (!depth || end - start === 1) {
            for (let i = start + 1; i <= end; i++) result.push(piece[i]);
            return;
        }
        const a = piece[start], b = piece[end];
        const dx = (b.x - a.x) * PAGE_WIDTH, dy = (b.y - a.y) * PAGE_HEIGHT;
        const length2 = dx * dx + dy * dy;
        let furthest = 0.15 ** 2, split = -1;
        for (let i = start + 1; i < end; i++) {
            const x = (piece[i].x - a.x) * PAGE_WIDTH, y = (piece[i].y - a.y) * PAGE_HEIGHT;
            const t = length2 ? Math.min(1, Math.max(0, (x * dx + y * dy) / length2)) : 0;
            const d = (x - t * dx) ** 2 + (y - t * dy) ** 2;
            if (d > furthest) {
                furthest = d;
                split = i;
            }
        }
        if (split < 0) result.push(b);
        else {
            append(start, split, depth - 1);
            append(split, end, depth - 1);
        }
    }
    append(0, piece.length - 1, 12);
    return result;
}

// Walk the archive backwards. The mask only contains *later* erasures,
// so a rewritten answer in exactly the same spot stays visible.
class Erasures {
    private readonly pixels = new Uint8Array(MASK_WIDTH * MASK_HEIGHT);
    // Bound work even for many long, alternating diagonal paths.
    private budget = 2_000_000;

    add(path: Point[], width: number, height: number): boolean {
        // A round eraser on the captured page can project to an ellipse
        // on this A4 mask. Use its narrower axis to bound gaps between stamps.
        const radiusX = width * MASK_SCALE / 2, radiusY = height * MASK_SCALE / 2;
        const radius = Math.min(radiusX, radiusY);
        const spacing = Math.max(1, radius / 2);
        // Inflate the stamps by their chord error plus the pixel-center error.
        const inflated = Math.hypot(radius, spacing / 2);
        const rx = inflated * (radiusX / radius) + Math.SQRT1_2;
        const r = inflated * (radiusY / radius) + Math.SQRT1_2;
        const stretch = rx / r;
        let previous = path[0];
        for (const p of path) {
            const dx = p.x - previous.x, dy = p.y - previous.y;
            const n = Math.max(1, Math.ceil(distance(dx, dy) * MASK_SCALE / spacing));
            this.budget -= n * Math.ceil(2 * r + 1);
            if (this.budget < 0) return false;
            for (let j = 1; j <= n; j++) {
                const x = (previous.x + dx * j / n) * PAGE_WIDTH * MASK_SCALE;
                const y = (previous.y + dy * j / n) * PAGE_HEIGHT * MASK_SCALE;
                const end = Math.min(MASK_HEIGHT - 1, Math.floor(y + r));
                for (let row = Math.max(0, Math.ceil(y - r)); row <= end; row++) {
                    const half = stretch * Math.sqrt(Math.max(0, r * r - (row - y) ** 2));
                    const start = Math.max(0, Math.ceil(x - half));
                    const stop = Math.min(MASK_WIDTH, Math.floor(x + half) + 1);
                    this.pixels.fill(1, row * MASK_WIDTH + start, row * MASK_WIDTH + stop);
                }
            }
            previous = p;
        }
        return true;
    }

    visible(path: Point[]): Point[][] | null {
        // Check between sampled points, too. A straight 2-point line may
        // cross the eraser while both original endpoints are still visible.
        const pieces: Point[][] = [];
        let active: Point[] | undefined;
        let previous = path[0];
        for (const p of path) {
            const dx = p.x - previous.x, dy = p.y - previous.y;
            const n = Math.max(1, Math.ceil(distance(dx, dy) * MASK_SCALE * 2));
            this.budget -= n;
            if (this.budget < 0) return null;
            for (let j = 1; j <= n; j++) {
                const x = previous.x + dx * j / n;
                const y = previous.y + dy * j / n;
                const offset = Math.round(y * PAGE_HEIGHT * MASK_SCALE) * MASK_WIDTH + Math.round(x * PAGE_WIDTH * MASK_SCALE);
                if (this.pixels[offset]) {
                    if (active && j > 1) {
                        active.push({ x: previous.x + dx * (j - 1) / n, y: previous.y + dy * (j - 1) / n });
                    }
                    active = undefined;
                } else if (!active) {
                    active = [j === n ? p : { x, y }];
                    pieces.push(active);
                    if (pieces.length > MAX_FRAGMENTS) return null;
                } else if (j === n) active.push(p);
            }
            previous = p;
        }
        return pieces;
    }
}

// Estimate the slope from nearby, left-to-right pairs in handwriting order.
// A large pen return usually starts a new equation. Bound the lookahead both
// for long sessions and to avoid comparing unrelated work far apart in time.
function baselineSlope(bodies: Glyph[], typical: number): number {
    const slopes: number[] = [];
    const span = 2 * typical * PAGE_HEIGHT / PAGE_WIDTH;
    const max = 0.24 * PAGE_WIDTH / PAGE_HEIGHT;
    // Reverse archive scan means more recent strokes appear first.
    for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i];
        for (let j = i + 1; j < Math.min(i + 17, bodies.length); j++) {
            const b = bodies[j];
            const dx = a.x - b.x;
            if (dx < -span) break;
            if (dx < span) continue;
            const slope = (a.y - b.y) / dx;
            if (Math.abs(slope) < max * 1.5) slopes.push(slope);
        }
    }
    if (slopes.length < 3) return 0;
    const median = slopes.sort((a, b) => a - b)[Math.floor(slopes.length / 2)];
    return Math.max(-max, Math.min(max, median));
}

function groupLines(strokes: Stroke[]): Stroke[][] {
    // Use glyph bodies to estimate line height. Dots, fraction bars and tall
    // brackets should not bridge two neighboring lines or set their baseline.
    // Hangul consonant/vowel/final parts are often three short strokes
    // stacked at the same x. Estimate the height of that whole syllable.
    const glyphs = strokes.map((s, i) => {
        let top = s.top, bottom = s.bottom;
        for (let j = Math.max(0, i - 7); j <= Math.min(strokes.length - 1, i + 7); j++) {
            const part = strokes[j];
            if (part.left > s.right + 3 / PAGE_WIDTH || part.right < s.left - 3 / PAGE_WIDTH
                || part.top > bottom + 5.5 / PAGE_HEIGHT || part.bottom < top - 5.5 / PAGE_HEIGHT) continue;
            const t = Math.min(top, part.top), b = Math.max(bottom, part.bottom);
            if (b - t < 28 / PAGE_HEIGHT) {
                top = t;
                bottom = b;
            }
        }
        return { stroke: s, x: (s.left + s.right) / 2, y: (top + bottom) / 2, height: bottom - top };
    });
    const heights = glyphs.map(g => g.height).filter(h => h > 2.5 / PAGE_HEIGHT).sort((a, b) => a - b);
    const typical = Math.max(5 / PAGE_HEIGHT, Math.min(36 / PAGE_HEIGHT,
        heights[Math.floor(heights.length * 0.65)] ?? 12 / PAGE_HEIGHT));
    const deferred: Glyph[] = [], bodies: Glyph[] = [];
    for (const glyph of glyphs) {
        if (glyph.height < typical * 0.7 || glyph.height > typical * 1.9) deferred.push(glyph);
        else bodies.push(glyph);
    }
    const slope = baselineSlope(bodies, typical);
    const lines: { x: number; y: number; xx: number; xy: number; tilt: number; parts: Stroke[] }[] = [];
    // Start each line at the page-wide slope, then let long expressions
    // establish their own baseline by regularized least squares.
    const weight = (typical * 3) ** 2;
    function place({ stroke, x, y }: Glyph, body: boolean) {
        let nearest: typeof lines[number] | undefined;
        let best = typical * (body ? 0.7 : 0.95);
        for (const line of lines) {
            const delta = Math.abs(y - line.y - line.tilt * (x - line.x));
            if (delta < best) {
                best = delta;
                nearest = line;
            }
        }
        if (!nearest) {
            lines.push({ x, y, xx: 0, xy: 0, tilt: slope, parts: [stroke] });
            return;
        }
        nearest.parts.push(stroke);
        if (body) {
            const dx = x - nearest.x;
            nearest.x += dx / nearest.parts.length;
            nearest.y += (y - nearest.y) / nearest.parts.length;
            nearest.xx += dx * (x - nearest.x);
            nearest.xy += dx * (y - nearest.y);
            nearest.tilt = (nearest.xy + weight * slope) / (nearest.xx + weight);
        }
    }
    for (const glyph of bodies.reverse()) place(glyph, true);
    for (const glyph of deferred.reverse()) place(glyph, false);
    const groups: Stroke[][] = [];
    for (const { parts } of lines) {
        // Keep independent workings in distant columns separate.
        const gap = Math.max(26 / PAGE_WIDTH, typical * 2.5);
        let right = -1;
        for (const part of parts.sort((a, b) => a.left - b.left)) {
            if (part.left - right > gap) groups.push([]);
            groups[groups.length - 1].push(part);
            right = Math.max(right, part.right);
        }
    }
    return groups;
}

function step(group: Stroke[], region: QuestionPdfRegion): InkStep {
    const fragments = group.flatMap(item => item.fragments).sort((a, b) => a.strokeNumber - b.strokeNumber);
    const first = fragments[0], last = fragments[fragments.length - 1];
    const x = Math.max(region.x, Math.min(...group.map(s => s.left)) - 2 / PAGE_WIDTH);
    const y = Math.max(region.y, Math.min(...group.map(s => s.top)) - 2 / PAGE_HEIGHT);
    const right = Math.min(region.x + region.width, Math.max(...group.map(s => s.right)) + 2 / PAGE_WIDTH);
    const bottom = Math.min(region.y + region.height, Math.max(...group.map(s => s.bottom)) + 2 / PAGE_HEIGHT);
    // A clock reset or mixed legacy sample inside a line makes its relation
    // to an answer change uncertain, even when the endpoints look ordered.
    const timed = fragments.every(({ completedAt }, i) =>
        completedAt !== undefined && completedAt >= (fragments[i - 1]?.completedAt ?? 0));
    return {
        id: 0, fragments, firstStroke: first.strokeNumber, lastStroke: last.strokeNumber,
        bounds: { page: region.page, x, y, width: right - x, height: bottom - y },
        ...(timed ? { startedAt: first.completedAt, endedAt: last.completedAt } : {}),
    };
}

/**
 * Cheap abstention test before recognition. Keep reading marks in the replay,
 * but never treat an underline, single circle, check or eraser debris alone
 * as evidence of a written argument. Passing this test does not establish one.
 */
export function hasSubstantiveInk(evidence: InkEvidence): boolean {
    if (evidence.truncated) return false;
    return evidence.steps.some(({ fragments }) => {
        const bodies = new Set<number>();
        let minX = 1, maxX = 0, curved = false;
        for (const { points, strokeNumber } of fragments) {
            if (points.length < 2) continue;
            const { left, top, right, bottom } = box(points);
            const width = (right - left) * PAGE_WIDTH;
            const height = (bottom - top) * PAGE_HEIGHT;
            if (height < 2.5 || width > 3 * height || height > 65 || width > 65) continue;
            bodies.add(strokeNumber);
            const middle = (left + right) / 2;
            minX = Math.min(minX, middle);
            maxX = Math.max(maxX, middle);
            const first = points[0], last = points[points.length - 1];
            const chord = distance(last.x - first.x, last.y - first.y);
            let length = 0;
            for (let i = 1; i < points.length; i++) {
                length += distance(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
            }
            if (length > chord * 1.08 + 0.5) curved = true;
        }
        return bodies.size >= 2 && (maxX - minX) * PAGE_WIDTH >= 3 && curved;
    });
}

/** Extract only the visible pen marks strictly within this question, in replay order. */
export function extractInkEvidence(drawings: PdfDrawings, region: QuestionPdfRegion): InkEvidence {
    return scanInk(drawings, region, false);
}

function scanInk(drawings: PdfDrawings, region: QuestionPdfRegion, recoverCurves: boolean): InkEvidence {
    if (!region || !isSafeInkRegion(region)) {
        return { region: { page: 0, x: 0, y: 0, width: 0, height: 0 }, steps: [], truncated: false };
    }
    const { page, x, y, width, height } = region;
    const result: InkEvidence = { region: { page, x, y, width, height }, steps: [], truncated: false };
    const limited: InkEvidence = { ...result, truncated: true };
    const paths = drawings?.[page];
    if (!Array.isArray(paths) || !paths.length) return result;
    if (paths.length > MAX_PAGE_PATHS) return limited;

    let chars = 0, points = 0, visibleCount = 0, fragmentCount = 0;
    let mask: Erasures | undefined;
    let missedCurve = false;
    const strokes: Stroke[] = [];
    for (let i = paths.length - 1; i >= 0; i--) {
        const raw = paths[i];
        if (typeof raw !== "string") continue;
        chars += raw.length;
        if (raw.length > MAX_PATH_CHARS || chars > MAX_PAGE_CHARS) return limited;
        const parsed = parseStoredDrawingPath(raw);
        if (!parsed || parsed.mode === "highlighter") continue;
        points += parsed.points.length;
        if (points > MAX_PAGE_POINTS) return limited;
        const bounds = box(parsed.points);
        if (parsed.mode === "eraser") {
            const legacy = parsed.width ?? 22;
            if (legacy > 100) return limited;
            const size = parsed.eraserSize;
            const eraserWidth = size ? size.x * PAGE_WIDTH : legacy;
            const eraserHeight = size ? size.y * PAGE_HEIGHT : legacy;
            const padX = (eraserWidth / 2 + 2) / PAGE_WIDTH;
            const padY = size ? (eraserHeight / 2 + 2) / PAGE_HEIGHT : padX;
            if (bounds.right < x - padX || bounds.bottom < y - padY ||
                bounds.left > x + width + padX || bounds.top > y + height + padY) continue;
            mask ??= new Erasures();
            // Size-aware erasers follow the live straight segments. Only
            // historical paths used quadratic interpolation on replay.
            const path = size ? parsed.points : polyline(parsed.points);
            if (path.length > MAX_POINTS || !mask.add(path, eraserWidth, eraserHeight)) return limited;
            continue;
        }
        // A quadratic control point can sit outside the question without
        // the drawn curve leaving it. Never clip a crossing stroke into it.
        const outside = bounds.left < x || bounds.top < y || bounds.right > x + width || bounds.bottom > y + height;
        if (outside) {
            if (parsed.points.length < 3 || bounds.left < 0 || bounds.top < 0 || bounds.right > 1 || bounds.bottom > 1) continue;
            const inside = (p: Point) => p.x > x && p.y > y && p.x < x + width && p.y < y + height;
            if (!inside(parsed.points[0]) || !inside(parsed.points[parsed.points.length - 1])) continue;
            if (!recoverCurves) {
                missedCurve = true;
                continue;
            }
        }
        const path = polyline(parsed.points);
        if (path.length > MAX_POINTS) return limited;
        if (outside) {
            // The maximum distance to each chord is bend / (4 * n²) <= .25pt
            // in polyline(). Also leave room for the maximum pressure radius.
            const margin = .25 + (parsed.width ?? 2) * 1.45 / 2;
            const dx = margin / PAGE_WIDTH, dy = margin / PAGE_HEIGHT;
            if (path.some(p => p.x <= x + dx || p.x >= x + width - dx || p.y <= y + dy || p.y >= y + height - dy)) continue;
        }
        const pieces = mask ? mask.visible(path) : [path];
        if (!pieces) return limited;
        fragmentCount += pieces.length;
        if (fragmentCount > MAX_FRAGMENTS) return limited;
        if (!pieces.length) continue;
        const visible = pieces.length === 1 ? pieces[0] : pieces.flat();
        const simplified = pieces.map(simplify);
        for (const piece of simplified) visibleCount += piece.length;
        if (visibleCount > MAX_POINTS) return limited;
        strokes.push({
            ...box(visible),
            fragments: simplified.map(points => ({
                points, strokeNumber: i + 1,
                ...(parsed.width ? { width: Math.min(8, parsed.width) } : {}),
                ...(parsed.completedAt ? { completedAt: parsed.completedAt } : {}),
            })),
        });
    }
    // Only retry an otherwise empty crop. Preserve every existing line and
    // feedback anchor, and replay later erasures in the same order on retry.
    if (!strokes.length && missedCurve) return scanInk(drawings, region, true);
    const groups = groupLines(strokes);
    if (groups.length > MAX_STEPS) return limited;
    result.steps = groups.map(group => step(group, result.region))
        .sort((a, b) => a.firstStroke - b.firstStroke);
    result.steps.forEach((item, i) => { item.id = i + 1; });
    return result;
}
