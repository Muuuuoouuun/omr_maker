import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildInkFixtures } from "../../../scripts/ink-diagnosis-fixtures/index.mjs";
import type { InkReviewRequest, InkTarget } from "@/lib/inkDiagnosis/contract";
import type { InkDiagnosisSource } from "@/lib/inkDiagnosis/source.server";
import type { InkDiagnosis } from "@/lib/inkDiagnosis/vision.server";
import { previewInkDiagnosis, requestInkDiagnosis } from "./inkDiagnosis";

const api = vi.hoisted(() => ({
    load: vi.fn(), recheck: vi.fn(), authorize: vi.fn(), refund: vi.fn(), vision: vi.fn(), crop: vi.fn(),
}));
vi.mock("@/lib/inkDiagnosis/source.server", () => ({
    loadInkDiagnosisSource: api.load, recheckInkDiagnosisAccess: api.recheck,
}));
vi.mock("@/app/actions/premiumAccess", () => ({
    authorizeSharedAiRecognition: api.authorize, releaseSharedAiRecognition: api.refund,
}));
vi.mock("@/lib/inkDiagnosis/vision.server", async original => ({
    ...await original<typeof import("@/lib/inkDiagnosis/vision.server")>(), analyzeInkVision: api.vision,
}));
vi.mock("@/lib/inkDiagnosis/render.server", async original => ({
    ...await original<typeof import("@/lib/inkDiagnosis/render.server")>(), cropProblemPdf: api.crop,
}));

const target = { attemptId: "private-attempt", questionId: 17, includeProblem: true };
const access = {
    authoritative: true, authenticated: true, plan: "academy",
    organizationId: "private-org", actorUserId: "private-teacher",
};
const first = buildInkFixtures()[0];
let pdfCounter = 0;
const diagnosis: InkDiagnosis = {
    kind: "reasoning", stepId: 2, observed: "3x=24-6", confidence: "high",
    explanation: "이항하는 과정에서 부호를 확인해 보세요.", hint: "어느 수를 더하면 될까요?", retry: "양변에 더한 수를 써 보세요.",
};
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a1sAAAAASUVORK5CYII=";
let source: InkDiagnosisSource;
async function reviewed(options: InkTarget = target): Promise<InkReviewRequest> {
    const preview = await previewInkDiagnosis(options);
    if (preview.status !== "ready") throw Error(preview.status);
    return { ...options, confirmed: true, previewId: preview.previewId };
}

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("ANTHROPIC_API_KEY", "fixture-key");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected network")));
    const bytes = new Uint8Array([1,2,++pdfCounter]);
    source = {
        status: "loaded", questionNumber: 9, accountId: access.actorUserId, memberRole: "teacher",
        sessionGeneration: 2, organizationId: access.organizationId, subject: "math", sitting: "original",
        answerType: "numeric", selectedAnswer: 6, correctAnswer: 10, region: first.region,
        drawings: first.drawings, loadProblemPdf: vi.fn(async () => bytes),
    };
    api.load.mockResolvedValue(source);
    api.crop.mockResolvedValue({ png, pageRatio: .708 });
    api.recheck.mockResolvedValue(true);
    api.authorize.mockResolvedValue({ ok: true, access });
    api.vision.mockResolvedValue({ status: "ok", diagnosis, usage: { inputTokens: 12, outputTokens: 20 } });
});

