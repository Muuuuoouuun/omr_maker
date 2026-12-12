import { normalizeAnswerValue, parseQuestionNumber } from "@/lib/answerRecognitionTokens";
export { normalizeAnswerValue } from "@/lib/answerRecognitionTokens";
// Answer parsing utility using PDF text extraction and Gemini AI for OCR
import { analyzeAnswerImages } from '@/app/actions/analyzeKey';
import { safeAiAnswerErrorMessage, safeAiAnswerLogMeta } from '@/lib/aiAnswerSafety';
import type { AiAnswerModelRoutingOptions } from '@/lib/aiAnswerModelRouting';
import { CSAT, parseCsatKey, type CsatSelection } from "@/lib/csatImport";
import { loadPdfJs, PDF_CMAP_OPTIONS } from '@/lib/pdfjsRuntime';

export interface ParsedAnswer {
    questionNum: number;
    answerType?: "numeric" | "choice";
    answer: number; // 1=A, 2=B...
    score?: number; // Optional point value if detected
    confidence: number; // 0-1
    rawText: string;
}

const MAX_ANSWER_PDF_BYTES = 50 * 1024 * 1024;
const TEXT_PAGE_CONCURRENCY = 4;
const IMAGE_PAGE_CONCURRENCY = 2;

function assertUsableAnswerPdf(file: File): void {
    const hasPdfExtension = file.name.toLowerCase().endsWith(".pdf");
    const hasPdfMimeType = file.type.toLowerCase() === "application/pdf";
    if (!hasPdfExtension && !hasPdfMimeType) {
        throw new Error("PDF 형식의 답지를 선택해주세요.");
    }
    if (file.size <= 0) {
        throw new Error("빈 답지 파일은 인식할 수 없습니다.");
    }
    if (file.size > MAX_ANSWER_PDF_BYTES) {
        throw new Error("답지 PDF는 50MB 이하 파일만 인식할 수 있습니다.");
    }
}

async function mapInBatches<T, R>(
    values: T[],
    concurrency: number,
    mapper: (value: T) => Promise<R>,
): Promise<R[]> {
    const results: R[] = [];
    for (let index = 0; index < values.length; index += concurrency) {
        const batch = values.slice(index, index + concurrency);
        results.push(...await Promise.all(batch.map(mapper)));
    }
    return results;
}

function safePageFailureMeta(error: unknown, pageNumber: number) {
    return {
        pageNumber,
        errorName: error instanceof Error ? error.name : typeof error,
    };
}

export interface AnswerVariant {
    label: string;
    answers: ParsedAnswer[];
    selection: CsatSelection;
}

export interface AnswerDetection {
    answers: ParsedAnswer[];
    variants: AnswerVariant[];
    csatTokens?: string[][];
}

// Share the in-flight read as well as the finished result across the upload
// banner, review dialog and booklet splitter. A replacement File gets a new key.
const detections = new WeakMap<File, Promise<AnswerDetection>>();

export function parseAnswerKeyPdf(file: File, mode: "detect"): Promise<AnswerDetection>;
export function parseAnswerKeyPdf(file: File): Promise<ParsedAnswer[]>;
export async function parseAnswerKeyPdf(file: File, mode?: "detect") {
    assertUsableAnswerPdf(file);
    let pending = detections.get(file);
    if (!pending) {
        pending = detectAnswerKey(file).catch(error => {
            detections.delete(file);
            throw error;
        });
        detections.set(file, pending);
    }
    const result = await pending;
    if (mode === "detect") return result;
    if (result.variants.length > 1) throw new Error("문제지 유형과 선택과목을 선택하세요.");
    return (result.variants[0]?.answers ?? result.answers).map(answer => ({ ...answer }));
}

export function csatAnswerVariants(pages: string[][]): AnswerVariant[] | null {
    const variants: AnswerVariant[] = [];
    for (const tokens of pages) {
        const header = tokens.slice(0, 8).join("").replace(/\s/g, "");
        if (!header.includes("대학수학능력시험") || !header.includes("정답표")) continue;
        const match = header.match(/(\d{4})학년도대학수학능력시험(국어|수학|영어|한국사)영역정답표\((홀수|짝수)\)형/);
        if (!match) throw new Error("수능 정답표의 학년도·영역·유형을 확인해주세요.");
        const [, year, area, type] = match;
        const subject = area as CsatSelection["subject"];
        const form = type as CsatSelection["form"];
        const { options } = CSAT[subject];
        for (let option = 0; option < Math.max(1, options.length); option++) {
            const selection = { subject, form, option };
            const questions = parseCsatKey(pages, selection, year);
            const label = [year + "학년도 수능", subject, options[option], form + "형"].filter(Boolean).join(" ");
            variants.push({ label, selection, answers: questions.map(q => ({
                questionNum: q.number, answer: q.answer!, answerType: q.answerType ?? "choice",
                score: q.score, confidence: 1, rawText: label,
            })) });
        }
    }
    return variants.length ? variants : null;
}

