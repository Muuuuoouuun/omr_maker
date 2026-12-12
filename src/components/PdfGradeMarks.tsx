import { useEffect, useRef } from "react";
import { paintPencilMark, pencilSize, pencilLayout, type PdfGradeMark } from "@/lib/pdfGradeMarks";

function PencilMark({ questionId, questionNumber, x, y, status }: PdfGradeMark) {
    const { width, anchorX, anchorY } = pencilLayout(status === "correct");
    const canvas = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const ctx = canvas.current?.getContext("2d");
        if (ctx) paintPencilMark(ctx, questionId, status === "correct");
    }, [questionId, status]);

    return (
        <canvas
            ref={canvas}
            role="img"
            aria-label={`${questionNumber}번 ${status === "correct" ? "정답" : status === "wrong" ? "오답" : "미응답"}`}
            width={pencilSize}
            height={pencilSize}
            style={{
                position: "absolute", pointerEvents: "none", zIndex: 12, mixBlendMode: "multiply",
                left: `${x * 100}%`, top: `${y * 100}%`, width: `${width * 100}%`,
                height: "auto", transform: `translate(-${anchorX * 100}%, -${anchorY * 100}%)`,
            }}
        />
    );
}

export default function PdfGradeMarks({ marks, page }: { marks: PdfGradeMark[]; page: number }) {
    return marks.filter(mark => mark.page === page).map(mark => <PencilMark key={mark.questionId} {...mark} />);
}
