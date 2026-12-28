import { describe, expect, it, vi } from "vitest";
import { runPaletteCommand } from "./command-palette";
import { STUDENT_HOME_PATH } from "./navigation";

const COURSES_URL = "http://127.0.0.1:3186/estudiante/asignaturas";
const EXIT_REQUEST = "exit-request";
const HOME_URL = "http://127.0.0.1:3186/estudiante";

/**
 * Minimal double of HTMLDialogElement + OriginCoursesSelector's guard contract.
 * Mirrors WHATWG HTML §4.11.4 step 9: closing a modal dialog synchronously
 * restores focus to the element focused before showModal().
 */
function createGuardHarness(initialFocus: string) {
  const events = new EventTarget();
  const trace: string[] = [];
  let activeElement = initialFocus;
  let paletteOpen = false;
  let previouslyFocused: string | null = null;
  let confirmOpen = false;
  let confirmReturnFocus: string | null = null;
  let guardController: AbortController | null = null;
  let heldLeave: (() => void) | null = null;
  const pushed: Array<{ href: string; scroll: boolean }> = [];

  function openPalette() {
    previouslyFocused = activeElement;
    paletteOpen = true;
    activeElement = "palette-combobox";
    trace.push("palette:open");
  }

  function closePalette() {
    if (!paletteOpen) return;
    paletteOpen = false;
    if (activeElement === "palette-combobox" && previouslyFocused) {
      activeElement = previouslyFocused;
    }
    previouslyFocused = null;
    trace.push(`palette:close->focus:${activeElement}`);
  }

  function enableUnsavedGuard() {
    guardController?.abort();
    const controller = new AbortController();
    guardController = controller;
    events.addEventListener(
      EXIT_REQUEST,
      (event) => {
        event.preventDefault();
        heldLeave = (event as CustomEvent<() => void>).detail;
        if (!confirmOpen) {
          confirmReturnFocus = activeElement;
        }
        confirmOpen = true;
        activeElement = "confirm-leave-keep";
        trace.push(`confirm:open->returnFocus:${confirmReturnFocus}`);
      },
      { signal: controller.signal },
    );
  }

  function disableUnsavedGuard() {
    guardController?.abort();
    guardController = null;
  }

  function cancelConfirmLeave() {
    confirmOpen = false;
    activeElement = confirmReturnFocus ?? "search-input";
    confirmReturnFocus = null;
    trace.push(`confirm:cancel->focus:${activeElement}`);
  }

  function discardConfirmLeave() {
    confirmOpen = false;
    confirmReturnFocus = null;
    disableUnsavedGuard();
    heldLeave?.();
    heldLeave = null;
  }

  function choose(
    command: { href: string; reveal?: boolean },
    from = COURSES_URL,
  ) {
    return runPaletteCommand(command, {
      closeDialog: closePalette,
      locationHref: from,
      setHash: (hash) => trace.push(`hash:${hash}`),
      requestExit: (leave) =>
        events.dispatchEvent(
          new CustomEvent(EXIT_REQUEST, { cancelable: true, detail: leave }),
        ),
      revealEvidence: (same) => trace.push(`reveal:${same}`),
      push: (href, options) => {
        pushed.push({ href, scroll: options.scroll });
        trace.push(`push:${href}`);
      },
    });
  }

  return {
    trace,
    pushed,
    openPalette,
    enableUnsavedGuard,
    disableUnsavedGuard,
    cancelConfirmLeave,
    discardConfirmLeave,
    choose,
    state: () => ({
      activeElement,
      paletteOpen,
      confirmOpen,
      confirmReturnFocus,
    }),
  };
}