afterEach(() => {
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe("teacher handwriting preview and analysis", () => {
    it("matches the confirmed pixels with the canonical row, never sending an account or raw path", async () => {
        const preview = await previewInkDiagnosis(target);
        if (preview.status !== "ready") throw Error(preview.status);
        expect(api.authorize).not.toHaveBeenCalled();
        expect(api.vision).not.toHaveBeenCalled();
        expect(JSON.stringify(preview)).not.toContain("private-");
        expect(preview).not.toHaveProperty("evidence");
        expect(preview.inkPng).toMatch(/^iVBOR/);
        const request = { ...target, confirmed: true as const, previewId: preview.previewId };
        expect(await requestInkDiagnosis(request)).toEqual({ status: "ok", diagnosis });
        expect(api.load).toHaveBeenCalledTimes(2);
        expect(api.load).toHaveBeenCalledWith({ attemptId: target.attemptId, questionId: 17 }, true, false);
        expect(api.authorize).toHaveBeenCalledTimes(1);
        expect(api.crop).toHaveBeenCalledTimes(1);
        expect(api.vision).toHaveBeenCalledExactlyOnceWith({
            inkPng: preview.inkPng, problemPng: png, subject: "math", sitting: "original",
            answerType: "numeric", selectedAnswer: 6, correctAnswer: 10, stepIds: [1,2,3,4],
        });
        expect(api.recheck).toHaveBeenCalledTimes(3);
    });

    it("only adds a verified passage for languages when problem context is included", async () => {
        source.subject = "korean";
        source.passageRegions = [{ ...source.region, page: 2 }];
        api.crop.mockResolvedValue({ png, pageRatio: .708, passagePngs: [png] });
        const preview = await previewInkDiagnosis(target);
        expect(preview).toMatchObject({ status: "ready", problemPng: png, passagePngs: [png], subject: "korean" });
        expect(api.crop).toHaveBeenCalledExactlyOnceWith(expect.any(Uint8Array), first.region, source.passageRegions, true);
        const inkOnly = await previewInkDiagnosis({ ...target, includeProblem: false });
        expect(inkOnly).toHaveProperty("inkPng");
        expect(inkOnly).not.toHaveProperty("problemPng");
        expect(inkOnly).not.toHaveProperty("passagePngs");
        expect(source.loadProblemPdf).toHaveBeenCalledTimes(1);
    });

    it("checks quotes with the approved print layer only after analysis, without exposing the index", async () => {
        source.subject = "english";
        const proof = { status: "verified", image: 1, quote: "only in winter", boxes: [{ x: .1, y: .3, width: .6, height: .1 }] };
        const matchPrint = vi.fn(() => proof);
        const finding = { ...diagnosis, explanation: "“only in winter”는 겨울에만 해당한다는 조건입니다." };
        api.vision.mockResolvedValue({ status: "ok", diagnosis: finding });
        source.passageRegions = [{ ...source.region, page: 2 }];
        api.crop.mockResolvedValue({ png, pageRatio: .708, passagePngs: [png], matchPrint });
        const preview = await previewInkDiagnosis(target);
        if (preview.status !== "ready") throw Error(preview.status);
        expect(preview).not.toHaveProperty("matchPrint");
        expect(preview).not.toHaveProperty("printEvidence");
        expect(matchPrint).not.toHaveBeenCalled();
        const response = await requestInkDiagnosis({ ...target, previewId: preview.previewId, confirmed: true });
        expect(api.vision.mock.calls[0][0]).not.toHaveProperty("matchPrint");
        expect(matchPrint).toHaveBeenCalledExactlyOnceWith(finding.explanation, "english");
        expect(response).toEqual({ status: "ok", diagnosis: finding, printEvidence: proof });
        expect(api.crop).toHaveBeenCalledTimes(1);
        const inkOnly = await requestInkDiagnosis(await reviewed({ ...target, includeProblem: false }));
        expect(inkOnly).not.toHaveProperty("printEvidence");
        expect(matchPrint).toHaveBeenCalledTimes(1);
    });

    it.each(["reasoning", "supported"])("withholds %s based solely on a printed choice in the approved crop", async kind => {
        Object.assign(source, { subject: "korean", answerType: "choice", selectedAnswer: 2, correctAnswer: 2, sitting: "retake" });
        const matchPrint = Object.assign(vi.fn(), { isBareChoice: (text: string) => text === "골목이 이미 환해서" });
        api.crop.mockResolvedValue({ png, pageRatio: .708, matchPrint });
        api.vision.mockResolvedValue({ status: "ok", diagnosis: { ...diagnosis, kind, observed: "골목이 이미 환해서" } });
        const result = await requestInkDiagnosis(await reviewed());
        expect(result).toMatchObject({ status: "ok", diagnosis: { kind: "abstain", stepId: null, confidence: "low",
            explanation: expect.stringContaining("인쇄된 선지") } });
        expect(result).not.toHaveProperty("printEvidence");
        expect(matchPrint).not.toHaveBeenCalled();
        expect(api.vision.mock.calls[0][0]).not.toHaveProperty("matchPrint");
        expect(api.refund).not.toHaveBeenCalled();
    });

    it("keeps the draft unmarked when a scanned or damaged page cannot provide a matching line", async () => {
        source.subject = "korean";
        const matchPrint = vi.fn(() => { throw Error("bad text"); });
        api.crop.mockResolvedValue({ png, pageRatio: .708, matchPrint });
        expect(await requestInkDiagnosis(await reviewed())).toEqual({
            status: "ok", diagnosis, printEvidence: { status: "unverified" },
        });
        api.vision.mockResolvedValue({ status: "ok", diagnosis: { ...diagnosis, kind: "abstain", stepId: null } });
        expect(await requestInkDiagnosis(await reviewed())).not.toHaveProperty("printEvidence");
        expect(matchPrint).toHaveBeenCalledTimes(1);
    });

    it("allows review of the actual ink when the problem PDF cannot be verified", async () => {
        source.sitting = "retake";
        api.crop.mockRejectedValue(new Error("bad pdf"));
        const result = await previewInkDiagnosis(target);
        expect(result).toMatchObject({ status: "ready", sitting: "retake" });
        expect(result).not.toHaveProperty("problemPng");
        expect(api.vision).not.toHaveBeenCalled();
    });

    it.each([
        { questionId: -1 }, { questionId: "17" }, { includeProblem: "yes" }, { attemptId: "a".repeat(257) },
        { attemptId: " " }, { includePrevious: "true" }, { previous: {} }, { correctAnswer: 12 }, { drawings: first.drawings }, { inkPng: png }, { history: [] },
    ])("rejects client supplied fields and invalid targets %#", async patch => {
        const result = await previewInkDiagnosis({ ...target, ...patch } as InkTarget);
        expect(result.status).toBe("invalid_request");
        expect(api.load).not.toHaveBeenCalled();
    });

    it("requires confirmation, a valid preview id and the exact supported request shape", async () => {
        const request = await reviewed();
        for (const extra of [{ confirmed: false }, { previewId: "0" }, { selectedAnswer: 1 }, { inkPng: png }]) {
            expect((await requestInkDiagnosis({ ...request, ...extra } as InkReviewRequest)).status).toBe("invalid_request");
        }
        expect(api.authorize).not.toHaveBeenCalled();
        expect(api.vision).not.toHaveBeenCalled();
    });

    it.each([
        { sessionGeneration: 3 }, { organizationId: "private-other" }, { accountId: "other" }, { questionNumber: 11 },
        { sitting: "retake" }, { subject: "english" }, { selectedAnswer: 7 }, { correctAnswer: 22 },
        { drawings: buildInkFixtures(932)[0].drawings },
    ])("requires another preview if authoritative material or teacher session changes %#", async change => {
        const request = await reviewed();
        Object.assign(source, change);
        expect(await requestInkDiagnosis(request)).toEqual({ status: "changed" });
        expect(api.authorize).not.toHaveBeenCalled();
        expect(api.vision).not.toHaveBeenCalled();
    });

    it("will not move approval to another target or change context", async () => {
        const request = await reviewed();
        for (const change of [{ questionId: 18 }, { attemptId: "another" }, { includeProblem: false }]) {
            expect(await requestInkDiagnosis({ ...request, ...change })).toEqual({ status: "changed" });
        }
        expect(api.vision).not.toHaveBeenCalled();
    });

    it("stops before rendering or billing when no handwriting or provider is available", async () => {
        api.load.mockResolvedValueOnce({ status: "forbidden" }).mockResolvedValueOnce({ ...source, drawings: {} });
        expect(await previewInkDiagnosis(target)).toEqual({ status: "forbidden" });
        expect(await previewInkDiagnosis(target)).toEqual({ status: "no_evidence" });
        vi.stubEnv("ANTHROPIC_API_KEY", "");
        expect(await previewInkDiagnosis(target)).toEqual({ status: "unconfigured" });
        expect(api.crop).not.toHaveBeenCalled();
        expect(api.authorize).not.toHaveBeenCalled();
    });

    it("releases a reservation if the current grant cannot be verified", async () => {
        const request = await reviewed();
        api.authorize.mockResolvedValueOnce({ ok: false });
        expect((await requestInkDiagnosis(request)).status).toBe("quota");
        api.authorize.mockResolvedValueOnce({ ok: true, access: { ...access, actorUserId: "other" } });
        expect((await requestInkDiagnosis(request)).status).toBe("forbidden");
        expect(api.refund).toHaveBeenCalledExactlyOnceWith(api.authorize.mock.calls[1][0]);
        expect(api.vision).not.toHaveBeenCalled();
    });

    it("does not return a preview or an analysis after loss of access", async () => {
        api.recheck.mockResolvedValueOnce(false);
        expect(await previewInkDiagnosis(target)).toEqual({ status: "forbidden" });
        const request = await reviewed();
        api.recheck.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        expect(await requestInkDiagnosis(request)).toEqual({ status: "forbidden" });
        expect(api.vision).toHaveBeenCalledTimes(1);
        expect(api.refund).not.toHaveBeenCalled();
    });

    it.each(["unconfigured", "rate_limited", "unavailable", "timeout", "invalid"])(
        "releases a failed %s analysis once even if releasing fails", async status => {
            const request = await reviewed();
            api.vision.mockResolvedValueOnce({ status });
            api.refund.mockRejectedValueOnce(new Error("release unavailable"));
            expect(await requestInkDiagnosis(request)).toEqual({ status });
            expect(api.refund).toHaveBeenCalledExactlyOnceWith(api.authorize.mock.calls[0][0]);
            expect(api.vision).toHaveBeenCalledTimes(1);
        },
    );

    it.each(["recheck", "vision"] as const)("releases the reservation on a thrown %s error", async operation => {
        const request = await reviewed();
        api[operation].mockRejectedValueOnce(new Error("unavailable"));
        expect(await requestInkDiagnosis(request)).toEqual({ status: "unavailable" });
        expect(api.refund).toHaveBeenCalledExactlyOnceWith(api.authorize.mock.calls[0][0]);
    });

    it("counts a valid abstention once without assigning a step", async () => {
        const request = await reviewed();
        const abstain = { ...diagnosis, kind: "abstain", confidence: "low", stepId: null };
        api.vision.mockResolvedValueOnce({ status: "ok", diagnosis: abstain });
        expect(await requestInkDiagnosis(request)).toEqual({ status: "ok", diagnosis: abstain });
        expect(api.authorize).toHaveBeenCalledTimes(1);
        expect(api.refund).not.toHaveBeenCalled();
    });

    it.each(["ok", "timeout"])("shares one reservation for simultaneous %s results without retaining them", async status => {
        const request = await reviewed();
        const outcome = status === "ok" ? { status, diagnosis } : { status };
        let finish!: () => void;
        api.vision.mockImplementationOnce(() => new Promise(resolve => {
            finish = () => resolve(outcome);
        }));
        const first = requestInkDiagnosis(request);
        await vi.waitFor(() => expect(api.vision).toHaveBeenCalledTimes(1));
        const second = requestInkDiagnosis(request);
        await vi.waitFor(() => expect(api.load).toHaveBeenCalledTimes(3));
        await new Promise(resolve => setTimeout(resolve, 100));
        finish();
        expect(await Promise.all([first, second])).toEqual([outcome, outcome]);
        expect(api.vision).toHaveBeenCalledTimes(1);
        expect(api.authorize).toHaveBeenCalledTimes(1);
        if (status === "ok") expect(api.refund).not.toHaveBeenCalled();
        else expect(api.refund).toHaveBeenCalledExactlyOnceWith(api.authorize.mock.calls[0][0]);
        expect(await requestInkDiagnosis(request)).toEqual({ status: "ok", diagnosis });
        expect(api.vision).toHaveBeenCalledTimes(2);
        expect(api.authorize).toHaveBeenCalledTimes(2);
        expect(api.authorize.mock.calls[1][0]).not.toBe(api.authorize.mock.calls[0][0]);
    });

    it("fails closed on invalid attribution or unexpected transport errors", async () => {
        const request = await reviewed();
        api.vision.mockResolvedValueOnce({ status: "ok", diagnosis: { ...diagnosis, stepId: 23 } });
        expect(await requestInkDiagnosis(request)).toEqual({ status: "invalid" });
        api.load.mockRejectedValueOnce(new Error("private-attempt"));
        expect(await requestInkDiagnosis(request)).toEqual({ status: "unavailable" });
        expect(api.refund).toHaveBeenCalledExactlyOnceWith(api.authorize.mock.calls[0][0]);
    });
});

describe("approved previous sitting", () => {
    const pair = { ...target, includePrevious: true };
    const comparison = {
        priorStepId: 2, observed: "3x=24-6", change: "repeated", explanation: "두 풀이에서 같은 식이 보입니다.",
    };
    beforeEach(() => {
        source.sitting = "retake";
        source.previous = {
            sitting: "original", selectedAnswer: 6, region: source.region, drawings: buildInkFixtures(239)[0].drawings,
        };
    });

    it("does not allow inherited approval, extra keys or getter inputs", async () => {
        const request = await reviewed(pair);
        const forged = Object.assign(Object.create({ confirmed: true }), { ...pair, previewId: request.previewId, unrelated: true });
        const getter = vi.fn(() => target.attemptId);
        const accessor = Object.defineProperty({ ...request }, "attemptId", { enumerable: true, get: getter });
        for (const value of [forged, accessor, { ...request, extra: true }]) {
            expect((await requestInkDiagnosis(value)).status).toBe("invalid_request");
        }
        expect(getter).not.toHaveBeenCalled();
        expect(api.authorize).not.toHaveBeenCalled();
    });

    it("only sends the two approved sheets in their own order and returns the linked observation", async () => {
        const preview = await previewInkDiagnosis(pair);
        if (preview.status !== "ready") throw Error(preview.status);
        expect(api.load).toHaveBeenCalledWith({ attemptId: target.attemptId, questionId: target.questionId }, true, true);
        expect(preview.previous).toMatchObject({ selectedAnswer: 6, stepIds: [1,2,3,4], sitting: "original" });
        expect(preview.previous?.inkPng).not.toBe(preview.inkPng);
        expect(preview.previousEvidenceId).toMatch(/^[a-f0-9]{64}$/);
        expect(api.authorize).not.toHaveBeenCalled();
        api.vision.mockResolvedValueOnce({ status: "ok", diagnosis: { ...diagnosis, comparison } });
        const outcome = await requestInkDiagnosis({ ...pair, confirmed: true, previewId: preview.previewId });
        expect(outcome).toEqual({ status: "ok", diagnosis: { ...diagnosis, comparison } });
        expect(api.vision.mock.calls[0][0]).toMatchObject({ previous: preview.previous, inkPng: preview.inkPng });
        expect(api.vision.mock.calls[0][0]).not.toHaveProperty("previousEvidenceId");
        expect(JSON.stringify(api.vision.mock.calls[0][0])).not.toContain("private-");
        expect(api.authorize).toHaveBeenCalledOnce();
    });

    it("excludes all prior material unless requested and invalidates approval across the toggle", async () => {
        const single = await previewInkDiagnosis(target);
        if (single.status !== "ready") throw Error(single.status);
        expect(single).not.toHaveProperty("previous");
        expect(single).not.toHaveProperty("previousEvidenceId");
        const dual = await reviewed(pair);
        expect(await requestInkDiagnosis({ ...dual, includePrevious: false })).toEqual({ status: "changed" });
        expect(await requestInkDiagnosis({ ...dual, previewId: single.previewId })).toEqual({ status: "changed" });
        expect(api.authorize).not.toHaveBeenCalled();
        await requestInkDiagnosis({ ...target, confirmed: true, previewId: single.previewId });
        expect(api.vision.mock.calls[0][0]).not.toHaveProperty("previous");
    });

    it.each([{ selectedAnswer: null }, { drawings: first.drawings }, { sitting: "retake" }])(
        "prevents sending revised previous evidence %#", async change => {
            const request = await reviewed(pair);
            Object.assign(source.previous!, change);
            expect(await requestInkDiagnosis(request)).toEqual({ status: "changed" });
            expect(api.vision).not.toHaveBeenCalled();
            expect(api.authorize).not.toHaveBeenCalled();
        });

    it("never silently drops a missing, insufficient or inapplicable previous sheet", async () => {
        const request = await reviewed(pair);
        source.sitting = "original";
        expect((await requestInkDiagnosis(request)).status).toBe("no_evidence");
        source.sitting = "retake";
        source.previous!.drawings = {};
        expect((await requestInkDiagnosis(request)).status).toBe("no_evidence");
        delete source.previous;
        expect((await previewInkDiagnosis(pair)).status).toBe("no_evidence");
        expect(api.vision).not.toHaveBeenCalled();
        expect(api.authorize).not.toHaveBeenCalled();
    });

    it("rejects stale prior IDs, findings without approval, and ungrounded abstention markers", async () => {
        const dual = await reviewed(pair);
        const single = await reviewed();
        for (const [request, result] of [
            [dual, { ...diagnosis, comparison: { ...comparison, priorStepId: 9 } }],
            [single, { ...diagnosis, comparison }],
            [dual, { ...diagnosis, kind: "abstain", comparison }],
        ] as const) {
            api.vision.mockResolvedValueOnce({ status: "ok", diagnosis: result });
            expect(await requestInkDiagnosis(request)).toEqual({ status: "invalid" });
        }
    });
});
