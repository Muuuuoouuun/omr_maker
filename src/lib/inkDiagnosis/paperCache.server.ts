import "next/dist/compiled/server-only";
import { createHash } from "node:crypto";
import type { QuestionPdfRegion } from "@/types/omr";
import type { ProblemCrop } from "./render.server";

const MAX_CHARS = 8_000_000;
const MAX_ENTRIES = 24;
const EXPIRES_MS = 120_000;
type Entry = { value: ProblemCrop; size: number; expires: number };
const paper = new Map<string, Entry>();
let size = 0;

function discard(id: string) {
    const entry = paper.get(id);
    if (!entry) return;
    paper.delete(id);
    size -= entry.size;
}

/**
 * Only printed pixels and their bounded line index are reusable. Every lookup follows the normal authorizations,
 * asset metadata and byte-integrity checks. The key binds the exact PDF and
 * rectangles to one teacher session. Never supply drawings, model results or a
 * signed URL to this cache. A cold lambda safely regenerates the same preview.
 */
export async function reusePrintedCrop(
    actor: { organizationId: string; accountId: string; memberRole: string; sessionGeneration: number },
    bytes: Uint8Array, question: QuestionPdfRegion, passages: QuestionPdfRegion[] | undefined,
    render: (pdf: Uint8Array, box: QuestionPdfRegion, parts?: QuestionPdfRegion[], locate?: boolean) => Promise<ProblemCrop | null>,
    locate = false,
) {
    const id = createHash("sha256").update(JSON.stringify([
        actor.organizationId, actor.accountId, actor.memberRole, actor.sessionGeneration, question, passages, locate,
    ])).update(bytes).digest("hex");
    // A Node timer inherits the current request's async storage, including
    // headers and cookies. Sweep the bounded set on access instead. An idle
    // process may keep expired print pixels, but they are never served again.
    const now = Date.now();
    for (const [key, entry] of paper) {
        if (entry.expires <= now) discard(key);
    }
    const cached = paper.get(id);
    if (cached) return cached.value;
    const value = await render(bytes, question, passages, locate);
    if (!value || (passages?.length ?? 0) !== (value.passagePngs?.length ?? 0)) return value;
    const chars = value.png.length + (value.passagePngs?.reduce((sum, s) => sum + s.length, 0) ?? 0);
    if (chars > MAX_CHARS) return value;
    discard(id);
    for (const key of paper.keys()) {
        if (paper.size < MAX_ENTRIES && size + chars <= MAX_CHARS) break;
        discard(key);
    }
    size += chars;
    paper.set(id, { value, size: chars, expires: Date.now() + EXPIRES_MS });
    return value;
}
