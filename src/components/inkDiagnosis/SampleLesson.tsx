"use client";

import { useId, useMemo, useState } from "react";
import { ArrowRight, BookOpen, Check, ScanLine } from "lucide-react";
import { extractInkEvidence } from "@/lib/inkDiagnosis/geometry";
import { A4, createWriter } from "@/lib/inkDiagnosis/sample/pen.mjs";
import { writeNote } from "@/lib/inkDiagnosis/sample/languagePen.mjs";
import InkLens from "./InkLens";
import styles from "./SampleLesson.module.css";

type Lesson = {
    name: string; title: string; question: string; choices?: string;
    first: string[]; again: string[]; answers: [string, string];
    focus: number; check: string; change: string; ask: string;
    numbers?: boolean; transfer?: boolean;
    followUp?: FollowUp;
};

type FollowUp = {
    lines: string[];
    answer: string;
    correct: boolean;
    focus: number | null;
    change: string;
    ask: string;
};

// A self-contained, explicitly simulated lesson for the demo account. These notes
// never enter a real student's report, the feedback store or an external service.
const examples: Lesson[] = [
    {
        name: "수학", title: "양변에 더한 수가 같나요?",
        question: "방정식 3x − 6 = 24를 만족하는 실수 x의 값을 구하시오.",
        first: ["3x-6=24", "3x=24-6", "3x=18", "x=6"],
        again: ["3x-6=24", "3x=24+6", "3x=30", "x=10"],
        numbers: true, answers: ["6", "10"], focus: 2,
        check: "왼쪽의 −6을 없애면서 오른쪽에서도 6을 뺐어요. 처음 달라진 식은 2단계입니다.",
        change: "두 번째 풀이에서는 양변에 6을 더해 3x = 30을 얻었어요.",
        ask: "첫 줄에 두 후보를 각각 넣어 보세요. 어느 값에서 등호가 성립하나요?",
    },
    {
        name: "국어", title: "가능성을 사실로 단정했나요?",
        question: "지층에서 소나무 꽃가루가 많이 발견되었다. 그렇다고 당시 그 주변에 반드시 소나무 숲이 있었다고 단정할 수는 없다. 소나무 꽃가루는 바람을 타고 멀리까지 날아가기 때문이다.",
        choices: "② 주변에 소나무 숲이 있었음이 확실하다.　④ 꽃가루가 먼 곳에서 왔을 가능성이 있다.",
        first: ["꽃가루 많음", "근처 숲 확실", "(2)"],
        again: ["꽃가루 많음", "바람 타고 멀리 이동", "근처 숲 단정 못함", "(4)"],
        answers: ["②", "④"], focus: 2,
        check: "‘꽃가루 많음’은 관찰한 사실이에요. ‘근처 숲 확실’은 지문의 ‘단정할 수는 없다’와 충돌해요.",
        change: "꽃가루가 이동할 수 있다는 근거를 추가해, 발견 장소와 출발지가 다를 가능성을 남겼어요.",
        ask: "②에서 한 단어만 바꿔 지문과 어긋나지 않는 문장으로 고칠 수 있을까요?",
    },
    {
        name: "영어", title: "줄어든 것과 사라진 것을 구분했나요?",
        question: "The clinic’s new booking system did not eliminate waiting. It did, however, cut the longest delays from an hour to twenty minutes.",
        choices: "① Nobody had to wait.　③ The longest waits became shorter.",
        first: ["not eliminate", "no waiting", "(1)"],
        again: ["did not eliminate", "longest wait ↓", "still waiting", "(3)"],
        answers: ["①", "③"], focus: 2,
        check: "‘no waiting’은 대기가 전혀 없다는 뜻이에요. 원문에서 not은 eliminate를 부정합니다.",
        change: "최장 대기 시간이 줄었다는 사실과 대기가 여전히 있다는 사실을 나눠 썼어요.",
        ask: "however 앞뒤에서 바뀐 것과 그대로인 것을 영어 표현으로 하나씩 찾아볼까요?",
    },
    {
        name: "답안 대조", title: "맞게 풀고 다른 값을 제출했나요?",
        question: "x = 6일 때 (x + 2)²의 값을 구하시오.",
        first: ["(6+2)²", "=8²", "=64"], again: ["(6+2)²", "=8²", "=64"],
        numbers: true, transfer: true, answers: ["46", "64"], focus: 3,
        check: "마지막 필기 64와 제출값 46이 달라요. 계산 과정에는 오류 표시를 하지 않습니다.",
        change: "같은 풀이의 마지막 값 64와 단답형 입력값이 이번에는 일치해요.",
        ask: "필기와 입력 칸을 나란히 놓고 십의 자리부터 한 자리씩 대조해 볼까요?",
    },
];

