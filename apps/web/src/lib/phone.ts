export type Phone = "iphone" | "android";

type Browser = {
  userAgent: string;
  maxTouchPoints: number;
  /** Safari says so when the page was opened from the home screen. */
  standalone?: boolean;
};

/** Where Erasmust can still be installed, or null: a computer or done. */
export function phoneToInstallOn(
  browser: Browser,
  opensAsApp: boolean,
): Phone | null {
  if (opensAsApp || browser.standalone) return null;
  if (/Android/i.test(browser.userAgent)) return "android";
  if (/iPhone|iPad|iPod/.test(browser.userAgent)) return "iphone";
  // An iPad says that it is a Mac, and no Mac has a touch screen.
  return /Macintosh/.test(browser.userAgent) && browser.maxTouchPoints > 1
    ? "iphone"
    : null;
}