async function detectAnswerKey(file: File): Promise<AnswerDetection> {
    const [pdfjs, data] = await Promise.all([loadPdfJs(), file.arrayBuffer()]);
    const task = pdfjs.getDocument({ ...PDF_CMAP_OPTIONS, data });
    try {
        const pdf = await task.promise;
        const pages = await mapInBatches(Array.from({ length: pdf.numPages }, (_, i) => i + 1),
            TEXT_PAGE_CONCURRENCY, async pageNumber => {
                const page = await pdf.getPage(pageNumber);
                try {
                    const content = await page.getTextContent();
                    const items = content.items.flatMap(item => "str" in item && item.str.trim() ? [{
                        str: item.str.trim(), x: item.transform[4], y: item.transform[5],
                    }] : []);
                    // The original token order retains multi-column KICE headers.
                    const tokens = items.map(item => item.str);
                    if (tokens.slice(0, 8).join("").replace(/\s/g, "").includes("대학수학능력시험")) {
                        return { tokens, text: tokens.join(" ") };
                    }
                    items.sort((a, b) => Math.abs(a.y - b.y) > 5 ? b.y - a.y : a.x - b.x);
                    return { tokens, text: items.map(item => item.str).join(" ") };
                } finally {
                    page.cleanup();
                }
            });
        const tokens = pages.map(page => page.tokens);
        const variants = csatAnswerVariants(tokens);
        if (variants) return { variants, csatTokens: tokens, answers: [] };
        const answers = new Map<number, ParsedAnswer>();
        for (const { text } of pages) {
            for (const item of extractAnswersFromText(text)) {
                const previous = answers.get(item.questionNum);
                if (previous && (previous.answer !== item.answer || previous.score !== item.score)) {
                    throw new Error(`${item.questionNum}번의 정답 또는 배점이 페이지마다 다릅니다. 한 유형만 올려주세요.`);
                }
                answers.set(item.questionNum, item);
            }
        }
        return { variants: [], answers: [...answers.values()].sort((a, b) => a.questionNum - b.questionNum) };
    } finally {
        await task.destroy().catch(error => console.warn("Answer PDF cleanup failed", safePageFailureMeta(error, 0)));
    }
}

function addCandidate(
    candidates: Map<number, ParsedAnswer>,
    questionNum: number,
    answer: number | null,
    confidence: number,
    rawText: string,
    score?: number,
) {
    if (!questionNum || !answer) return;
    const candidate: ParsedAnswer = {
        questionNum,
        answer,
        score,
        confidence,
        rawText: rawText.trim(),
    };
    const previous = candidates.get(questionNum);
    if (!previous || candidate.confidence > previous.confidence) {
        candidates.set(questionNum, candidate);
    }
}

const HORIZONTAL_ANSWER_TABLE_PATTERN = new RegExp(
    String.raw`(?:문항\s*번호|문항|번호)\s*[:：]?\s*([0-9번\s,|/·]+?)\s*(?:정답|답)\s*[:：]?\s*([\s\S]*?)(?=(?:문항\s*번호|문항|번호)\s*[:：]?\s*\d|\s+\d{1,3}[.)]\s+(?=\S)|$)`,
    "g",
);

function answerTokensFromTable(value: string): (number | null)[] {
    const [answerRow] = value.split(/배점|점수|해설/, 1);
    const cells = answerRow.trim().replace(/\s+번/g, "번").split(/[\s,|/·]+/).filter(Boolean);
    return cells.flatMap(cell => {
        // PDF text runs can collapse adjacent circled or lettered choices.
        if (/^[①-⑤A-E가나다라마ㄱㄴㄷㄹㅁ]{2,}$/i.test(cell)) return [...cell].map(normalizeAnswerValue);
        return [normalizeAnswerValue(cell)];
    });
}

/**
 * Korean answer keys frequently use a transposed table such as:
 * "문항 1 2 3 / 정답 ③ ④ ⑤". Generic adjacent-token parsing cannot
 * safely understand that layout and can turn the question-number row into
 * fake answers, so table spans are recognized (and removed) first.
 */
