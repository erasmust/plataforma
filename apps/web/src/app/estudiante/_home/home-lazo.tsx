/** Check of a finished step, in a 16 × 16 box. */
export function CheckMark() {
  return (
    <path
      d="M3.5 8.4l3 3 6-6.4"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

/** Where the three steps sit on the darker strand: start, crossing and end. */
const STOPS = [
  { x: 9, y: 79 },
  { x: 49.5, y: 59 },
  { x: 95, y: 63 },
] as const;

/**
 * The Lazo of the brand (`brand/logo/isotipo.svg`, same paths) as the route of
 * a first visit: the three real steps sit along it. Decorative: the list
 * beside it says the same in words.
 */
export function HomeLazo({ current }: { current: number }) {
  return (
    <svg
      viewBox="-2 2 107 92"
      aria-hidden="true"
      className="h-auto w-full max-w-60 md:max-w-88"
    >
      <circle cx="29" cy="20" r="10.3" className="fill-logo" />
      <circle cx="73" cy="14" r="10.3" className="fill-logo-coral" />
      <path
        className="fill-logo-coral"
        d="M3 57C1 51 8 47 12 52C27 75 37 79 51 52C65 25 80 24 97 45C101 50 96 55 91 52C77 42 75 43 65 64C49 97 15 93 3 57Z"
      />
      <path
        className="fill-logo"
        d="M3 78C13 39 34 21 56 54C71 77 78 74 92 60C96 56 102 60 99 66C84 94 63 90 43 65C31 50 25 57 14 82C11 89 1 86 3 78Z"
      />
      {STOPS.map(({ x, y }, index) => (
        <g
          key={x}
          transform={`translate(${x} ${y})`}
          className={index === current ? "text-on-action" : "text-accent-text"}
        >
          <circle
            r="7.6"
            strokeWidth="1.8"
            className={`stroke-accent-soft ${index === current ? "fill-action" : "fill-surface"}`}
          />
          {index < current ? (
            <g transform="scale(0.55) translate(-8 -8)">
              <CheckMark />
            </g>
          ) : (
            <text
              textAnchor="middle"
              dominantBaseline="central"
              fill="currentColor"
              className="font-data text-[7px] font-semibold"
            >
              {index + 1}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}
