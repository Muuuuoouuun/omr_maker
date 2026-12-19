import { subjectGuide } from "./coaching";
import type { InkDiagnosis, InkVisionInput } from "./vision.server";

type Context = Pick<InkVisionInput, "answerType" | "correctAnswer" | "subject" | "sitting">;

const answerLabel = /(?:정답(?:번호)?|답안|답|최종(?:계산)?값|최종결과|구하는값|구한값|answer)(?:은|는|이|가|인|으로|is)?[:=]?(?:선택지|선지|보기|option)?$/;
const verdict = /^(?:이|가|은|는|을|를|라는|이라는)?(?:정답|답(?:입|이|인|으)|맞(?:다|는|아|습|지)|옳|올바른|iscorrect|istherightanswer)/;

// A number in a question, line label, coefficient or given condition is not
// necessarily a proposed answer. Look for an explicit verdict or assignment.
function revealsAnswer(field: string, { answerType, correctAnswer }: Context) {
    const choice = answerType === "choice";
    let text = field.replace(/[①-⑤]/g, n => n + "번").normalize("NFKC").toLowerCase()
        .replace(/[*_“”‘’"'「」【】]/g, "").replace(/번\s*번/g, "번");
    if (choice) {
        const ordinal = ["첫", "두", "세", "네", "다섯"][correctAnswer - 1];
        text = text.replace(new RegExp(ordinal + "\\s*번째\\s*(?:보기|선지|선택지)", "g"), correctAnswer + "번");
    }
    for (const hit of text.matchAll(/\d+(?:\.\d+)?/g)) {
        if (Number(hit[0]) !== correctAnswer) continue;
        const left = text.slice(0, hit.index).trimEnd();
        const right = text.slice(hit.index + hit[0].length);
        if (/[-−÷/√^]$/.test(left) || /^[a-z]/.test(right) || /^\s*[-−+×÷*/^=]/.test(right)) continue;
        const before = left.replace(/\s+/g, "").replace(/[(\[]$/, "");
        const after = right.replace(/\s+/g, "").replace(/^[)\]]/, "");
        if (/^(?:번째?(?:문항|문제|식|조건|줄)|단계|째|까지|부터|이상|이하|미만|초과)/.test(after)) continue;
        const tail = choice ? after.replace(/^번(?:째)?(?:선택지|선지|보기)?/, "") : after;

        if (answerLabel.test(before) && (before.endsWith("인") || choice && after.startsWith("번")
            || /^(?:$|[.,!?]|이|인|입|라|야|다|였|예요|에요|가맞|가되|[을를](?:대입|검산|확인))/.test(tail))) return true;
        if (verdict.test(tail)) return true;
        if (choice) {
            if ((after.startsWith("번") || /(?:선지|선택지|보기|option|choice)$/.test(before))
                && (/^(?:을|를)?(?:다시)?(?:골라|고르|선택하|선택해|택하|택해|찍으)/.test(tail)
                    || /(?:choose|select|pick)(?:option|choice)?$/.test(before))) return true;
            continue;
        }
        // Distinguish a proposed solution (a = 5) from a condition (x = 5일 때).
        const assigned = /(?:^|[(,:→가-힣])[a-z](?:=|의?값(?:은|이|인))$/.test(before);
        if (assigned && !/(?:주어진|주어지는|제시된|가령|예를들어|만약)[a-z]=$/.test(before)
            && !/^(?:일때|이면|라면|에서|인경우|인조건|라고가정|라고두|[이가로]주어)/.test(after)) return true;
    }
    return false;
}

/** Only the generated practice fields can be copied into a student's comment. */
export function safePractice(input: Context, diagnosis: InkDiagnosis): InkDiagnosis {
    const replaceHint = revealsAnswer(diagnosis.hint, input);
    const replaceRetry = revealsAnswer(diagnosis.retry, input);
    if (!replaceHint && !replaceRetry) return diagnosis;
    const guide = subjectGuide(input.subject);
    const transfer = diagnosis.kind === "transfer";
    const hint = transfer ? "풀이에 마지막으로 적은 답과 제출한 답을 비교하면 어떤 차이가 있나요?"
        : input.subject === "math" && diagnosis.stepId === 1 ? "처음 식을 세울 때 어떤 조건을 사용했나요?" : guide.check;
    const retry = transfer ? "답을 옮겨 적은 뒤 풀이의 마지막 줄과 다시 대조해 보세요." : guide.retry;
    return {
        ...diagnosis,
        hint: replaceHint ? hint : diagnosis.hint,
        retry: replaceRetry ? (input.sitting === "retake" ? "정답을 가리고 다시 풀어 보세요. " : "") + retry : diagnosis.retry,
    };
}
