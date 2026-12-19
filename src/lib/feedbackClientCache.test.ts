import { expect, it, vi } from "vitest";
import type { AttemptFeedback, StoredDataRef } from "@/types/omr";
import { cacheFeedbackEnvelope } from "./feedbackClientCache";

const store = vi.hoisted(() => ({ blob: vi.fn(), record: vi.fn() }));
vi.mock("@/utils/blobStore", () => ({ saveJsonRecord: store.blob }));
vi.mock("@/lib/feedbackPersistence", () => ({ saveLocalAttemptFeedback: store.record }));

const old = { store: "indexeddb", key: "old" } as StoredDataRef;
const feedback = {
    id: "feedback-test", markup: { schemaVersion: 1, storage: "indexeddb", strokesRef: old, strokeCount: 9, pageCount: 4 },
} as AttemptFeedback;
const markupDrawings = { 1: ["a", "b"], 2: ["c"], 4: [] };

it("retains layer counts but not a stale local pointer if the new server layer cannot be cached", async () => {
    store.blob.mockResolvedValueOnce(undefined);
    const result = await cacheFeedbackEnvelope({ feedback, markupDrawings });
    expect(result.markup).toMatchObject({ pageCount: 2, strokeCount: 3 });
    expect(result.markup?.strokesRef).toBeUndefined();
    expect(feedback.markup?.strokesRef).toEqual(old);
    expect(store.record).toHaveBeenLastCalledWith(result);
});

it("uses the newly cached layer if storage succeeds", async () => {
    const ref = { store: "indexeddb", key: "new" };
    store.blob.mockResolvedValueOnce(ref);
    const result = await cacheFeedbackEnvelope({ feedback, markupDrawings });
    expect(result.markup).toMatchObject({ strokesRef: ref, pageCount: 2, strokeCount: 3 });
});
