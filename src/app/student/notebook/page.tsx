import Link from "next/link";
import { listStudentMistakeNotebooks } from "@/app/actions/studentAttempts";
import { formatKoreanDateTime } from "@/lib/pure";
import styles from "../../teacher/remediation/remediation.module.css";

export const dynamic = "force-dynamic";

export default async function StudentNotebooksPage() {
    const result = await listStudentMistakeNotebooks();
    return (
        <main id="main-content" className={styles.main}>
            <Link className={styles.link} href="/student/dashboard">← 내 학습</Link>
            <h1>나의 오답노트</h1>
            {result.status === "error" && <p role="alert">{result.message}</p>}
            {result.status === "loaded" && (
                result.attempts.length === 0 ? <p>아직 복습할 오답이나 미응답이 없습니다.</p> : (
                    <div className={styles.grid}>
                        {result.attempts.map(attempt => (
                            <article key={attempt.id} className={styles.card}>
                                <h2><Link className={styles.link} href={`/student/notebook/${encodeURIComponent(attempt.id)}`}>{attempt.title}</Link></h2>
                                <p>{formatKoreanDateTime(attempt.finishedAt)} · 오답·미응답 {attempt.missed}문항</p>
                            </article>
                        ))}
                    </div>
                )
            )}
        </main>
    );
}
