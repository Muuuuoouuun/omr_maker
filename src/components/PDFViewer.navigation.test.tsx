// @vitest-environment jsdom
import React from "react";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-pdf", () => ({
  pdfjs: { version: "6.2.108", GlobalWorkerOptions: {} },
  Document: ({ file, onLoadSuccess, children }: { file: File; onLoadSuccess: (result: { numPages: number }) => void; children: React.ReactNode }) => {
    return <div><button onClick={() => onLoadSuccess({ numPages: file.name === "short.pdf" ? 2 : 4 })}>문서 로드</button>{children}</div>;
  },
  Page: ({ pageNumber, onRenderSuccess }: { pageNumber: number; onRenderSuccess: () => void }) =>
    <canvas data-testid="pdf-page" className="react-pdf__Page__canvas" data-page={pageNumber} onClick={onRenderSuccess} />,
}));
import PDFViewer from "./PDFViewer";

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    setTransform: vi.fn(), clearRect: vi.fn(), globalCompositeOperation: "source-over",
  } as unknown as CanvasRenderingContext2D);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const file = new File(["pdf"], "long.pdf", { type: "application/pdf" });
const loaded = vi.fn();
function pageInput() { return screen.getByRole("textbox", { name: "페이지 번호" }); }
function loadDocument() { fireEvent.click(screen.getByRole("button", { name: "문서 로드" })); }

describe("PDF viewer navigation", () => {
  it("captures a pixel eraser in page coordinates and projects it at the new zoom", () => {
    const scale = vi.fn(), change = vi.fn(), lineTo = vi.fn(), quadraticCurveTo = vi.fn();
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({
      setTransform: vi.fn(), clearRect: vi.fn(), save: vi.fn(), restore: vi.fn(), scale,
      beginPath: vi.fn(), moveTo: vi.fn(), lineTo, quadraticCurveTo, stroke: vi.fn(), arc: vi.fn(), fill: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    const props = { file, onLoadSuccess: loaded, enableDrawing: true, onDrawingsChange: change };
    const view = render(<PDFViewer {...props} />);
    loadDocument();
    const canvas = screen.getByTestId("pdf-draw-overlay");
    const rect = vi.spyOn(canvas.parentElement!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1024, 1448));
    fireEvent.click(screen.getByTestId("pdf-page"));
    fireEvent.click(screen.getByRole("button", { name: "지우개" }));
    fireEvent.click(screen.getByRole("button", { name: "부분 지우기" }));
    const pointer = (event: string, x: number) => fireEvent(canvas, Object.assign(
      new MouseEvent(event, { bubbles: true, clientX: x, clientY: 362 }), { pointerId: 1, pointerType: "pen" },
    ));
    pointer("pointerdown", 256);
    pointer("pointermove", 512);
    pointer("pointermove", 256);
    pointer("pointerup", 256);
    expect(change).toHaveBeenCalledTimes(1);
    const [page, paths] = change.mock.calls[0];
    expect(page).toBe(1);
    expect(JSON.parse(paths[0])).toEqual({
      mode: "eraser", width: 22, eraserSize: { x: 22 / 1024, y: 22 / 1448 },
      points: [{ x: .25, y: .25 }, { x: .5, y: .25 }, { x: .25, y: .25 }],
    });
    const live = lineTo.mock.calls.slice();
    expect(live).toEqual([[512, 362], [256, 362]]);
    lineTo.mockClear();
    rect.mockReturnValue(new DOMRect(0, 0, 512, 724));
    view.rerender(<PDFViewer {...props} drawings={{ 1: paths }} />);
    expect(scale).toHaveBeenCalledWith(.5, .5);
    expect(lineTo.mock.calls).toEqual(live);
    expect(quadraticCurveTo).not.toHaveBeenCalled();
    const legacy = JSON.stringify({ mode: "eraser", width: 22, points: JSON.parse(paths[0]).points });
    view.rerender(<PDFViewer {...props} drawings={{ 1: [legacy] }} />);
    expect(quadraticCurveTo).toHaveBeenCalledWith(256, 181, 192, 181);
  });

  it("keeps the input and drawing canvas mounted while navigating and preserves typed input", () => {
    const view = render(<PDFViewer file={file} onLoadSuccess={loaded} enableDrawing />);
    loadDocument();
    const input = pageInput();
    const overlay = screen.getByTestId("pdf-draw-overlay");
    input.focus();
    fireEvent.change(input, { target: { value: "3" } });
    view.rerender(<PDFViewer file={file} onLoadSuccess={loaded} enableDrawing markers={[]} />);
    expect(pageInput()).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveValue("3");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("pdf-page")).toHaveAttribute("data-page", "3");
    fireEvent.click(screen.getByRole("button", { name: "다음 페이지" }));
    expect(input).toHaveValue("4");
    expect(screen.getByTestId("pdf-draw-overlay")).toBe(overlay);
  });

  it("applies valid parent navigation, ignores invalid targets, and resets a replacement file", () => {
    const view = render(<PDFViewer file={file} onLoadSuccess={loaded} forcePage={2} />);
    loadDocument();
    expect(pageInput()).toHaveValue("2");
    fireEvent.click(screen.getByRole("button", { name: "다음 페이지" }));
    expect(pageInput()).toHaveValue("3");
    view.rerender(<PDFViewer file={file} onLoadSuccess={loaded} forcePage={2} focusTarget={{ page: 99, x: 0.5, y: 0.5 }} />);
    expect(pageInput()).toHaveValue("3");
    view.rerender(<PDFViewer file={file} onLoadSuccess={loaded} focusTarget={{ page: 4, x: 0.5, y: 0.5 }} />);
    expect(pageInput()).toHaveValue("4");
    view.rerender(<PDFViewer file={new File(["pdf"], "short.pdf")} onLoadSuccess={loaded} />);
    expect(pageInput()).toHaveValue("1");
  });
});
