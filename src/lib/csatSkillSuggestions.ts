import type { Question, QuestionPdfRegion } from "@/types/omr";
import type { PdfPageTextItems } from "./pdfPassageGrouping";
import type { PdfTextLocatorItem } from "./pdfQuestionDetection";

export type CsatSkillSuggestion = { questionId: number; questionNumber: number; skill: string };

type Rule = readonly [RegExp, string];
type Line = { x: number; y: number; text: string };

// These match the task a student is explicitly asked to do. Never use question
// numbers, answer keys, passage topics or vocabulary in the choices as labels.
const english: Rule[] = [
    [/^(?:다음|위|윗)글의목적으로/, "글의 목적"],
    [/^(?:다음|위|윗)글.{0,40}심경(?:의)?변화/, "심경 변화"],
    [/^(?:다음|위|윗)글.{0,15}필자가주장하는바/, "필자의 주장"],
    [/^밑줄친.{1,80}(?:의미|함축)하는바/, "함축 의미 추론"],
    [/^(?:다음|위|윗)글의요지로/, "요지 파악"],
    [/^(?:다음|위|윗)글의주제로/, "주제 파악"],
    [/^(?:다음|위|윗)글의제목으로/, "제목 추론"],
    [/^다음(?:도표|표|그래프)의내용과일치/, "도표 해석"],
    [/(?:다음글|윗글|다음안내문)의내용과일치(?:하는|하지않는)|^윗글에관한내용으로적절/, "내용 일치"],
    [/어법상(?:틀린|옳은|적절)/, "어법 판단"],
    [/문맥상(?:낱말|어휘|단어)의쓰임/, "문맥상 어휘"],
    [/^(?:다음)?빈칸에들어갈(?:말|어구|내용)/, "빈칸 추론"],
    [/전체흐름과관계없는문장/, "무관한 문장"],
    [/^주어진글.{0,20}(?:이어질글의순서|순서에맞게배열)/, "글의 순서"],
    [/주어진문장이들어가기에.{0,12}(?:곳|위치)/, "문장 삽입"],
    [/한문장으로요약.{0,25}빈칸/, "요약문 완성"],
    [/가리키는대상이나머지.{0,6}다른/, "지칭 대상"],
];

const korean: Rule[] = [
    [/내용과일치(?:하는|하지않는)/, "내용 일치"],
    [/답을찾을수있는질문/, "근거 찾기"],
    [/(?:윗글|글)에서추론한내용/, "내용 추론"],
    [/문맥상.{0,30}(?:의미|바꿔쓰기)|의미로쓰인예/, "문맥상 어휘"],
    [/(?:관점|입장|견해)(?:의|을|를|을서로|를서로)?(?:차이|비교|대조)/, "관점 대조"],
    [/(?:관점|입장|견해)에대한비판/, "관점 비판"],
    [/(?:관점|입장)에서제기할수있는비판/, "관점 적용"],
    [/모두동의할수있는진술/, "공통 견해"],
    [/공통(?:점으로|된설명으로)/, "공통점 파악"],
    [/주장을뒷받침하는근거/, "주장의 근거"],
    [/<보기>를참고하여.{1,32}감상한/, "보기 활용 감상"],
    [/(?:바탕으로|따라)<보기>.{0,20}이해한|<보기>를(?:참고하여|바탕으로).{0,20}이해한/, "보기 적용"],
    [/내용전개방식|글의전개방식/, "글의 전개 방식"],
    [/표현상(?:의)?특징/, "표현상 특징"],
    [/서술방식/, "서술 방식"],
    [/서사적기능/, "서사적 기능"],
    [/말하기방식/, "말하기 방식"],
    [/자료활용(?:에대한|방안)/, "자료 활용"],
    [/글쓰기계획/, "글쓰기 계획"],
    [/글쓰기방식/, "글쓰기 방식"],
    [/초고.{0,18}수정사항/, "초고 수정"],
    [/문장을분석한/, "문장 분석"],
    [/정보(?:제시|전달)방식/, "정보 전달 방식"],
    [/소통양상/, "의사소통 양상"],
    [/매체활용/, "매체 활용"],
];

