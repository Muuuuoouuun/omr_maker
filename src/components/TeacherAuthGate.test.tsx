// @vitest-environment jsdom
import { useEffect } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
    createTeacherSession, hasTeacherSession, readTeacherSession, saveTeacherSessionSnapshot,
} from "@/lib/teacherSession";
import TeacherAuthGate from "./TeacherAuthGate";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const target = "/teacher/attempt/math-retake?view=report&question=18";
function teacher(id = "a") {
    return createTeacherSession("tkn_tabs_" + id.repeat(32), Date.now(), {
        teacherId: "teacher_" + id.repeat(16), organizationId: "pilot_org_" + id.repeat(24),
        organizationName: "테스트 학원", memberRole: "owner", plan: "academy",
        sessionAuthority: "account", accountSessionGeneration: 3,
    });
}

// The report checks its local session once in the effect keyed by the route.
// A late write cannot repair a failed check on an unchanged URL.
function Report({ open }: { open: (id?: string) => void }) {
    useEffect(() => { if (hasTeacherSession()) open(readTeacherSession()?.teacherId); }, [open]);
    return <p>재시험 18번</p>;
}

beforeEach(() => {
    vi.useFakeTimers();
    window.history.replaceState(null, "", target);
});

afterEach(() => {
    cleanup();
    vi.useRealTimers();
    window.sessionStorage.clear();
    window.history.replaceState(null, "", "/");
    router.replace.mockClear();
});

it.each(["empty", "different teacher"])("hydrates the signed teacher before a report opens in a tab with %s storage", state => {
    if (state !== "empty") saveTeacherSessionSnapshot(teacher("b"));
    const session = teacher();
    const open = vi.fn();
    render(<TeacherAuthGate initialSession={session}><Report open={open} /></TeacherAuthGate>);
    expect(open).toHaveBeenCalledExactlyOnceWith(session.teacherId);
    expect(readTeacherSession()).toEqual(session);
    act(() => { vi.advanceTimersByTime(1); });
    expect(open).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
});

it("does not recover a missing server session from browser storage and keeps the full report URL on login", () => {
    saveTeacherSessionSnapshot(teacher());
    const open = vi.fn();
    render(<TeacherAuthGate requireServerSession initialSession={null}><Report open={open} /></TeacherAuthGate>);
    act(() => { vi.advanceTimersByTime(1); });
    expect(open).not.toHaveBeenCalled();
    expect(screen.queryByText("재시험 18번")).toBeNull();
    expect(router.replace).toHaveBeenCalledWith("/?role=teacher&next=" + encodeURIComponent(target));
});

it("rejects an expired snapshot and does not extend the original expiry when a tab gains focus", () => {
    const session = { ...teacher(), expiresAt: Date.now() + 2000 };
    const open = vi.fn();
    const view = render(<TeacherAuthGate initialSession={session}><Report open={open} /></TeacherAuthGate>);
    act(() => { vi.advanceTimersByTime(1000); window.dispatchEvent(new Event("focus")); });
    expect(readTeacherSession()?.expiresAt).toBe(session.expiresAt);
    act(() => { vi.advanceTimersByTime(1300); });
    expect(screen.queryByText("재시험 18번")).toBeNull();
    expect(hasTeacherSession()).toBe(false);
    view.unmount();
    window.sessionStorage.clear();
    render(<TeacherAuthGate initialSession={session}><Report open={open} /></TeacherAuthGate>);
    act(() => { vi.advanceTimersByTime(1); });
    expect(open).toHaveBeenCalledTimes(1);
    expect(window.sessionStorage.length).toBe(0);
});
