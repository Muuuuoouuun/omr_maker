import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Question } from "@/types/omr";
import { detectQuestionLocationsFromText, isBetterDetectedQuestionPlacement, type DetectedQuestionPlacement, type PdfTextLocatorItem } from "./pdfQuestionDetection";
import { detectPassageGroupsFromPdfText, selectPassageGroupsForQuestions, attachInferredPassageRegions, attachInferredPassageSources } from "./pdfPassageGrouping";
import { attachInferredQuestionPdfRegions } from "./handwritingAnalytics";

export const CSAT = {
    국어: { period: 1, count: 45, common: 34, total: 100, options: ["화법과 작문", "언어와 매체"] },
    수학: { period: 2, count: 30, common: 22, total: 100, options: ["확률과 통계", "미적분", "기하"] },
    영어: { period: 3, count: 45, common: 45, total: 100, options: [] },
    한국사: { period: 4, count: 20, common: 20, total: 50, options: [] },
};

export type CsatSelection = { subject: keyof typeof CSAT; option: number; form: "홀수" | "짝수" };
export function isCsatNumeric(number: number) {
    return (number >= 16 && number <= 22) || number === 29 || number === 30;
}

const compact = (text: string) => text.replace(/\s/g, "");
const yearOf = (text: string) => text.match(/(\d{4})학년도대학수학능력시험/)?.[1];

export function parseCsatKey(pages: string[][], selection: CsatSelection, year: string): Question[] {
    const { subject, option, form } = selection;
    const { options, common, count, total } = CSAT[subject];
    const matching = pages.filter(tokens => {
        const header = compact(tokens.slice(0, 8).join(""));
        return yearOf(header) === year && header.includes(subject + "영역정답표") && header.includes(`(${form})형`);
    });
    if (matching.length !== 1) throw new Error("문제지와 정답표의 학년도·영역·유형이 일치하는지 확인하세요.");
    const tokens = matching[0];
    const start = tokens.indexOf("1");
    const header = compact(tokens.slice(0, start).join(""));
    if (start < 0 || !header.includes(compact(options.join(""))) || (options.length && !options[option])) {
        throw new Error("정답표의 선택과목 열을 확인할 수 없습니다.");
    }
    const rows = new Map<number, Question[]>();
    for (let i = start; i < tokens.length; i += 3) {
        const number = Number(tokens[i]);
        const numeric = subject === "수학" && isCsatNumeric(number);
        const answer = numeric ? Number(tokens[i + 1]) : ["", "①", "②", "③", "④", "⑤"].indexOf(tokens[i + 1]);
        const score = Number(tokens[i + 2]);
        if (!Number.isInteger(number) || number < 1 || number > count || !Number.isInteger(answer)
            || answer < 1 || answer > 999 || ![2, 3, 4].includes(score)) throw new Error("문항 번호·정답·배점이 올바른 표가 아닙니다.");
        const group = rows.get(number) ?? [];
        group.push({ id: number, number, choices: 5, ...(numeric ? { answerType: "numeric" } : {}), answer, score });
        rows.set(number, group);
    }
    const result = Array.from({ length: count }, (_, i) => {
        const group = rows.get(i + 1);
        if (group?.length !== (i < common ? 1 : options.length)) throw new Error(`${i + 1}번 정답이 누락되었거나 중복되었습니다.`);
        return group[i < common ? 0 : option];
    });
    if (result.reduce((sum, q) => sum + q.score!, 0) !== total) throw new Error("정답표의 배점 합계가 맞지 않습니다.");
    return result;
}

export function csatPageMatches(items: PdfTextLocatorItem[], { subject, form, option }: CsatSelection) {
    const header = compact(items.filter(item => item.y < 0.2).map(item => item.str).join(""));
    if (!header.includes(form + "형")) return false;
    const options = CSAT[subject].options;
    const found = options.findIndex(label => header.includes(`(${compact(label)})`));
    return found === -1 || found === option;
}