function extractHorizontalAnswerTables(text: string, candidates: Map<number, ParsedAnswer>): string {
    const consumedRanges: Array<{ start: number; end: number }> = [];
    HORIZONTAL_ANSWER_TABLE_PATTERN.lastIndex = 0;

    let match: RegExpExecArray | null;
    while ((match = HORIZONTAL_ANSWER_TABLE_PATTERN.exec(text)) !== null) {
        const questionNumbers = (match[1].match(/\d+/g) || []).map(Number);
        const answers = answerTokensFromTable(match[2]);

        if (questionNumbers.length < 2) continue;
        consumedRanges.push({ start: match.index, end: match.index + match[0].length });

        // A shifted/missing cell is more dangerous than returning no result:
        // require exact column alignment and let the teacher use AI/manual review.
        if (questionNumbers.length !== answers.length || answers.some(answer => answer === null)
            || questionNumbers.some(number => number < 1 || number > 999)
            || new Set(questionNumbers).size !== questionNumbers.length) continue;

        const scoreText = match[2].split(/배점|점수/)[1]?.split(/해설/)[0];
        const scores = scoreText?.replace(/^\s*[:：]/, "").trim().split(/[\s,|/·]+/).map(cell => Number(cell.replace(/점$/, "")));
        const alignedScores = scores?.length === questionNumbers.length
            && scores.every(score => Number.isFinite(score) && score > 0 && score <= 100);
        questionNumbers.forEach((questionNum, index) => {
            addCandidate(candidates, questionNum, answers[index], 0.98, match?.[0] || "", alignedScores ? scores[index] : undefined);
        });
    }

    if (consumedRanges.length === 0) return text;

    // RegExp match indices use UTF-16 code units, so split the same way.
    const chars = text.split("");
    for (const range of consumedRanges) {
        for (let index = range.start; index < range.end; index++) chars[index] = " ";
    }
    return chars.join("");
}

/** Only consume a vertical table if the printed header and all triples align. */
function verticalAnswerTable(text: string): ParsedAnswer[] | null {
    const header = /(?:(?:문항\s*번호|문항|번호)\s+(?:정\s*답|답)\s+(?:배\s*점|점수)\s+)+/;
    const match = header.exec(text);
    if (!match) return null;
    const cells = text.slice(match.index + match[0].length).split(/해설|풀이/)[0].trim().split(/[\s,|/·]+/);
    if (cells.length % 3) return [];
    const rows = new Map<number, ParsedAnswer>();
    for (let i = 0; i < cells.length; i += 3) {
        const questionNum = parseQuestionNumber(cells[i]);
        const answer = normalizeAnswerValue(cells[i + 1]);
        const points = cells[i + 2].replace(/점$/, "");
        const score = Number(points);
        if (!questionNum || !answer || rows.has(questionNum) || !/^\d+(?:\.\d{1,2})?$/.test(points)
            || score <= 0 || score > 100) return [];
        addCandidate(rows, questionNum, answer, 0.98, cells.slice(i, i + 3).join(" "), score);
    }
    return [...rows.values()].sort((a, b) => a.questionNum - b.questionNum);
}

export function extractAnswersFromText(text: string): ParsedAnswer[] {
    const candidates = new Map<number, ParsedAnswer>();
    const normalizedText = text.replace(/[！-～]/g, char => char.normalize("NFKC"));
    const table = verticalAnswerTable(normalizedText);
    if (table) return table;
    const residualText = extractHorizontalAnswerTables(normalizedText, candidates);
    // The digit alternative is guarded with a negative lookahead so a decimal
    // fragment ("2.5점" → "5") or a two-digit run is not read as an answer.
    const answerToken = String.raw`((?:[A-Ea-e①-⑤가나다라마ㄱㄴㄷㄹㅁ]|[1-5])(?![.점%])(?:\s*번)?)(?![A-Za-z가-힣0-9])`;

    const patterns: Array<{ regex: RegExp; confidence: number }> = [
        {
            regex: new RegExp(String.raw`(?:^|[^\d])(\d{1,3})\s*번\s*[\.\)\]\:：\-]?\s*${answerToken}`, "g"),
            confidence: 0.93,
        },
        {
            // (?!\d*\.\d) rejects a question number that is really the integer part
            // of a decimal score ("각 2.5점", "배점 1.5") whose "." is the separator.
            regex: new RegExp(String.raw`(?:^|[^\d])(\d{1,3})(?!\d*\.\d)\s*[\.\)\]\:：\-]\s*${answerToken}`, "g"),
            confidence: 0.95,
        },
        {
            regex: new RegExp(String.raw`(?:^|[^\d])(\d{1,3})\s*(?:번|문항)?\s*정답\s*[:：]?\s*${answerToken}`, "g"),
            confidence: 0.86,
        },
        {
            regex: new RegExp(String.raw`(?:^|[^\d])(\d{1,3})\s+${answerToken}(?=\s|$)`, "g"),
            confidence: 0.7,
        },
    ];

    for (const { regex, confidence } of patterns) {
        let match: RegExpExecArray | null;
        while ((match = regex.exec(residualText)) !== null) {
            addCandidate(
                candidates,
                Number(match[1]),
                normalizeAnswerValue(match[2]),
                confidence,
                match[0],
            );
        }
    }

    return [...candidates.values()].sort((a, b) => a.questionNum - b.questionNum);
}

