import type { QuestionResult } from "@/types/omr";
import { inkSubject, type InkSubject } from "./coaching";

type SubjectMetadata = Partial<Pick<QuestionResult, "subject" | "label" | "unit" | "examTitle">>;

function namedSubject(text: string): InkSubject {
    const course = /^(?:공통|기본)\s*(수학|국어|영어)\s*[12]?$/.exec(text.normalize("NFKC").trim());
    return inkSubject(course?.[1] ?? text);
}

// Split only at word boundaries or familiar exam-title markers. A substring
// match would also see 수학 in 대학수학능력시험 and 국어 in 중국어.
function subjectWords(text: string): string[] {
    return text.normalize("NFKC")
        .replace(/(?:대학\s*)?수학\s*능력\s*시험|학년도|수능|모의고사|모의평가|전국연합학력평가|홀수형|짝수형/g, " ")
        .replace(/확률\s*과\s*통계|화법\s*과\s*작문|언어\s*와\s*매체/g, word => word.replace(/\s/g, ""))
        .split(/[^\p{L}]+/u);
}

/** Use frozen grading metadata only. The student detail carries the title on
 * the attempt instead of its rows. Never return any of the free-form text. */
export function resolveInkSubject(row: SubjectMetadata, examTitle?: string): InkSubject {
    if (row.subject !== undefined) {
        if (typeof row.subject !== "string" || row.subject.length > 80) return "other";
        // Preserve explicit unsupported subjects (e.g. 한국사) even on a mixed paper.
        if (row.subject.trim()) return namedSubject(row.subject);
    }

    let match: InkSubject = "other";
    for (const text of [row.label, row.unit, row.examTitle || examTitle]) {
        if (typeof text !== "string" || text.length > 256) continue;
        for (const word of subjectWords(text)) {
            if (/^(?:한국사|사회|과학|사회탐구|과학탐구|물리학?|화학|생명과학|지구과학|외국어|중국어|일본어)(?:영역|I{1,2})?$/.test(word)) {
                return "other";
            }
            const subject = namedSubject(word);
            if (subject === "other") continue;
            if (match !== "other" && match !== subject) return "other";
            match = subject;
        }
    }
    return match;
}
