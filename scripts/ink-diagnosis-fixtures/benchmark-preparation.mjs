// Compare preview and immediate analysis on one warm server. Measure what
// happens after authorized bytes have been fetched, before the model call.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

function percentile(values, p) {
    const sorted = [...values].sort((a, b) => a - b);
    return Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(3));
}

export async function benchmarkPreparation(app, samples) {
    assert.ok(samples.length > 0);
    const rows = [];
    const actor = { organizationId: "sample", accountId: randomUUID(), memberRole: "teacher", sessionGeneration: 0 };
    let renders = 0;
    function render(...args) {
        renders++;
        return app.cropProblemPdf(...args);
    }

    async function prepare({ bytes, region, passages, drawings, reference }) {
        const language = reference.subject === "korean" || reference.subject === "english";
        const start = performance.now();
        const current = app.extractInkEvidence(drawings.current, region);
        const previous = app.extractInkEvidence(drawings.previous, region);
        const crop = await app.reusePrintedCrop(actor, bytes, region, language ? passages : undefined, render, language);
        assert.ok(crop && (!language || crop.matchPrint));
        const inkPng = await app.renderInkSheet(current, crop.pageRatio);
        const priorPng = await app.renderInkSheet(previous, crop.pageRatio);
        const elapsed = performance.now() - start;
        // Check all images against the uncached offline evaluation, outside the timed section.
        assert.ok(crop.png === reference.problemPng);
        assert.deepEqual(crop.passagePngs ?? [], reference.passagePngs ?? []);
        assert.ok(inkPng === reference.inkPng && priorPng === reference.previous.inkPng);
        return elapsed;
    }

    // Warm the PDF and canvas modules first. Each pair gets a fresh cache scope.
    await prepare(samples[0]);
    const rounds = 5;
    for (let i = 0; i < rounds; i++) {
        const offset = (i * 2) % samples.length;
        const order = samples.slice(offset).concat(samples.slice(0, offset));
        if (i % 2) order.reverse();
        for (const sample of order) {
            actor.sessionGeneration++;
            const before = renders;
            const preview = await prepare(sample);
            assert.equal(renders, before + 1);
            const repeat = await prepare(sample);
            assert.equal(renders, before + 1);
            rows.push({ preview, repeat });
        }
    }
    const timings = field => {
        const times = rows.map(row => row[field]);
        return { medianMs: percentile(times, 0.5), p95Ms: percentile(times, 0.95) };
    };
    return {
        samples: samples.length, rounds, comparisons: rows.length,
        preview: timings("preview"), repeat: timings("repeat"),
        medianPairedSpeedup: percentile(rows.map(row => row.preview / row.repeat), 0.5),
    };
}