export function normalizeGeminiAnswerRows(rows: unknown[]): ParsedAnswer[] {
    const candidates = new Map<number, ParsedAnswer>();

    for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const item = row as Record<string, unknown>;
        const questionNum = parseQuestionNumber(
            item.questionNum ?? item.question ?? item.number ?? item.id ?? item.no ?? item.q,
        );
        const answer = normalizeAnswerValue(
            item.answer ?? item.correctAnswer ?? item.correct ?? item.value ?? item.val ?? item.choice,
        );
        const rawScore = item.score ?? item.points ?? item.point;
        const score = typeof rawScore === "number" || (typeof rawScore === "string" && /^\d+(?:\.\d+)?$/.test(rawScore.trim()))
            ? Number(rawScore) : undefined;
        const confidence = typeof item.confidence === "number" && item.confidence >= 0 && item.confidence <= 1
            ? item.confidence
            : 0.95;

        addCandidate(
            candidates,
            questionNum || 0,
            answer,
            confidence,
            JSON.stringify(item),
            typeof score === "number" && Number.isFinite(score) && score >= 0 ? score : undefined,
        );
    }

    return [...candidates.values()].sort((a, b) => a.questionNum - b.questionNum);
}

export async function parseAnswerKeyWithGemini(
    file: File,
    geminiApiKey?: string,
    options: AiAnswerModelRoutingOptions = {},
): Promise<ParsedAnswer[]> {
    assertUsableAnswerPdf(file);
    const pdfjsLib = await loadPdfJs();
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

    // Answer keys are often split by subject. Keep the request bounded while
    // covering the same eight-image ceiling enforced by the server action.
    const maxPages = Math.min(pdf.numPages, 8);
    const maxTotalBase64Chars = 8_800_000;
    const maxSingleBase64Chars = 4_800_000;
    const images: string[] = [];

    try {
        const pageNumbers = Array.from({ length: maxPages }, (_, index) => index + 1);
        const renderedPages = await mapInBatches(pageNumbers, IMAGE_PAGE_CONCURRENCY, async pageNumber => {
            let page: Awaited<ReturnType<typeof pdf.getPage>> | null = null;
            const canvas = document.createElement('canvas');
            try {
                page = await pdf.getPage(pageNumber);
                const viewport = page.getViewport({
                    scale: options.recognitionMode === "rerecognition" ? 1.75 : 1.5,
                });
                const context = canvas.getContext('2d');
                canvas.height = Math.ceil(viewport.height);
                canvas.width = Math.ceil(viewport.width);

                if (!context) throw new Error("canvas_context_unavailable");

                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                await page.render({ canvasContext: context, viewport } as any).promise;
                let image = canvas.toDataURL('image/jpeg', 0.72);
                let base64Chars = image.slice(image.indexOf(",") + 1).length;
                if (base64Chars > maxSingleBase64Chars) {
                    image = canvas.toDataURL('image/jpeg', 0.52);
                    base64Chars = image.slice(image.indexOf(",") + 1).length;
                }
                return { image, base64Chars };
            } catch (error: unknown) {
                console.warn("Answer PDF image page skipped", safePageFailureMeta(error, pageNumber));
                return null;
            } finally {
                page?.cleanup();
                canvas.width = 0;
                canvas.height = 0;
            }
        });

        let totalBase64Chars = 0;
        for (const rendered of renderedPages) {
            if (!rendered || rendered.base64Chars > maxSingleBase64Chars) continue;
            if (totalBase64Chars + rendered.base64Chars > maxTotalBase64Chars) break;
            images.push(rendered.image);
            totalBase64Chars += rendered.base64Chars;
        }
    } finally {
        try {
            await pdf.loadingTask.destroy();
        } catch (error: unknown) {
            console.warn("Answer PDF cleanup failed", safePageFailureMeta(error, 0));
        }
    }

    if (images.length === 0) throw new Error("정답 PDF 이미지를 준비하지 못했습니다.");

    const aiResults = await analyzeAnswerImages(images, geminiApiKey, options).catch((e: unknown) => {
        console.warn("AI answer parsing failed", safeAiAnswerLogMeta(e, {
            pageCount: images.length,
        }));
        return { error: safeAiAnswerErrorMessage(e) };
    });
    if (!Array.isArray(aiResults)) throw new Error(aiResults.error);
    return normalizeGeminiAnswerRows(aiResults);
}