export async function pdfTextItems(pdf: PDFDocumentProxy, index: number): Promise<PdfTextLocatorItem[]> {
    const page = await pdf.getPage(index);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    return content.items.flatMap(item => {
        if (!("str" in item) || !item.str.trim()) return [];
        const [x, y] = viewport.convertToViewportPoint?.(item.transform[4], item.transform[5])
            ?? [item.transform[4], viewport.height - item.transform[5]];
        if (!Number.isFinite(x) || !Number.isFinite(y)) return [];
        return [{ str: item.str.trim(), x: x / viewport.width, y: y / viewport.height,
            width: item.width / viewport.width, height: item.height / viewport.height }];
    });
}

/** Work only on a complete, unambiguous paper. Never mix answer keys across variants. */
export async function prepareCsatImport(pdf: PDFDocumentProxy, key: PDFDocumentProxy | string[][] | null, selection: CsatSelection) {
    const { subject, option, form } = selection;
    const { period, count, total, options } = CSAT[subject];
    if (pdf.numPages > 100 || (key && (Array.isArray(key) ? key.length : key.numPages) > 10)) throw new Error("영역별 문제지와 정답표를 사용하세요.");
    const indices: number[] = [];
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
        const items = await pdfTextItems(pdf, i);
        if (!csatPageMatches(items, selection)) continue;
        indices.push(i - 1);
        pages.push({ page: indices.length, items });
    }
    const first = compact(pages[0]?.items.map(item => item.str).join("") ?? "");
    const year = yearOf(first);
    if (!year || !first.includes(`제${period}교시`) || (subject === "한국사" && !first.includes("한국사영역"))) {
        throw new Error("유형과 영역을 확인하세요. 텍스트가 있는 수능 원본 문제지가 필요합니다.");
    }
    const tokens: string[][] = Array.isArray(key) ? key : [];
    if (key && !Array.isArray(key)) for (let i = 1; i <= key.numPages; i++) tokens.push((await pdfTextItems(key, i)).map(t => t.str));
    const questions: Question[] = key ? parseCsatKey(tokens, selection, year) : Array.from({ length: count }, (_, i) => ({
        id: i + 1, number: i + 1, choices: 5,
        ...(subject === "수학" && isCsatNumeric(i + 1) ? { answerType: "numeric" as const } : {}),
    }));
    const expected = new Set(questions.map(q => q.number));
    const title = [year + "학년도 수능", subject, options[option], form + "형"].filter(Boolean).join(" ");
    const best = new Map<number, DetectedQuestionPlacement>();
    for (const { page, items } of pages) {
        for (const [number, location] of detectQuestionLocationsFromText(items, expected)) {
            const previous = best.get(number);
            if (previous && Math.abs(previous.location.x - location.x) < 0.003 && Math.abs(previous.location.score - location.score) <= 4) {
                throw new Error(`${number}번이 여러 페이지에 있습니다. PDF 범위를 직접 지정하세요.`);
            }
            if (isBetterDetectedQuestionPlacement({ page, location }, previous)) best.set(number, { page, location });
        }
    }
    let lastPage = 0;
    for (const q of questions) {
        const match = best.get(q.number);
        if (!match) continue;
        if (match.page < lastPage) throw new Error(`${q.number}번 문항 순서를 직접 확인하세요.`);
        lastPage = match.page;
        q.pdfLocation = { page: match.page, x: match.location.x, y: match.location.y };
        q.tags = { subject };
    }
    const missing = questions.filter(q => !q.pdfLocation);
    if (missing.length) throw new Error(`위치를 찾지 못한 문항 ${missing.map(q => q.number).join(", ")}번. 기존 PDF 위치 매칭에서 직접 보정하세요.`);
    const groups = selectPassageGroupsForQuestions(detectPassageGroupsFromPdfText(pages, expected), questions);
    const grouped = attachInferredPassageRegions(attachInferredPassageSources(questions, groups), groups);
    const matched = attachInferredQuestionPdfRegions(grouped, { textPages: pages, passageGroups: groups });
    const bytes = await pdf.extractPages([{ document: null, includePages: indices }]);
    if (!bytes?.length) throw new Error("선택한 페이지를 분리하지 못했습니다.");
    const file = new File([new Uint8Array(bytes)], title + ".pdf", { type: "application/pdf" });
    return { file, title, total, questions: matched, pageCount: indices.length };
}
