import type { SVGProps } from "react";

const PATHS = {
  arrow: "M5 12h14m-5-5 5 5-5 5",
  back: "M19 12H5m5-5-5 5 5 5",
  check: "M5 12.5 10 17 19 7",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  expand: "M14 5h5v5M19 5l-6 6M10 19H5v-5M5 19l6-6",
  close: "M6 6l12 12M18 6 6 18",
  search: "M10.5 17.3a6.8 6.8 0 1 0 0-13.6 6.8 6.8 0 0 0 0 13.6zM16 16l5 5",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5a7.5 7.5 0 0 1 15 0",
  chevron: "M7 10l5 5 5-5",
  document: "M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6",
  bookmark: "M7 4h10v16l-5-4-5 4z",
  chat: "M5 5h14v11h-8l-4 4v-4H5zM8.5 9h7M8.5 12h4",
  alert: "M12 4 3 20h18zM12 10v4M12 17v.01",
  pin: "M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
} as const;

/** Line icons of the home, on a 24 × 24 box. Always beside a text. */
export function Icon({
  name,
  size = 16,
  strokeWidth = 1.6,
  ...props
}: { name: keyof typeof PATHS; size?: number } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
