/** Unapplied teacher text stays in the open attempt only. No browser storage. */
export interface PendingInkNote {
    questionId: number;
    questionNumber: number;
    stepId: number;
    evidenceId: string;
    text: string;
}

export function sameLocation(a: PendingInkNote, b: Omit<PendingInkNote, "text">) {
    return a.questionId === b.questionId && a.questionNumber === b.questionNumber
        && a.stepId === b.stepId && a.evidenceId === b.evidenceId;
}

export function editInkNote(notes: PendingInkNote[], target: Omit<PendingInkNote, "text">, text?: string) {
    const others = notes.filter(note => !sameLocation(note, target));
    return text === undefined ? others : [...others, { ...target, text }];
}