// A correct submission may still show a contradiction, or lack enough ink
// to say what changed. Keep the mark independent from the score.
const followUps: Record<string, FollowUp[]> = {
    수학: [
        {
            lines: ["3x-6=24", "3x=24-6", "3x=18", "x=6"], answer: "6", correct: false, focus: 2,
            change: "두 번 모두 오른쪽에서 6을 뺐어요. 왼쪽의 −6이 없어지려면 양변에 6을 더해야 해요.",
            ask: "왼쪽에 더한 수를 오른쪽에도 같은 색으로 표시해 볼까요?",
        },
        {
            lines: ["3x-6=24", "3x=24+6", "3x=21", "x=7"], answer: "7", correct: false, focus: 3,
            change: "이번에는 +6으로 잘 바꿨어요. 3단계에서 24 + 6을 21로 계산했네요.",
            ask: "24에 얼마를 더하면 30이 될까요? 그 값을 넣어 3단계부터 다시 풀어 보세요.",
        },
        {
            lines: ["x=10"], answer: "10", correct: true, focus: null,
            change: "답은 맞았어요. 최종값만으로는 양변에 더한 수를 확인할 수 없어 판단을 보류합니다.",
            ask: "답을 가리고 첫 식 바로 아래에 한 줄만 더 써 볼까요?",
        },
    ],
    국어: [
        {
            lines: ["꽃가루 많음", "근처 숲 확실", "(4)"], answer: "④", correct: true, focus: 2,
            change: "④를 골랐지만 ‘근처 숲 확실’이라는 메모가 남았어요. ④의 ‘가능성’과 뜻이 어떻게 다른지 확인해야 해요.",
            ask: "‘확실하다’와 ‘가능성이 있다’ 중 지문에서 허용하는 표현은 무엇인가요?",
        },
        {
            lines: ["꽃가루 많음", "바람은 이동과 무관", "(2)"], answer: "②", correct: false, focus: 2,
            change: "제출한 번호는 같지만 이번에는 바람이 이동과 무관하다고 썼어요. 마지막 문장의 이동 원인과 어긋나요.",
            ask: "무엇을 타고 이동하는지 찾아 그 표현에서 ‘멀리’까지 화살표를 그려 볼까요?",
        },
        {
            lines: ["(4)"], answer: "④", correct: true, focus: null,
            change: "선택한 번호는 맞았어요. 어떤 문장에서 근거를 찾았는지 확인할 필기는 남아 있지 않아요.",
            ask: "④의 가능성을 뒷받침하는 문장과 ②의 단정을 막는 표현을 하나씩 찾아볼까요?",
        },
    ],
    영어: [
        {
            lines: ["not eliminate", "waiting gone", "(3)"], answer: "③", correct: true, focus: 2,
            change: "정답은 골랐지만 ‘waiting gone’은 대기가 사라졌다는 뜻이에요. 본시험과 같은 해석이 보입니다.",
            ask: "did not의 범위를 표시하고, eliminate를 부정한 문장을 한국어로 말해 볼까요?",
        },
        {
            lines: ["still waiting", "longest now one hour", "(1)"], answer: "①", correct: false, focus: 2,
            change: "대기가 남았다는 첫 줄은 맞아요. from과 to의 방향을 확인하세요. 한 시간은 줄어들기 전의 값이에요.",
            ask: "from과 to 아래에 각각 ‘이전’과 ‘이후’를 쓰고 최장 대기 시간을 연결해 볼까요?",
        },
        {
            lines: ["(3)"], answer: "③", correct: true, focus: null,
            change: "③을 고른 사실은 확인됩니다. however 앞뒤의 내용을 어떻게 읽었는지는 번호만으로 판단할 수 없어요.",
            ask: "앞 문장과 뒤 문장의 동사에 각각 밑줄을 긋고, 무엇이 줄었는지 말해 볼까요?",
        },
    ],
};

