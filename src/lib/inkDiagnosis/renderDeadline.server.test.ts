import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cropProblemPdf } from "./render.server";

const getDocument = vi.hoisted(() => vi.fn());
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
    getDocument, VerbosityLevel: { ERRORS: 0 }, AnnotationMode: { DISABLE: 0 },
}));

const region = { page: 1, x: .2, y: .2, width: .3, height: .4 };
const pdf = Uint8Array.of(1);

beforeEach(() => { getDocument.mockReset(); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

it.each([
    { passages: [], milliseconds: 8_000 },
    { passages: [{ ...region, page: 2 }], milliseconds: 15_000 },
])("bounds a pending PDF load at $milliseconds ms without destroying it mid-startup", async ({ passages, milliseconds }) => {
    const started = Promise.withResolvers<void>();
    const loading = Promise.withResolvers<{ numPages: number; getPage: () => void }>();
    const destroy = vi.fn(async () => {});
    const getPage = vi.fn();
    getDocument.mockImplementation(() => {
        started.resolve();
        return { promise: loading.promise, destroy };
    });
    const done = vi.fn();
    const result = cropProblemPdf(pdf, region, passages).then(done);
    await started.promise;
    await vi.advanceTimersByTimeAsync(milliseconds - 1);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledExactlyOnceWith(null);
    // PDF.js loadingTask.destroy() can leave task.promise pending or reject
    // outside the loader when called before the document has been parsed.
    expect(destroy).not.toHaveBeenCalled();
    loading.resolve({ numPages: 2, getPage });
    await vi.advanceTimersByTimeAsync(0);
    await result;
    expect(getPage).not.toHaveBeenCalled();
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
});

it("does not wait forever for worker cleanup after the PDF failed to load", async () => {
    const cleaning = Promise.withResolvers<void>();
    const cleaned = Promise.withResolvers<void>();
    const destroy = vi.fn(() => {
        cleaning.resolve();
        return cleaned.promise;
    });
    getDocument.mockImplementation(() => ({ promise: Promise.reject(new Error("bad PDF")), destroy }));
    const done = vi.fn();
    const result = cropProblemPdf(pdf, region).then(done);
    await cleaning.promise;
    await vi.advanceTimersByTimeAsync(8_000);
    expect(done).toHaveBeenCalledExactlyOnceWith(null);
    cleaned.resolve();
    await result;
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
});

it("skips rendering a late page and disposes of the loaded task exactly once", async () => {
    const requested = Promise.withResolvers<void>();
    const latePage = Promise.withResolvers<{ getViewport: () => void }>();
    const destroy = vi.fn(async () => {});
    const getViewport = vi.fn();
    const getPage = vi.fn(() => {
        requested.resolve();
        return latePage.promise;
    });
    getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 1, getPage }), destroy });
    const done = vi.fn();
    const result = cropProblemPdf(pdf, region).then(done);
    await requested.promise;
    await vi.advanceTimersByTimeAsync(8_000);
    expect(done).toHaveBeenCalledExactlyOnceWith(null);
    expect(destroy).not.toHaveBeenCalled();
    latePage.resolve({ getViewport });
    await vi.advanceTimersByTimeAsync(0);
    await result;
    expect(getViewport).not.toHaveBeenCalled();
    expect(destroy).toHaveBeenCalledTimes(1);
});

it("handles late parser and cleanup rejections without changing the timeout result", async () => {
    const started = Promise.withResolvers<void>();
    const loading = Promise.withResolvers<never>();
    const destroy = vi.fn(async () => { throw new Error("late cleanup failure"); });
    getDocument.mockImplementation(() => {
        started.resolve();
        return { promise: loading.promise, destroy };
    });
    const done = vi.fn();
    const result = cropProblemPdf(pdf, region).then(done);
    await started.promise;
    await vi.advanceTimersByTimeAsync(8_000);
    expect(done).toHaveBeenCalledExactlyOnceWith(null);
    loading.reject(new Error("late parser failure"));
    await vi.advanceTimersByTimeAsync(0);
    await result;
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledExactlyOnceWith(null);
    expect(vi.getTimerCount()).toBe(0);
});
