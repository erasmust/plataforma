import { describe, expect, it } from "vitest";
import { FAILED_LINK_PATH, readSignInReturn } from "./failed-link";
import { safeNextPath } from "./safe-redirect";

describe("return path of a confirmation link that did not work", () => {
  it("shows the notice and goes on to the student area", () => {
    expect(readSignInReturn(safeNextPath(FAILED_LINK_PATH))).toEqual({
      next: "/estudiante",
      failedLink: true,
    });
  });

  it("leaves any other path as it is", () => {
    for (const path of ["/estudiante", "/estudiante?destino=a", "/equipo"])
      expect(readSignInReturn(path)).toEqual({ next: path, failedLink: false });
  });
});
