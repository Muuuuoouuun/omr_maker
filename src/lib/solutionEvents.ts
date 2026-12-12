import type { SolutionEvent } from "@/types/omr";

export const MAX_EVENTS_PER_QUESTION = 64;

export function validSolutionEvents(events: unknown, maxAnswer = 999): events is SolutionEvent[] {
    if (!Array.isArray(events) || events.length > MAX_EVENTS_PER_QUESTION) return false;
    let lastOrder = 0;
    for (const event of events) {
        if (!event || typeof event !== "object" || !Number.isSafeInteger(event.order) || event.order <= lastOrder
            || !Number.isSafeInteger(event.at) || event.at < 0 || event.at > 8640000000000000
            || !["visit", "answer", "clear"].includes(event.kind)
            || !Object.keys(event).every(key => ["order", "at", "kind", "value"].includes(key))) return false;
        if (event.kind === "answer") {
            if (!Number.isInteger(event.value) || event.value < 1 || event.value > maxAnswer) return false;
        } else if ("value" in event) return false;
        lastOrder = event.order;
    }
    return true;
}

export function recordSolutionEvent(
    timing: { events?: SolutionEvent[] },
    event: SolutionEvent,
) {
    const events = timing.events ??= [];
    if (events.length >= MAX_EVENTS_PER_QUESTION) events.shift();
    events.push(event);
}

export function strokeTime(at: number) {
    return new Date(at).toLocaleTimeString("ko-KR", { hour12: false, timeZone: "Asia/Seoul" });
}
