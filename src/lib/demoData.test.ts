import { describe, expect, it } from "vitest";
import { buildClassExamWeaknessMatrix, resolveAttemptGrading } from "./premiumAnalytics";
import { buildDemoDashboardData, shouldUseDemoData } from "./demoData";

describe("demo data gating", () => {
    it("allows demo data only for the public mockup identity", () => {
        expect(shouldUseDemoData({ teacherId: "omr-showcase" })).toBe(true);
        expect(shouldUseDemoData({ teacherId: "admin" })).toBe(false);
        expect(shouldUseDemoData({ teacherId: "teacher1" })).toBe(false);
        expect(shouldUseDemoData(null)).toBe(false);
    });

    it("seeds a complete showcase workspace with coherent class cuts", () => {
        const { exams, attempts, rosterGroups, rosterStudents } = buildDemoDashboardData(Date.UTC(2026, 5, 15, 9, 0, 0));

        expect(exams).toHaveLength(7);
        expect(attempts).toHaveLength(572);
        expect(rosterGroups).toHaveLength(4);
        expect(rosterStudents).toHaveLength(84);
        expect(exams.filter(exam => !exam.archived)).toHaveLength(3);
        expect(new Set(attempts.map(attempt => attempt.groupId))).toEqual(new Set(["class-2-1", "class-2-2", "class-2-3", "class-2-4"]));
        expect(attempts[0]).toMatchObject({
            studentName: "김서준",
            studentId: "class-2-1::student-1",
            groupId: "class-2-1",
            groupName: "2학년 1반",
            identityType: "registered",
            questionResults: expect.arrayContaining([
                expect.objectContaining({ attemptId: attempts[0].id, examId: exams[0].id }),
            ]),
        });

        const matrixRows = buildClassExamWeaknessMatrix(
            exams[0],
            attempts.filter(attempt => attempt.examId === exams[0].id),
            { classLimit: 4 },
        );

        expect(matrixRows).toHaveLength(4);
        expect(matrixRows.map(row => row.groupName).sort((a, b) => a.localeCompare(b, "ko"))).toEqual(["2학년 1반", "2학년 2반", "2학년 3반", "2학년 4반"]);
        expect(matrixRows.some(row => row.recommendations.length > 0)).toBe(true);
    });

    // Full-suite measurement is ~2.9s because this constructs and deeply compares
    // two complete 572-attempt evidence graphs. Keep that proof bounded without
    // making unrelated tests inherit a larger timeout under shared-worker contention.
    it("keeps the generated showcase deterministic for a fixed clock", () => {
        const now = Date.UTC(2026, 6, 15, 9, 0, 0);
        expect(buildDemoDashboardData(now)).toEqual(buildDemoDashboardData(now));
    }, 10_000);

    it("accepts only bounded ASCII demo attempt identifiers", async () => {
        const demoModule = await import("./demoData");
        expect(demoModule).toHaveProperty("isBoundedDemoAttemptId");
        const isBoundedDemoAttemptId = (demoModule as typeof demoModule & {
            isBoundedDemoAttemptId: (value: string) => boolean;
        }).isBoundedDemoAttemptId;

        expect(isBoundedDemoAttemptId("mock-attempt-mock-final-comprehensive-class-2-1--student-1")).toBe(true);
        for (const malformed of [
            "missing",
            "mock-attempt-",
            `mock-attempt-${"a".repeat(188)}`,
            "mock-attempt-한글",
            "mock-attempt-valid/id",
        ]) {
            expect(isBoundedDemoAttemptId(malformed)).toBe(false);
        }
    });

    it("resolves a coherent showcase attempt detail only for the signed demo identity", async () => {
        const demoModule = await import("./demoData");
        expect(demoModule).toHaveProperty("resolveDemoAttemptDetail");
        const { resolveDemoAttemptDetail } = demoModule;
        const now = Date.parse("2026-08-05T00:00:00.000Z");
        const targetAttemptId = "mock-attempt-mock-final-comprehensive-class-2-1--student-1";

        const detail = resolveDemoAttemptDetail({ teacherId: "omr-showcase" }, targetAttemptId, now);
        expect(detail?.attempt.id).toBe(targetAttemptId);
        expect(detail?.exam.id).toBe("mock-final-comprehensive");
        expect(detail?.peerAttempts.length).toBe(84);
        expect(detail?.cohort.attempts.length).toBeGreaterThan(detail!.peerAttempts.length);
        expect(detail?.cohort.attempts.find(item => item.id === targetAttemptId)).toBe(detail?.attempt);
        expect(detail?.cohort.exams).toBe(detail?.exams);
        expect(detail?.cohort.rosterStudents).toContain(detail?.rosterStudent);
        expect(detail?.peerAttempts.every(attempt => attempt.examId === detail.exam.id)).toBe(true);
        const { exam, attempt } = detail!;
        expect(resolveAttemptGrading(exam, attempt).source).toBe("canonical_submission");
        const moved = { ...attempt, startedAt: "2026-07-19T23:54:00.000Z" };
        expect(resolveAttemptGrading(exam, moved).source).toBe("stored_totals_only");
        const received = structuredClone(attempt);
        received.questionResults![0].concept = "변경";
        expect(resolveAttemptGrading(exam, received).source).toBe("stored_totals_only");
        expect(resolveAttemptGrading(exam, attempt).source).toBe("canonical_submission");
        expect(resolveDemoAttemptDetail({ teacherId: "admin" }, targetAttemptId, now)).toBeNull();
        expect(resolveDemoAttemptDetail({ teacherId: "omr-showcase" }, "missing", now)).toBeNull();
    });
});
