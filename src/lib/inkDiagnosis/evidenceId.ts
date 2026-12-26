import { sha256HexUtf8 } from "@/lib/sha256";
import type { InkEvidence, InkStep } from "./types";

// Quantize at a fraction of a display pixel to absorb floating point differences
// between browser and server. The approval ID separately binds the exact PNGs.
function coordinate(value: number) {
    return Math.round(value * 1e6);
}

export function visibleStep(step: InkStep) {
    return step.fragments.map(fragment => [
        fragment.strokeNumber, fragment.width, fragment.points.map(p => [coordinate(p.x), coordinate(p.y)]),
    ]);
}

export function inkEvidenceId({ region, steps }: InkEvidence) {
    return sha256HexUtf8(JSON.stringify([
        region.page, [region.x, region.y, region.width, region.height].map(coordinate),
        steps.map(s => [s.id, visibleStep(s)]),
    ]));
}
