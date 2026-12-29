/**
 * erasmust isotipo (MA-06): the Lazo symbol (37) on its own, for narrow
 * places. Same drawing as in the logotipo; colours follow the theme tokens.
 * Without a label it is decoration, next to a text that already says it.
 */
export function Isotipo({
  label,
  size = 26,
}: {
  label: string;
  size?: number;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 6 103 86"
      width={size}
      height={(size * 86) / 103}
      role={label ? "img" : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
    >
      <circle cx="29" cy="20" r="10.3" style={{ fill: "var(--logo)" }} />
      <circle cx="73" cy="14" r="10.3" style={{ fill: "var(--logo-coral)" }} />
      <path
        style={{ fill: "var(--logo-coral)" }}
        d="M3 57C1 51 8 47 12 52C27 75 37 79 51 52C65 25 80 24 97 45C101 50 96 55 91 52C77 42 75 43 65 64C49 97 15 93 3 57Z"
      />
      <path
        style={{ fill: "var(--logo)" }}
        d="M3 78C13 39 34 21 56 54C71 77 78 74 92 60C96 56 102 60 99 66C84 94 63 90 43 65C31 50 25 57 14 82C11 89 1 86 3 78Z"
      />
    </svg>
  );
}
