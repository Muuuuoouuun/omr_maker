// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { InkEvidence } from "@/lib/inkDiagnosis/types";
import InkLens, { type InkLensProps } from "./InkLens";

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const evidence: InkEvidence = {
    region: { page: 2, x: .5, y: .3, width: .4, height: .4 },
    truncated: false,
    steps: [
        {
            id: 1, firstStroke: 3, lastStroke: 7,
            bounds: { page: 2, x: .55, y: .4, width: .2, height: .05 },
            fragments: [
                { strokeNumber: 3, points: [{ x: .55, y: .4 }, { x: .6, y: .42 }] },
                { strokeNumber: 3, points: [{ x: .62, y: .42 }, { x: .7, y: .4 }] },
                { strokeNumber: 6, points: [{ x: .71, y: .41 }, { x: .74, y: .45 }] },
                { strokeNumber: 7, points: [{ x: .75, y: .44 }] },
            ],
        },
        {
            id: 2, firstStroke: 9, lastStroke: 9,
            bounds: { page: 2, x: .58, y: .53, width: .11, height: .03 },
            fragments: [{ strokeNumber: 9, points: [{ x: .58, y: .53 }, { x: .69, y: .56 }] }],
        },
    ],
};

function Lens(props: Partial<InkLensProps>) {
    const [selected, setSelected] = useState<number | null>(null);
    return <InkLens evidence={evidence} selectedStepId={selected} onSelectStep={setSelected} {...props} />;
}

const image = () => screen.getByRole("img");
const button = (name: string) => screen.getByRole("button", { name });
const slider = () => screen.getByRole("slider") as HTMLInputElement;
const radio = (name: string) => screen.getByRole("radio", { name });

it("distinguishes a grounded finding from the step the user is inspecting", () => {
    render(<Lens focusStepId={2} />);
    expect(image().getAttribute("aria-label")).toContain("2단계 · 1/1획 · 확인 지점");
    expect((button("획 재생") as HTMLButtonElement).disabled).toBe(true);
    const original = image().getAttribute("viewBox");
    fireEvent.click(button("단계 확대"));
    const detail = image().getAttribute("viewBox");
    expect(detail).not.toEqual(original);
    fireEvent.click(radio("1단계"));
    expect(image().getAttribute("aria-label")).toBe("필기 1단계 · 3/3획");
    expect(image().getAttribute("viewBox")).not.toEqual(detail);
    fireEvent.click(button("확인 지점 2"));
    expect(image().getAttribute("viewBox")).toEqual(detail);
    fireEvent.click(button("전체 보기"));
    expect(image().getAttribute("viewBox")).toEqual(original);
});

it("shows no pencil marks until there is a known focus in complete evidence", () => {
    const view = render(<Lens />);
    expect(screen.queryByText(/확인 지점/)).toBeNull();
    expect(image().querySelectorAll("path")).toHaveLength(5);
    view.rerender(<Lens focusStepId={44} />);
    expect(screen.queryByText(/확인 지점/)).toBeNull();
    view.rerender(<Lens focusStepId={2} evidence={{ ...evidence, truncated: true }} />);
    expect(screen.getByText(/일부만 표시/)).toBeTruthy();
    expect(screen.queryByText(/확인 지점/)).toBeNull();
    view.rerender(<Lens focusStepId={2} />);
    expect(image().querySelectorAll("path").length).toBeGreaterThan(5);
});

it("projects normalized page coordinates on the crop, preserves dots and rejects remote image links", () => {
    const view = render(<Lens pageAspectRatio={1} backgroundUrl="https://example.org/page.png" />);
    expect(image().querySelector("image")).toBeNull();
    expect(image().querySelector("path")?.getAttribute("d")).toBe("M327.40 238.11L357.17 250.02");
    expect(image().querySelectorAll("path")[3].getAttribute("d")).toMatch(/l0 0$/);
    view.rerender(<Lens backgroundUrl="data:image/svg+xml;base64,PHN2Zy8+" />);
    expect(image().querySelector("image")).toBeNull();
    view.rerender(<Lens backgroundUrl="blob:https://example.org/id" pageAspectRatio={1} />);
    const inkOnlyView = image().getAttribute("viewBox");
    fireEvent.click(button("문제 함께 보기"));
    expect(image().getAttribute("viewBox")).not.toBe(inkOnlyView);
    expect(image().querySelector("image")?.getAttribute("x")).toBe("297.64");
    expect(image().querySelector("image")?.getAttribute("width")).toBe("238.112");
    fireEvent.click(button("문제 함께 보기"));
    expect(image().querySelector("image")).toBeNull();
    expect(image().getAttribute("viewBox")).toBe(inkOnlyView);
    expect(image().querySelectorAll("path")).toHaveLength(5);
});

it("supports direct selection and keyboard movement with one tab stop in the picker", () => {
    render(<Lens />);
    const paper = image();
    const firstStroke = paper.querySelector("path");
    const first = radio("1단계"), last = radio("2단계");
    expect(first.tabIndex).toBe(0);
    expect(last.tabIndex).toBe(-1);
    fireEvent.click(image().querySelectorAll("path")[4]);
    expect(last.getAttribute("aria-checked")).toBe("true");
    expect(image()).toBe(paper);
    expect(image().querySelector("path")).toBe(firstStroke);
    fireEvent.keyDown(last, { key: "ArrowRight" });
    expect(document.activeElement).toBe(first);
    expect(first.getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(first, { key: "End" });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: "Home" });
    expect(document.activeElement).toBe(first);
});