const math: Rule[] = [
    [/등비수열/, "등비수열"],
    [/등차수열/, "등차수열"],
    [/경우의수(?:는|를구하시오)/, "경우의 수"],
    [/(?:일|할|될|나올)확률(?:은|을구하시오)/, "확률 계산"],
    [/두사건.{0,90}P[^가-힣]{1,10}[∩∪][^가-힣]{1,10}의값/, "사건의 확률"],
    [/이항분포/, "이항분포"],
    [/모평균.{0,30}신뢰구간/, "모평균의 신뢰구간"],
    [/이산확률변수.{0,16}확률분포/, "이산확률분포"],
    [/함수.{0,60}(?:극댓값|극솟값)(?:은|을구하시오)/, "함수의 극값"],
    [/함수.{0,40}(?:sin|cos|tan).{0,25}주기(?:는|를구하시오)/, "삼각함수의 주기"],
    [/함수.{0,40}(?:sin|cos).{0,60}최댓값(?:은|을구하시오)/, "삼각함수의 최댓값"],
    [/속도.{0,80}(?:움직인|이동한)거리/, "속도와 이동 거리"],
    [/접선의방정식/, "접선의 방정식"],
    [/직선.{0,22}만나는점의개수/, "교점의 개수"],
    [/입체도형의부피(?:는|를구하시오)/, "입체도형의 부피"],
    [/벡터.{0,75}성분의합/, "벡터 연산"],
    [/좌표공간.{0,65}내분하는점.{0,45}외분하는점/, "선분의 내분과 외분"],
    [/초점.{0,30}포물선|포물선.{0,30}(?:초점|준선)/, "포물선의 성질"],
    [/초점.{0,30}타원|타원.{0,30}초점/, "타원의 성질"],
    [/초점.{0,30}쌍곡선|쌍곡선.{0,30}점근선/, "쌍곡선의 성질"],
    [/(?:^|[^부])정적분[^가-힣]{0,70}(?:의값은|의값을구하시오|을구하시오)/, "정적분 계산"],
    [/함수의극한(?:값)?(?:은|을구하시오)/, "함수의 극한"],
];

function classify(subject: string, prompt: string) {
    if (!prompt) return;
    if (subject !== "수학" && !/(?:것은\?|문장은\?|고르시오\.?)$/.test(prompt)) return;
    const rules = subject === "영어" ? english : subject === "국어" ? korean : math;
    const results = new Set(rules.filter(([pattern]) => pattern.test(prompt)).map(([, skill]) => skill));
    // The limit must itself be the requested value. A lim symbol in a
    // hypothesis about another quantity (or in a sequence) is inconclusive.
    if (subject === "수학" && /함수|[xht](?:→|->)/.test(prompt) && !/수열|급수/.test(prompt)
        && /(?:^|[^a-z])lim(?:[^a-z가-힣]|[xht](?:→|->)|[fgh]\()[^가-힣]{0,55}의값(?:은\?|을구하시오)/.test(prompt)) {
        results.add("함수의 극한");
    }
    // Keep a conflicting prompt distinct from a missing local instruction.
    return results.size > 1 ? null : results.values().next().value;
}

function linesIn(region: QuestionPdfRegion, pages: Map<number, PdfTextLocatorItem[]>) {
    const { x, y, width, height } = region;
    if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0
        || x + width > 1.000001 || y + height > 1.000001) return [];
    const items = pages.get(region.page)?.filter(item => item.x >= x && item.x + (item.width ?? 0) <= x + width
        && item.y >= y && item.y <= y + height).sort((a, b) => a.y - b.y || a.x - b.x) ?? [];
    const rows: { y: number; items: PdfTextLocatorItem[] }[] = [];
    for (const item of items) {
        const row = rows.at(-1);
        // A raised exponent can sit a few points above the question number.
        if (row && item.y - row.y <= .006) row.items.push(item);
        else rows.push({ y: item.y, items: [item] });
    }
    return rows.map(row => {
        const sorted = row.items.sort((a, b) => a.x - b.x);
        // Keep circled option markers intact until after cutting off the stem.
        const text = sorted.map(i => i.str).join("").replace(/\s+/g, "").replace(/[０-９．？［］]/g, c => c.normalize("NFKC"));
        return { x: sorted[0].x, y: row.y, text };
    });
}

