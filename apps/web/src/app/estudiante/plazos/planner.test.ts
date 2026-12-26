import { expect, it, vi } from "vitest";
import { revealDetail } from "./planner";

it.each([true, false])(
  "moves focus to the deadline with motion allowed = %s",
  (allowed) => {
    const panel = { animate: vi.fn(), focus: vi.fn(), scrollIntoView: vi.fn() };
    revealDetail(panel, allowed);
    expect(panel.focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(panel.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    if (allowed)
      expect(panel.animate).toHaveBeenCalledWith(
        [
          { backgroundColor: "var(--accent-soft)" },
          { backgroundColor: "transparent" },
        ],
        400,
      );
    else expect(panel.animate).not.toHaveBeenCalled();
  },
);