it("allows keyboard panning for a magnified line and resets its position on a different step", () => {
    let resize!: () => void;
    vi.stubGlobal("ResizeObserver", class {
        constructor(callback: () => void) { resize = callback; }
        observe() {}
        disconnect() {}
    });
    render(<Lens />);
    fireEvent.click(button("단계 확대"));
    const viewport = image().parentElement!;
    Object.defineProperties(viewport, { scrollWidth: { value: 500 }, clientWidth: { value: 220 } });
    act(() => resize());
    expect(screen.getByRole("region", { name: "1단계 확대 필기" }).tabIndex).toBe(0);
    expect(screen.getByText(/방향키로 필기를 이동/)).toBeTruthy();
    viewport.scrollLeft = 120;
    fireEvent.click(radio("2단계"));
    expect(image().parentElement?.scrollLeft).toBe(0);
    act(() => resize());
    expect(screen.queryByText(/방향키로 필기를 이동/)).toBeNull();
});

it("also magnifies a single line without a background image", () => {
    render(<Lens evidence={{ ...evidence, steps: [evidence.steps[0]] }} />);
    fireEvent.click(button("단계 확대"));
    expect(image().style.minWidth).toContain("150%");
    fireEvent.click(button("전체 보기"));
    expect(image().style.minWidth).toBe("");
});

it("replays split fragments together and respects seek, pause, end and selection changes", () => {
    vi.useFakeTimers();
    render(<Lens />);
    expect(slider().value).toBe("3");
    fireEvent.click(button("획 재생"));
    expect(slider().value).toBe("1");
    expect(slider().getAttribute("aria-valuetext")).toContain("원본 3번째 획");
    // The first stroke has two visible fragments and step 2 stays as context.
    expect(image().querySelectorAll("path")).toHaveLength(3);
    act(() => vi.advanceTimersByTime(300));
    expect(slider().getAttribute("aria-valuetext")).toContain("원본 6번째 획");
    fireEvent.click(button("일시정지"));
    act(() => vi.advanceTimersByTime(300));
    expect(slider().value).toBe("2");
    fireEvent.click(button("획 재생"));
    act(() => vi.advanceTimersByTime(300));
    expect(slider().value).toBe("3");
    fireEvent.click(button("획 재생"));
    fireEvent.change(slider(), { target: { value: "2" } });
    expect(vi.getTimerCount()).toBe(0);
    fireEvent.click(button("획 재생"));
    fireEvent.click(radio("2단계"));
    expect(vi.getTimerCount()).toBe(0);
    expect(slider().disabled).toBe(true);
    fireEvent.click(radio("1단계"));
    expect(slider().value).toBe("3");
});

it("does not render fragments from another page or an empty recording", () => {
    const wrongPage = { ...evidence.steps[0], bounds: { ...evidence.steps[0].bounds, page: 1 } };
    const empty = { ...evidence.steps[1], fragments: [{ strokeNumber: 9, points: [] }] };
    render(<Lens evidence={{ ...evidence, steps: [wrongPage, empty] }} />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("필기");
});

it("synchronizes original stroke positions and available Korean completion times across midnight", () => {
    const first = Date.parse("2026-01-31T14:59:59Z");
    const step = evidence.steps[0];
    const fragments = step.fragments.map(f => ({
        ...f,
        completedAt: f.strokeNumber === 3 ? first : first + (f.strokeNumber - 5) * 1000,
    }));
    render(<Lens evidence={{ ...evidence, steps: [{ ...step, fragments }] }} />);
    expect(screen.getByText("원본 3~7번째 획")).toBeTruthy();
    expect(screen.getByText("23:59:59 ~ 00:00:01 (+1일) (한국 시각)")).toBeTruthy();
    fireEvent.change(slider(), { target: { value: "1" } });
    expect(screen.getByText("원본 3번째 획")).toBeTruthy();
    expect(screen.getByText("23:59:59 (한국 시각)")).toBeTruthy();
});

it("does not imply timestamps for legacy paths or impossible ranges", () => {
    const view = render(<Lens />);
    expect(screen.queryByText(/한국 시각/)).toBeNull();
    const reversed = { ...evidence.steps[0], startedAt: 300, endedAt: 150 };
    view.rerender(<Lens evidence={{ ...evidence, steps: [reversed] }} />);
    expect(screen.queryByText(/한국 시각/)).toBeNull();
});

it("can inspect a single step and return to the full problem without mixing adjacent ink", () => {
    render(<Lens focusStepId={2} selectedStepId={1} backgroundUrl="data:image/png;base64,AAAA" />);
    fireEvent.click(button("단계 확대"));
    expect(image().querySelectorAll("path")).toHaveLength(4);
    fireEvent.click(button("문제 함께 보기"));
    expect(image().querySelector("image")).toBeTruthy();
    expect(image().querySelectorAll("path").length).toBeGreaterThan(5);
    expect(button("단계 확대")).toBeTruthy();
});

it("resets replay when switching to a different question with the same page and number of strokes", () => {
    vi.useFakeTimers();
    const view = render(<Lens />);
    fireEvent.click(button("획 재생"));
    expect(slider().value).toBe("1");
    view.rerender(<Lens evidence={{ ...evidence, region: { ...evidence.region, y: .25 } }} />);
    expect(slider().value).toBe("3");
    expect(vi.getTimerCount()).toBe(0);
});
