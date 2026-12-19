import { describe, expect, it } from "vitest";
import type { Attempt, Exam } from "@/types/omr";
import { buildQuestionResults } from "../questionResultBuilder";
import { attemptFromStudentAttemptRecord, studentAttemptRecordFromAttempt } from "../studentAttemptHistoryContract";
import { subjectGuide } from "./coaching";
import { resolveInkSubject } from "./resolveSubject";

describe("subject resolution from frozen question metadata", () => {
    it("honors explicit tags, including unsupported subjects on mixed papers", () => {
        const mixed = { examTitle: "국어·영어·수학 종합", unit: "독서" };
        expect(resolveInkSubject({ ...mixed, subject: " 수학 Ⅱ " })).toBe("math");
        expect(resolveInkSubject({ ...mixed, subject: "영어영역" })).toBe("english");
        expect(resolveInkSubject({ ...mixed, subject: "국어" })).toBe("korean");
        expect(resolveInkSubject({ ...mixed, subject: "공통국어 ２" })).toBe("korean");
        expect(resolveInkSubject({ ...mixed, subject: "기본 수학1" })).toBe("math");
        expect(resolveInkSubject({ subject: "한국사", label: "문학" })).toBe("other");
        expect(resolveInkSubject({ subject: "영어 " + "가".repeat(80), label: "영어" })).toBe("other");
    });

    it.each([
        ["2026학년도 대학수학능력시험 국어 영역 홀수형", "korean"],
        ["2027학년도수능영어영역짝수형.pdf", "english"],
        ["고3_6월_모의평가_수학Ⅱ_재시험", "math"],
        ["고1 공통수학1 중간고사", "math"],
        ["고3영어 모의고사", "english"],
        ["[3교시] ENGLISH — Final", "english"],
        ["확률과 통계 기말고사", "math"],
        ["국어 / 영어", "other"],
        ["수학·물리학Ⅰ", "other"],
        ["2027학년도 대학 수학 능력 시험", "other"],
        ["수학여행·중국어·외국어·영문학", "other"],
        ["영어학원 기말고사", "other"],
        ["기말고사 OMR", "other"],
    ])("uses whole subject names from %s", (examTitle, subject) => {
        expect(resolveInkSubject({ examTitle })).toBe(subject);
        expect(resolveInkSubject({}, examTitle)).toBe(subject);
    });

    it("requires unambiguous evidence and returns only the enum", () => {
        expect(resolveInkSubject({ label: "선택 | 화법과 작문" })).toBe("korean");
        expect(resolveInkSubject({ subject: " ", unit: "미적분" })).toBe("math");
        expect(resolveInkSubject({ unit: "언어와 매체", label: "문학" })).toBe("korean");
        expect(resolveInkSubject({ label: "수학", unit: "영어" })).toBe("other");
        expect(resolveInkSubject({ examTitle: "영어", unit: "독서" })).toBe("other");
        expect(resolveInkSubject({ examTitle: "수학" }, "영어")).toBe("math");
        expect(resolveInkSubject({ examTitle: "민감한 정보 ".repeat(60) + "국어" })).toBe("other");
        const row = { label: "지문 2", concept: "국어", source: "영어", studentName: "수학", answerType: "numeric" };
        expect(resolveInkSubject(row)).toBe("other");
    });

    it.each([false, true])("agrees across teacher evidence and owner detail (retake = %s)", retake => {
        const time = "2026-06-01T00:00:00Z";
        const exam: Exam = {
            id: "test", title: "바뀐 제목 수학", createdAt: time,
            questions: [
                { id: 1, number: 1, answer: 2, tags: { subject: "국어" } },
                { id: 2, number: 2, answer: 3 },
                { id: 3, number: 3, answer: 4 },
            ],
        };
        const attempt: Attempt = {
            id: "a", examId: exam.id, examTitle: "영어 6월 모의평가", studentId: "s", studentName: "학생",
            identityType: "registered", status: "completed", score: 0, totalScore: 100,
            answers: { 1: 1, 2: 1 }, startedAt: time, finishedAt: time,
            retake: retake ? { sourceAttemptId: "original", questionIds: [1, 2], mode: "custom", createdAt: time } : undefined,
        };
        attempt.questionResults = buildQuestionResults(exam, attempt);
        const owner = studentAttemptRecordFromAttempt(attempt, { includeCanonicalEvidence: true })!;
        const restored = attemptFromStudentAttemptRecord(owner);
        for (const [index, expected] of ["korean", "english"].entries()) {
            expect(resolveInkSubject(attempt.questionResults[index])).toBe(expected);
            expect(resolveInkSubject(owner.questionResults[index], owner.examTitle)).toBe(expected);
            expect(subjectGuide(resolveInkSubject(restored.questionResults![index]))).toEqual(subjectGuide(expected));
        }
    });
});
