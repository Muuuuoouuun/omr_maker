import { useEffect, useState } from "react";
import type { AnswerDetection } from "@/services/answerParser";

export function describeAnswerKey(result: AnswerDetection) {
    if (result.variants.length) {
        const { selection, answers } = result.variants[0];
        return `수능 ${selection.subject} · ${answers.length}문항 · ${result.variants.length}개 유형`;
    }
    if (!result.answers.length) return "정답을 찾지 못했습니다. 스캔본은 AI 인식을 이용하세요.";
    const total = result.answers.every(row => row.score) ? result.answers.reduce((sum, row) => sum + row.score!, 0) : null;
    return `정답 ${result.answers.length}개 감지${total ? ` · 총 ${total}점` : ""}`;
}

export function useAnswerKeyDetection(file: File | null) {
    const [state, setState] = useState<{ file: File; text: string } | null>(null);
    useEffect(() => {
        if (!file) return;
        let active = true;
        void import("@/services/answerParser")
            .then(({ parseAnswerKeyPdf }) => parseAnswerKeyPdf(file, "detect"))
            .then(result => {
                if (active) setState({ file, text: describeAnswerKey(result) });
            }, () => {
                if (active) setState({ file, text: "자동 감지 실패 · 정답 인식에서 다시 확인하세요." });
            });
        return () => { active = false; };
    }, [file]);
    return state?.file === file ? state.text : "정답과 배점 확인 중…";
}
