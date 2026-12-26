import { afterEach, beforeEach, expect, it, vi } from "vitest";

let reusePrintedCrop: typeof import("./paperCache.server").reusePrintedCrop;

const teacher = { accountId: "teacher", organizationId: "org", sessionGeneration: 1, memberRole: "teacher" };
const region = { x: .1, y: .2, page: 1, width: .4, height: .3 };
const bytes = new Uint8Array([1,2,3]);
const crop = { png: "printed", pageRatio: .72 };

beforeEach(async () => {
    vi.resetModules();
    ({ reusePrintedCrop } = await import("./paperCache.server"));
    vi.useFakeTimers();
});

afterEach(() => { vi.useRealTimers(); });

it("reuses identical verified bytes for this teacher without extending the TTL", async () => {
    const render = vi.fn(async () => crop);
    const get = () => reusePrintedCrop(teacher, new Uint8Array(bytes), { ...region }, undefined, render);
    expect(await get()).toEqual(crop);
    vi.advanceTimersByTime(115_000);
    expect(await get()).toEqual(crop);
    expect(render).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5_000);
    expect(await get()).toEqual(crop);
    expect(render).toHaveBeenCalledTimes(2);
});

it("sweeps all expired keys on any lookup without retaining request-scoped timers", async () => {
    const start = Date.now();
    const render = vi.fn(async () => crop);
    await reusePrintedCrop(teacher, bytes, region, undefined, render);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(120_000);
    await reusePrintedCrop({ ...teacher, accountId: "other" }, bytes, region, undefined, render);
    // A clock adjustment cannot restore the expired entry after the sweep.
    vi.setSystemTime(start);
    await reusePrintedCrop(teacher, bytes, region, undefined, render);
    expect(render).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(0);
});

it("never substitutes material after a role, session, scope, byte or geometry change", async () => {
    const render = vi.fn(async () => crop);
    for (const change of [{}, { sessionGeneration: 2 }, { accountId: "other" }, { organizationId: "other" }, { memberRole: "owner" }]) {
        await reusePrintedCrop({ ...teacher, ...change }, bytes, region, undefined, render);
    }
    await reusePrintedCrop(teacher, new Uint8Array([1,2,4]), region, undefined, render);
    await reusePrintedCrop(teacher, bytes, { ...region, width: .33 }, undefined, render);
    await reusePrintedCrop(teacher, bytes, region, [{ ...region, page: 2 }], render);
    await reusePrintedCrop(teacher, bytes, region, undefined, render, true);
    expect(render).toHaveBeenCalledTimes(9);
});

it("does not retain incomplete or failed crop results and bounds total memory", async () => {
    const render = vi.fn<() => Promise<typeof crop | null>>(async () => crop).mockResolvedValueOnce(null).mockResolvedValueOnce(crop);
    for (let i = 0; i < 3; i++) await reusePrintedCrop(teacher, bytes, region, [region], render);
    expect(render).toHaveBeenCalledTimes(3);
    const large = vi.fn(async () => ({ ...crop, png: "a".repeat(1_000_000) }));
    for (let page = 1; page <= 9; page++) await reusePrintedCrop(teacher, bytes, { ...region, page }, undefined, large);
    await reusePrintedCrop(teacher, bytes, region, undefined, large);
    expect(large).toHaveBeenCalledTimes(10);
});

it("also evicts the oldest entry after 24 small crops", async () => {
    const render = vi.fn(async () => crop);
    for (let page = 1; page <= 25; page++) await reusePrintedCrop(teacher, bytes, { ...region, page }, undefined, render);
    await reusePrintedCrop(teacher, bytes, { ...region, page: 2 }, undefined, render);
    expect(render).toHaveBeenCalledTimes(25);
    await reusePrintedCrop(teacher, bytes, region, undefined, render);
    expect(render).toHaveBeenCalledTimes(26);
});