function writtenExample(lesson: Lesson, second: boolean) {
    const region = { page: 1, x: .08, y: .15, width: .84, height: .48 };
    const writer = createWriter(lesson.name, second ? 902 : 741);
    const lines = second ? lesson.followUp?.lines ?? lesson.again : lesson.first;
    lines.forEach((line, i) => {
        const x = region.x * A4[0] + 30 + (i > 0 ? 12 : 0);
        const y = region.y * A4[1] + 130 + i * 43;
        if (lesson.numbers) writer.write(line, x, y, 210);
        else writeNote(writer, line, x, y, .98);
    });
    // Keep elapsed timings meaningful while making the two sittings distinct.
    const start = Date.UTC(2026, 8, second ? 8 : 1, 1) - JSON.parse(writer.paths[0]).completedAt;
    const paths = writer.paths.map((path: string) => {
        const stroke = JSON.parse(path);
        return JSON.stringify({ ...stroke, completedAt: start + stroke.completedAt });
    });
    return extractInkEvidence({ 1: paths }, region);
}

function ExampleWork({ lesson, second, id }: { lesson: Lesson; second: boolean; id?: string }) {
    const evidence = useMemo(() => writtenExample(lesson, second), [lesson, second]);
    const variant = second ? lesson.followUp : undefined;
    const correct = second && (variant?.correct ?? true);
    const [selected, select] = useState(variant ? variant.focus ?? 1 : lesson.focus);
    return <section id={id} className={styles.work} aria-label={second ? "재시험 예시" : "본시험 예시"}>
        <div className={styles.bar}>
            <strong>{second ? "재시험" : "본시험"}</strong>
            <span>제출 {variant?.answer ?? lesson.answers[second ? 1 : 0]}</span>
            <b data-ok={correct}>{correct ? "정답" : "오답"}</b>
        </div>
        <InkLens evidence={evidence} selectedStepId={selected} onSelectStep={select}
            focusStepId={second ? variant?.focus ?? null : lesson.transfer ? null : lesson.focus} />
        <p>{second ? variant?.change ?? lesson.change : lesson.check}</p>
    </section>;
}

export default function SampleLesson() {
    const nextId = useId();
    const [index, select] = useState(0);
    const [scenario, setScenario] = useState(0);
    const base = examples[index];
    const options = followUps[base.name];
    const variant = options?.[scenario - 1];
    const lesson = useMemo(() => variant ? { ...base, followUp: variant } : base, [base, variant]);
    return <section className={styles.lesson} aria-label="과목별 풀이 렌즈 체험">
        <header className={styles.bar}>
            <span className={styles.brand}><ScanLine size={20} aria-hidden /> 풀이 렌즈</span>
            <span className={styles.demo}>합성 필기 예시</span>
        </header>
        <div className={styles.tabs} role="group" aria-label="과목과 상황">
            {examples.map((item, i) => <button key={item.name} type="button"
                onClick={() => { select(i); setScenario(0); }} aria-pressed={i === index}>{item.name}</button>)}
        </div>
        <div className={styles.question}>
            <div className={styles.bar}>
                <h3>{lesson.title}</h3>
                <span className={styles.change} data-check={!!variant} aria-live="polite">
                    {lesson.answers[0]} <ArrowRight size={15} aria-label="에서" /> {variant?.answer ?? lesson.answers[1]}
                    {!variant && <Check size={16} aria-hidden />}
                </span>
            </div>
            <p>{lesson.question}</p>
            {lesson.choices && <p>{lesson.choices}</p>}
        </div>
        {options && <div className={styles.changeRow}>
            <label className={styles.choose}>재시험 상황
            <select value={scenario} onChange={e => setScenario(Number(e.target.value))}>
                <option value="0">이전 실수를 고쳤을 때</option>
                <option value="1">같은 실수가 반복될 때</option>
                <option value="2">다른 부분을 틀렸을 때</option>
                <option value="3">정답만 적었을 때</option>
            </select></label>
            <small role="status">{variant
                ? `재시험 ${variant.correct ? "정답" : "오답"} · ${variant.focus ? variant.focus + "단계 다시 확인" : "풀이 근거 부족"}`
                : "재시험 정답 · 근거 확인"}</small>
            <a className={styles.jump} href={"#" + nextId}>재시험 보기 ↓</a>
        </div>}
        <div key={index} className={styles.pair}>
            <ExampleWork lesson={base} second={false} />
            <ExampleWork lesson={lesson} id={nextId} key={scenario} second />
        </div>
        <div className={styles.ask}>
            <strong><BookOpen size={17} aria-hidden />다시 풀기 전에</strong>
            <p>{variant?.ask ?? lesson.ask}</p>
        </div>
        <small>단계 번호를 누르면 해당 줄의 획을 재생할 수 있습니다. 예시의 해설은 미리 작성했으며 계정에 저장되거나 AI로 전송되지 않습니다.</small>
    </section>;
}