describe("runPaletteCommand (M6-13 R1)", () => {
  it("closes the palette before dispatching EXIT_REQUEST so cancel restores prior focus without navigation", () => {
    const h = createGuardHarness("checkbox:estadistica-ii");
    h.enableUnsavedGuard();
    h.openPalette();

    const outcome = h.choose({ href: STUDENT_HOME_PATH });

    expect(outcome).toBe("cancelled");
    expect(h.pushed).toEqual([]);
    expect(h.state()).toEqual({
      activeElement: "confirm-leave-keep",
      paletteOpen: false,
      confirmOpen: true,
      confirmReturnFocus: "checkbox:estadistica-ii",
    });

    h.cancelConfirmLeave();
    expect(h.state()).toEqual({
      activeElement: "checkbox:estadistica-ii",
      paletteOpen: false,
      confirmOpen: false,
      confirmReturnFocus: null,
    });
    expect(h.trace).toEqual([
      "palette:open",
      "palette:close->focus:checkbox:estadistica-ii",
      "confirm:open->returnFocus:checkbox:estadistica-ii",
      "confirm:cancel->focus:checkbox:estadistica-ii",
    ]);
  });

  it("navigates once on explicit discard and leaves no open dialog or guard", () => {
    const h = createGuardHarness("button:command-trigger-compact");
    h.enableUnsavedGuard();
    h.openPalette();

    expect(h.choose({ href: STUDENT_HOME_PATH })).toBe("cancelled");
    expect(h.pushed).toEqual([]);

    h.discardConfirmLeave();
    expect(h.pushed).toEqual([{ href: STUDENT_HOME_PATH, scroll: true }]);
    expect(h.state()).toMatchObject({
      paletteOpen: false,
      confirmOpen: false,
    });

    // After discard aborts the guard, a fresh request navigates directly.
    h.openPalette();
    expect(h.choose({ href: STUDENT_HOME_PATH })).toBe("pushed");
    expect(h.pushed).toHaveLength(2);
  });

  it("navigates directly to Home when clean or after saving/reverting releases the guard", () => {
    const h = createGuardHarness("checkbox:estadistica-ii");
    h.openPalette();

    expect(h.choose({ href: STUDENT_HOME_PATH })).toBe("pushed");
    expect(h.pushed).toEqual([{ href: STUDENT_HOME_PATH, scroll: true }]);
    expect(h.state()).toMatchObject({
      paletteOpen: false,
      confirmOpen: false,
    });

    // Enable and then release (simulating save or revert back to 5/30).
    h.enableUnsavedGuard();
    h.disableUnsavedGuard();
    h.openPalette();
    expect(h.choose({ href: STUDENT_HOME_PATH })).toBe("pushed");
    expect(h.pushed).toHaveLength(2);
  });

  it.each([
    "/estudiante/plan",
    "/estudiante/comparar",
    "/cuenta/seguridad",
    "/catalogo",
  ])("holds %s too and leads there on discard, not to Home", (href) => {
    const h = createGuardHarness("checkbox:estadistica-ii");
    h.enableUnsavedGuard();
    h.openPalette();

    expect(h.choose({ href })).toBe("cancelled");
    expect(h.pushed).toEqual([]);
    h.cancelConfirmLeave();
    expect(h.state().activeElement).toBe("checkbox:estadistica-ii");

    h.openPalette();
    expect(h.choose({ href })).toBe("cancelled");
    h.discardConfirmLeave();
    expect(h.pushed).toEqual([{ href, scroll: true }]);
  });

  it("reveals the evidence only once the departure is confirmed", () => {
    const h = createGuardHarness("checkbox:estadistica-ii");
    h.enableUnsavedGuard();
    h.openPalette();

    h.choose({ href: "/estudiante?destino=demo", reveal: true });
    expect(h.trace).not.toContain("reveal:false");
    h.discardConfirmLeave();
    expect(h.trace.slice(-2)).toEqual([
      "reveal:false",
      "push:/estudiante?destino=demo",
    ]);
    expect(h.pushed).toEqual([
      { href: "/estudiante?destino=demo", scroll: false },
    ]);
  });

  it("normalizes trailing slash on Home and ignores external origins", () => {
    const requestExit = vi.fn(() => false);
    const push = vi.fn();

    expect(
      runPaletteCommand(
        { href: "/estudiante/" },
        {
          closeDialog: vi.fn(),
          locationHref: COURSES_URL,
          setHash: vi.fn(),
          requestExit,
          revealEvidence: vi.fn(),
          push,
        },
      ),
    ).toBe("cancelled");
    expect(requestExit).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();

    expect(
      runPaletteCommand(
        { href: "https://example.invalid/estudiante" },
        {
          closeDialog: vi.fn(),
          locationHref: COURSES_URL,
          setHash: vi.fn(),
          requestExit,
          revealEvidence: vi.fn(),
          push,
        },
      ),
    ).toBe("pushed");
    expect(requestExit).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("preserves same-page hash, reveal, and already-on-Home semantics without dispatching or double pushing", () => {
    const requestExit = vi.fn(() => false);
    const push = vi.fn();
    const setHash = vi.fn();
    const revealEvidence = vi.fn();

    // Already on /estudiante -> Inicio is a no-op after closing palette.
    expect(
      runPaletteCommand(
        { href: STUDENT_HOME_PATH },
        {
          closeDialog: vi.fn(),
          locationHref: HOME_URL,
          setHash,
          requestExit,
          revealEvidence,
          push,
        },
      ),
    ).toBe("same");
    expect(requestExit).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();

    // Same-page hash without reveal updates hash directly.
    expect(
      runPaletteCommand(
        { href: "/estudiante#bloque-1" },
        {
          closeDialog: vi.fn(),
          locationHref: HOME_URL,
          setHash,
          requestExit,
          revealEvidence,
          push,
        },
      ),
    ).toBe("hash");
    expect(setHash).toHaveBeenCalledWith("#bloque-1");
    expect(requestExit).not.toHaveBeenCalled();

    // Reveal on same page calls revealEvidence(true) without pushing.
    expect(
      runPaletteCommand(
        { href: "/estudiante#celda-1", reveal: true },
        {
          closeDialog: vi.fn(),
          locationHref: HOME_URL,
          setHash,
          requestExit,
          revealEvidence,
          push,
        },
      ),
    ).toBe("same");
    expect(revealEvidence).toHaveBeenCalledWith(true);
    expect(push).not.toHaveBeenCalled();
    expect(requestExit).not.toHaveBeenCalled();

    // Cancelled Home command with reveal must not trigger revealEvidence.
    revealEvidence.mockClear();
    expect(
      runPaletteCommand(
        { href: "/estudiante?destino=demo", reveal: true },
        {
          closeDialog: vi.fn(),
          locationHref: COURSES_URL,
          setHash,
          requestExit,
          revealEvidence,
          push,
        },
      ),
    ).toBe("cancelled");
    expect(requestExit).toHaveBeenCalledTimes(1);
    expect(revealEvidence).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });
});
