import { subjectGuide } from "./coaching";
import type { InkDiagnosis, InkVisionInput } from "./vision.server";

type Context = Pick<InkVisionInput, "answerType" | "correctAnswer" | "subject" | "sitting">;

const answerLabel = /(?:정답(?:번호)?|답안|답|최종(?:계산)?값|최종결과|구하는값|구한값|answer)(?:은|는|이|가|인|으로|is)?[:=]?(?:선택지|선지|보기|option)?$/;
const verdict = /^(?:이|가|은|는|을|를|라는|이라는)?(?:정답|답(?:입|이|인|으)|맞(?:다|는|아|습|지)|옳|올바른|iscorrect|istherightanswer)/;

// Naming the keyed option can give away a negative question even without
// calling it correct. Keep equation and line labels, ordinals and counts.
function namesChoice(before: string, after: string) {
    if (/^(?:번(?:째)?)?(?:선택지|선지|보기)/.test(after)
        || /(?:선택지|선지|보기|option|choice)(?:번호)?[:#]?$/.test(before)) return true;
    if (!after.startsWith("번") || after.startsWith("번째")) return false;
    if (/(?:단계|조건|문항|문제|식|문단|문장|그림|줄)[:#]?$/.test(before)) return false;
    return !/^번(?:단계|조건|문항|문제|식|문단|문장|그림|줄|씩|반복|더|곱|나누|계산|시행|시도|던|뽑|읽)/.test(after);
}

// A number in a question, line label, coefficient or given condition is not
// necessarily a proposed answer. Look for an explicit verdict or assignment.
function revealsAnswer(field: string, { answerType, correctAnswer }: Context) {
    const choice = answerType === "choice";
    let text = field.replace(/[①-⑤]/g, n => n + "번").normalize("NFKC").toLowerCase()
        .replace(/[*_“”‘’"'「」【】]/g, "").replace(/번\s*번/g, "번");
    if (choice) {
        const marked = ["❶➊➀⓵", "❷➋➁⓶", "❸➌➂⓷", "❹➍➃⓸", "❺➎➄⓹"][correctAnswer - 1];
        const ordinal = ["첫(?:번)?째", "두번째|둘째", "세번째|셋째", "네번째|넷째", "다섯(?:번)?째"][correctAnswer - 1];
        text = text.replace(new RegExp("[" + marked + "]\\s*번?", "g"), correctAnswer + "번")
            .replace(/\s+번째/g, "번째")
            .replace(new RegExp("(?:" + ordinal + ")\\s*(?=보기|선지|선택지)", "g"), correctAnswer + "번");
    }
    for (const hit of text.matchAll(/\d+(?:\.\d+)?/g)) {
        if (Number(hit[0]) !== correctAnswer) continue;
        const left = text.slice(0, hit.index).trimEnd();
        const right = text.slice(hit.index + hit[0].length);
        if (/^[a-z]/.test(right) || /^\s*[-−+×÷*/^=]/.test(right)) continue;
        const before = left.replace(/\s+/g, "").replace(/[(\[]$/, "");
        const after = right.replace(/\s+/g, "").replace(/^[)\]]/, "");
        if (choice && namesChoice(before, after)) return true;
        if (/[-−÷/√^]$/.test(left)) continue;
        if (/^(?:번째?(?:문항|문제|식|조건|줄)|단계|째|까지|부터|이상|이하|미만|초과)/.test(after)) continue;
        const tail = choice ? after.replace(/^번(?:째)?(?:선택지|선지|보기)?/, "") : after;

        if (answerLabel.test(before) && (before.endsWith("인") || choice && after.startsWith("번")
            || /^(?:$|[.,!?]|이|인|입|라|야|다|였|예요|에요|가맞|가되|[을를](?:대입|검산|확인))/.test(tail))) return true;
        if (verdict.test(tail)) return true;
        if (choice) continue;
        // Distinguish a proposed solution (a = 5) from a condition (x = 5일 때).
        const assigned = /(?:^|[(,:→가-힣])[a-z](?:=|의?값(?:은|이|인))$/.test(before);
        if (assigned && !/(?:주어진|주어지는|제시된|가령|예를들어|만약)[a-z]=$/.test(before)
            && !/^(?:일때|이면|라면|에서|인경우|인조건|라고가정|라고두|[이가로]주어)/.test(after)) return true;
    }
    return false;
}

// An English plural or a sequence alone supplies no exact count. Require
// a quantity in the cited source before asking the learner for a number.
function asksForCount(text: string, explanation: string) {
    if (!/몇\s*(?:개|명|단계|차례|회|번(?!째|\s*(?:문항|문제|선지|보기|선택지)))/.test(text)) return false;
    const quantities = /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|twenty|thirty|forty|fifty|(?:six|seven|eigh|nine)(?:teen|ty)|hundred|thousand|million|once|twice|thrice|dozen)\b/i;
    return ![...explanation.matchAll(/“[^”\n]+”|"[^"\n]+"|「[^」\n]+」/g)].some(([quote]) => quantities.test(quote));
}

/** Only the generated practice fields can be copied into a student's comment. */
export function safePractice(input: Context, diagnosis: InkDiagnosis): InkDiagnosis {
    const replaceHint = revealsAnswer(diagnosis.hint, input);
    const replaceRetry = revealsAnswer(diagnosis.retry, input);
    const checkQuantity = input.subject === "english" && (diagnosis.kind === "reasoning" || diagnosis.kind === "supported");
    const countHint = checkQuantity && asksForCount(diagnosis.hint, diagnosis.explanation);
    const countRetry = checkQuantity && asksForCount(diagnosis.retry, diagnosis.explanation);
    if (!replaceHint && !replaceRetry && !countHint && !countRetry) return diagnosis;
    const guide = subjectGuide(input.subject);
    const transfer = diagnosis.kind === "transfer";
    const hint = transfer ? "풀이에 마지막으로 적은 답과 제출한 답을 비교하면 어떤 차이가 있나요?"
        : input.subject === "math" && diagnosis.stepId === 1 ? "처음 식을 세울 때 어떤 조건을 사용했나요?" : guide.check;
    const retry = transfer ? "답을 옮겨 적은 뒤 풀이의 마지막 줄과 다시 대조해 보세요." : guide.retry;
    return {
        ...diagnosis,
        hint: countHint ? "원문에서 수량을 알려 주는 표현은 무엇이고, 거기서 어디까지 알 수 있나요?"
            : replaceHint ? hint : diagnosis.hint,
        retry: countRetry ? "수량을 나타내는 말과 그 말이 꾸미는 대상을 찾아, 원문으로 확인되는 내용만 한 문장으로 써 보세요."
            : replaceRetry ? (input.sitting === "retake" ? "정답을 가리고 다시 풀어 보세요. " : "") + retry : diagnosis.retry,
    };
}
