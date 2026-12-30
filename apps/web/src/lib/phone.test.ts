import { describe, expect, it } from "vitest";
import { phoneToInstallOn } from "./phone";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1";
const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

describe("phoneToInstallOn", () => {
  it.each([
    ["an iPhone", IPHONE, 5, "iphone"],
    ["an iPad, which says it is a Mac", MAC, 5, "iphone"],
    ["Android", ANDROID, 5, "android"],
    ["a Mac", MAC, 0, null],
    ["a Windows computer with a touch screen", WINDOWS, 10, null],
  ] as const)("knows %s", (_, userAgent, maxTouchPoints, expected) => {
    expect(phoneToInstallOn({ userAgent, maxTouchPoints }, false)).toBe(
      expected,
    );
  });

  it("has nothing to say inside the installed app", () => {
    const iphone = { userAgent: IPHONE, maxTouchPoints: 5 };
    expect(phoneToInstallOn(iphone, true)).toBeNull();
    expect(phoneToInstallOn({ ...iphone, standalone: true }, false)).toBeNull();
  });
});