function promptAtMarker(q: Question, lines: Line[], subject: string) {
    const box = q.pdfRegion!, mark = q.pdfLocation;
    const first = lines.find(line => line.text.startsWith(q.number + "."));
    if (!first || first.y - box.y > .04 || first.x - box.x > .065) return;
    if (lines.some(line => line !== first && line.text.startsWith(q.number + "."))) return;
    if (mark && (mark.page !== box.page || !(Math.abs(first.x - mark.x) < .025 && Math.abs(first.y - mark.y) < .03))) return;
    const start = lines.indexOf(first);
    const limit = subject === "수학" ? 9 : 3;
    let text = "";
    for (const line of lines.slice(start, start + limit)) {
        if (line !== first && /^\d{1,3}\./.test(line.text)) return;
        if (line.y - first.y > (subject === "수학" ? .21 : .065)) break;
        const part = line === first ? line.text.slice(String(q.number).length + 1) : line.text;
        text += part.split(/[①-⑤]|\[\d점\]/)[0];
        if (text.length > 400 || /듣고|듣기|들으면서|들으시오|읽으시오|답하시오/.test(text)) return;
        const end = text.match(/\?|(?:고르시오|구하시오)\.?/);
        if (end) return text.slice(0, end.index! + end[0].length);
        if (/[①-⑤]|\[\d점\]/.test(part)) break;
    }
    // A shared English direction can place just the number before the passage.
    return subject === "영어" && /[a-z]{3}/i.test(text) && !/[가-힣]/.test(text) ? "" : undefined;
}

function direction(q: Question, pages: Map<number, PdfTextLocatorItem[]>) {
    if (q.passagePdfRegions?.length !== 1) return "";
    const r = q.passagePdfRegions[0], box = q.pdfRegion!;
    if (r.height > .08 || r.page > box.page) return "";
    if (r.page === box.page) {
        if (r.x >= .5 && box.x < .5) return "";
        if ((r.x >= .5) === (box.x >= .5) && r.y + r.height > box.y + .001) return "";
    }
    const lines = linesIn(r, pages);
    if (lines.length > 2) return "";
    const match = lines.map(l => l.text).join("").match(/^\[(\d{1,3})[~～∼–-](\d{1,3})\](.{1,90}(?:고르시오|답하시오)\.?)$/);
    if (!match) return "";
    const start = Number(match[1]), end = Number(match[2]);
    return start > 0 && start <= q.number && q.number <= end && end - start < 12 ? match[3] : "";
}

/** Return suggestions only. Applying a skill is a separate teacher decision. */
export function suggestCsatSkills(subject: string, questions: readonly Question[], pages: readonly PdfPageTextItems[]): CsatSkillSuggestion[] {
    if (!["영어", "국어", "수학"].includes(subject) || questions.length > 100 || pages.length > 100) return [];
    const byPage = new Map<number, PdfTextLocatorItem[]>();
    for (const { page, items } of pages) {
        if (byPage.has(page) || !Number.isSafeInteger(page) || page < 1) return [];
        if (items.length > 12_000 || items.some(i => typeof i.str !== "string" || i.str.length > 2048
            || ![i.x, i.y, i.width ?? 0].every(Number.isFinite) || (i.width ?? 0) < 0)
            || items.reduce((size, i) => size + i.str.length, 0) > 64_000) return [];
        byPage.set(page, items);
    }
    const suggestions: CsatSkillSuggestion[] = [];
    for (const q of questions) {
        if (q.tags?.skill?.trim() || q.contentAnalysis?.appliedTags?.skill?.trim()
            || (q.tags?.subject && q.tags.subject !== subject) || !q.pdfRegion
            || !Number.isSafeInteger(q.id) || !Number.isSafeInteger(q.number) || q.id <= 0 || q.number <= 0
            || questions.filter(other => other.id === q.id || other.number === q.number).length !== 1) continue;
        const prompt = promptAtMarker(q, linesIn(q.pdfRegion, byPage), subject);
        if (prompt === undefined) continue;
        const shared = subject === "영어" ? direction(q, byPage) : "";
        const local = classify(subject, prompt);
        if (/듣고|듣기|들으면서|들으시오/.test(shared)) continue;
        const linked = classify(subject, shared);
        if (local === null || linked === null || (linked && /[가-힣]/.test(prompt) && local !== linked)) continue;
        const skill = local ?? linked;
        if (skill) suggestions.push({ questionId: q.id, questionNumber: q.number, skill });
    }
    return suggestions;
}
