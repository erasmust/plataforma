import { cn } from "../../lib/utils";
import type { LandingMediaVariant } from "./landing-media";

interface LandingMediaFrameProps {
  src: string | null;
  alt: string;
  variant: LandingMediaVariant;
  className?: string;
  imgClassName?: string;
  objectPosition?: string;
  priority?: boolean;
  eager?: boolean;
  decorative?: boolean;
}

/**
 * Renders real photography when `src` is provided in `landing-media.ts`, or a
 * clean architectural SVG plate built exclusively with MA-04 CSS variables
 * (zero gradients, zero shadows, zero hardcoded hex colours, zero text).
 */
export function LandingMediaFrame({
  src,
  alt,
  variant,
  className,
  imgClassName,
  objectPosition,
  priority = false,
  eager = false,
  decorative = false,
}: LandingMediaFrameProps) {
  if (src) {
    return (
      <div className={cn("relative h-full w-full overflow-hidden", className)}>
        {/* biome-ignore lint/performance/noImgElement: supports zero-config local drop-in assets in public/images/landing/ */}
        <img
          src={src}
          alt={decorative ? "" : alt}
          aria-hidden={decorative || undefined}
          loading={priority || eager ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : undefined}
          decoding="async"
          className={cn("h-full w-full object-cover", imgClassName)}
          style={objectPosition ? { objectPosition } : undefined}
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative h-full w-full overflow-hidden bg-stone",
        className,
      )}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 1200 900"
        preserveAspectRatio="xMidYMid slice"
        role={decorative ? undefined : "img"}
        aria-label={decorative ? undefined : alt}
        aria-hidden={decorative || undefined}
        className={cn("h-full w-full", imgClassName)}
      >
        <ArchitecturalPlate variant={variant} />
      </svg>
    </div>
  );
}

function ArchitecturalPlate({ variant }: { variant: LandingMediaVariant }) {
  switch (variant) {
    case "cloister-arches":
      return (
        <g>
          <rect
            width="1200"
            height="900"
            style={{ fill: "var(--background)" }}
          />
          <rect
            x="72"
            y="72"
            width="1056"
            height="756"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="160"
            y="140"
            width="240"
            height="620"
            style={{ fill: "var(--stone)" }}
          />
          <rect
            x="480"
            y="140"
            width="240"
            height="620"
            style={{ fill: "var(--stone)" }}
          />
          <rect
            x="800"
            y="140"
            width="240"
            height="620"
            style={{ fill: "var(--stone)" }}
          />
          <path
            d="M160 360 A120 120 0 0 1 400 360 L400 760 L160 760 Z"
            style={{
              fill: "var(--background)",
              stroke: "var(--border-strong)",
              strokeWidth: 1.5,
            }}
          />
          <path
            d="M480 360 A120 120 0 0 1 720 360 L720 760 L480 760 Z"
            style={{
              fill: "var(--background)",
              stroke: "var(--border-strong)",
              strokeWidth: 1.5,
            }}
          />
          <path
            d="M800 360 A120 120 0 0 1 1040 360 L1040 760 L800 760 Z"
            style={{
              fill: "var(--background)",
              stroke: "var(--border-strong)",
              strokeWidth: 1.5,
            }}
          />
          <rect
            x="556"
            y="430"
            width="88"
            height="210"
            style={{ fill: "var(--action)", opacity: 0.72 }}
          />
          <line
            x1="72"
            y1="360"
            x2="1128"
            y2="360"
            style={{ stroke: "var(--art)", strokeWidth: 1, opacity: 0.7 }}
          />
          <line
            x1="600"
            y1="72"
            x2="600"
            y2="828"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <circle
            cx="600"
            cy="360"
            r="196"
            fill="none"
            style={{
              stroke: "var(--coral)",
              strokeWidth: 1,
              opacity: 0.55,
            }}
          />
        </g>
      );

    case "campus-courtyard":
      return (
        <g>
          <rect
            width="1200"
            height="900"
            style={{ fill: "var(--background)" }}
          />
          <rect
            x="96"
            y="96"
            width="1008"
            height="708"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="180"
            y="180"
            width="840"
            height="540"
            style={{
              fill: "var(--stone)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="320"
            y="280"
            width="560"
            height="340"
            style={{
              fill: "var(--background)",
              stroke: "var(--border-strong)",
              strokeWidth: 1.5,
            }}
          />
          <circle
            cx="600"
            cy="450"
            r="116"
            style={{
              fill: "var(--surface)",
              stroke: "var(--art)",
              strokeWidth: 1.5,
            }}
          />
          <rect
            x="568"
            y="418"
            width="64"
            height="64"
            style={{ fill: "var(--action)", opacity: 0.8 }}
          />
          <line
            x1="96"
            y1="450"
            x2="1104"
            y2="450"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <line
            x1="600"
            y1="96"
            x2="600"
            y2="804"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <line
            x1="180"
            y1="180"
            x2="320"
            y2="280"
            style={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
          />
          <line
            x1="1020"
            y1="180"
            x2="880"
            y2="280"
            style={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
          />
          <line
            x1="180"
            y1="720"
            x2="320"
            y2="620"
            style={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
          />
          <line
            x1="1020"
            y1="720"
            x2="880"
            y2="620"
            style={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
          />
        </g>
      );

    case "reading-room":
      return (
        <g>
          <rect
            width="1200"
            height="900"
            style={{ fill: "var(--background)" }}
          />
          <rect
            x="80"
            y="100"
            width="500"
            height="700"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="620"
            y="100"
            width="500"
            height="700"
            style={{
              fill: "var(--stone)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <path
            d="M160 440 A170 170 0 0 1 500 440"
            fill="none"
            style={{ stroke: "var(--art)", strokeWidth: 1.5 }}
          />
          <rect
            x="160"
            y="440"
            width="340"
            height="280"
            style={{
              fill: "var(--background)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="700"
            y="200"
            width="340"
            height="18"
            style={{ fill: "var(--action)", opacity: 0.78 }}
          />
          <rect
            x="700"
            y="260"
            width="280"
            height="10"
            style={{ fill: "var(--border-strong)" }}
          />
          <rect
            x="700"
            y="296"
            width="320"
            height="10"
            style={{ fill: "var(--border-strong)" }}
          />
          <rect
            x="700"
            y="332"
            width="240"
            height="10"
            style={{ fill: "var(--border-strong)" }}
          />
          <rect
            x="700"
            y="430"
            width="340"
            height="290"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <line
            x1="870"
            y1="430"
            x2="870"
            y2="720"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <line
            x1="700"
            y1="575"
            x2="1040"
            y2="575"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
        </g>
      );

    case "study-grid":
      return (
        <g>
          <rect width="1200" height="900" style={{ fill: "var(--stone)" }} />
          <rect
            x="110"
            y="90"
            width="980"
            height="720"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <line
            x1="355"
            y1="90"
            x2="355"
            y2="810"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <line
            x1="600"
            y1="90"
            x2="600"
            y2="810"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <line
            x1="845"
            y1="90"
            x2="845"
            y2="810"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <line
            x1="110"
            y1="270"
            x2="1090"
            y2="270"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <line
            x1="110"
            y1="450"
            x2="1090"
            y2="450"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <line
            x1="110"
            y1="630"
            x2="1090"
            y2="630"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <rect
            x="355"
            y="270"
            width="245"
            height="180"
            style={{ fill: "var(--accent-soft)" }}
          />
          <rect
            x="600"
            y="450"
            width="245"
            height="180"
            style={{ fill: "var(--stone)" }}
          />
          <circle
            cx="477"
            cy="360"
            r="52"
            fill="none"
            style={{ stroke: "var(--action)", strokeWidth: 1.5 }}
          />
          <circle
            cx="722"
            cy="540"
            r="52"
            fill="none"
            style={{ stroke: "var(--art)", strokeWidth: 1.5 }}
          />
          <line
            x1="355"
            y1="630"
            x2="845"
            y2="270"
            style={{ stroke: "var(--art)", strokeWidth: 1, opacity: 0.7 }}
          />
        </g>
      );

    case "syllabus-columns":
      return (
        <g>
          <rect width="1200" height="900" style={{ fill: "var(--surface)" }} />
          <rect
            x="100"
            y="100"
            width="450"
            height="700"
            style={{
              fill: "var(--background)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="650"
            y="100"
            width="450"
            height="700"
            style={{
              fill: "var(--stone)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <line
            x1="160"
            y1="220"
            x2="490"
            y2="220"
            style={{ stroke: "var(--action)", strokeWidth: 2 }}
          />
          <line
            x1="710"
            y1="220"
            x2="1040"
            y2="220"
            style={{ stroke: "var(--art)", strokeWidth: 2 }}
          />
          <rect
            x="160"
            y="280"
            width="330"
            height="90"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="710"
            y="280"
            width="330"
            height="90"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="160"
            y="410"
            width="330"
            height="90"
            style={{
              fill: "var(--accent-soft)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="710"
            y="410"
            width="330"
            height="90"
            style={{
              fill: "var(--surface)",
              stroke: "var(--art)",
              strokeWidth: 1.5,
            }}
          />
          <rect
            x="160"
            y="540"
            width="330"
            height="90"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="710"
            y="540"
            width="330"
            height="90"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <line
            x1="490"
            y1="455"
            x2="710"
            y2="455"
            style={{ stroke: "var(--action)", strokeWidth: 1.5 }}
          />
          <circle
            cx="600"
            cy="455"
            r="18"
            style={{
              fill: "var(--surface)",
              stroke: "var(--art)",
              strokeWidth: 1.5,
            }}
          />
        </g>
      );

    case "corridor-perspective":
      return (
        <g>
          <rect
            width="1200"
            height="900"
            style={{ fill: "var(--background)" }}
          />
          <polygon
            points="0,0 1200,0 960,220 240,220"
            style={{ fill: "var(--stone)" }}
          />
          <polygon
            points="0,900 1200,900 960,680 240,680"
            style={{ fill: "var(--stone)" }}
          />
          <rect
            x="240"
            y="220"
            width="720"
            height="460"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="380"
            y="305"
            width="440"
            height="290"
            style={{
              fill: "var(--background)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="490"
            y="368"
            width="220"
            height="164"
            style={{
              fill: "var(--stone)",
              stroke: "var(--art)",
              strokeWidth: 1.5,
            }}
          />
          <line
            x1="0"
            y1="0"
            x2="490"
            y2="368"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <line
            x1="1200"
            y1="0"
            x2="710"
            y2="368"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <line
            x1="0"
            y1="900"
            x2="490"
            y2="532"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <line
            x1="1200"
            y1="900"
            x2="710"
            y2="532"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <rect
            x="570"
            y="412"
            width="60"
            height="120"
            style={{ fill: "var(--action)", opacity: 0.78 }}
          />
        </g>
      );

    case "editorial-atlas":
      return (
        <g>
          <rect width="1200" height="900" style={{ fill: "var(--stone)" }} />
          <rect
            x="90"
            y="90"
            width="1020"
            height="720"
            style={{
              fill: "var(--background)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <circle
            cx="600"
            cy="450"
            r="270"
            fill="none"
            style={{ stroke: "var(--border-strong)", strokeWidth: 1.5 }}
          />
          <circle
            cx="600"
            cy="450"
            r="180"
            fill="none"
            style={{ stroke: "var(--art)", strokeWidth: 1 }}
          />
          <ellipse
            cx="600"
            cy="450"
            rx="110"
            ry="270"
            fill="none"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <ellipse
            cx="600"
            cy="450"
            rx="270"
            ry="105"
            fill="none"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <line
            x1="90"
            y1="450"
            x2="1110"
            y2="450"
            style={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
          />
          <line
            x1="600"
            y1="90"
            x2="600"
            y2="810"
            style={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
          />
          <circle cx="468" cy="378" r="10" style={{ fill: "var(--action)" }} />
          <circle cx="742" cy="488" r="10" style={{ fill: "var(--art)" }} />
          <line
            x1="468"
            y1="378"
            x2="742"
            y2="488"
            style={{ stroke: "var(--action)", strokeWidth: 1.5 }}
          />
        </g>
      );

    case "faculty-facade":
      return (
        <g>
          <rect width="1200" height="900" style={{ fill: "var(--surface)" }} />
          <rect
            x="120"
            y="140"
            width="960"
            height="620"
            style={{
              fill: "var(--stone)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <polygon
            points="120,250 600,110 1080,250"
            style={{
              fill: "var(--background)",
              stroke: "var(--border-strong)",
              strokeWidth: 1.5,
            }}
          />
          <rect
            x="200"
            y="290"
            width="90"
            height="430"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="380"
            y="290"
            width="90"
            height="430"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="555"
            y="290"
            width="90"
            height="430"
            style={{ fill: "var(--action)", opacity: 0.78 }}
          />
          <rect
            x="730"
            y="290"
            width="90"
            height="430"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="910"
            y="290"
            width="90"
            height="430"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <line
            x1="120"
            y1="250"
            x2="1080"
            y2="250"
            style={{ stroke: "var(--art)", strokeWidth: 2 }}
          />
          <line
            x1="120"
            y1="720"
            x2="1080"
            y2="720"
            style={{ stroke: "var(--border-strong)", strokeWidth: 1.5 }}
          />
        </g>
      );

    case "archive-foliage":
      return (
        <g>
          <rect
            width="1200"
            height="900"
            style={{ fill: "var(--background)" }}
          />
          <rect
            x="100"
            y="100"
            width="1000"
            height="700"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="160"
            y="170"
            width="880"
            height="110"
            style={{
              fill: "var(--stone)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="160"
            y="320"
            width="880"
            height="110"
            style={{
              fill: "var(--stone)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="160"
            y="470"
            width="880"
            height="110"
            style={{
              fill: "var(--stone)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="160"
            y="620"
            width="880"
            height="110"
            style={{
              fill: "var(--stone)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="200"
            y="196"
            width="180"
            height="58"
            style={{ fill: "var(--action)", opacity: 0.78 }}
          />
          <rect
            x="420"
            y="346"
            width="240"
            height="58"
            style={{
              fill: "var(--background)",
              stroke: "var(--art)",
              strokeWidth: 1.5,
            }}
          />
          <rect
            x="700"
            y="496"
            width="280"
            height="58"
            style={{
              fill: "var(--background)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
        </g>
      );

    case "desk-blueprint":
      return (
        <g>
          <rect width="1200" height="900" style={{ fill: "var(--stone)" }} />
          <rect
            x="80"
            y="80"
            width="1040"
            height="740"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="150"
            y="160"
            width="420"
            height="580"
            style={{
              fill: "var(--background)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="630"
            y="160"
            width="420"
            height="270"
            style={{
              fill: "var(--stone)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <rect
            x="630"
            y="470"
            width="420"
            height="270"
            style={{
              fill: "var(--background)",
              stroke: "var(--border)",
              strokeWidth: 1,
            }}
          />
          <path
            d="M220 520 A140 140 0 0 1 500 520"
            fill="none"
            style={{ stroke: "var(--art)", strokeWidth: 1.5 }}
          />
          <rect
            x="220"
            y="230"
            width="160"
            height="24"
            style={{ fill: "var(--action)" }}
          />
          <line
            x1="690"
            y1="295"
            x2="990"
            y2="295"
            style={{ stroke: "var(--art)", strokeWidth: 1.5 }}
          />
          <line
            x1="840"
            y1="190"
            x2="840"
            y2="400"
            style={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
          />
        </g>
      );

    case "library-stacks":
      return (
        <g>
          <rect width="1200" height="900" style={{ fill: "var(--surface)" }} />
          <rect
            x="72"
            y="72"
            width="1056"
            height="756"
            style={{
              fill: "var(--background)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          {[180, 340, 500, 660, 820, 980].map((x) => (
            <line
              key={x}
              x1={x}
              y1="72"
              x2={x}
              y2="828"
              style={{ stroke: "var(--border)", strokeWidth: 1 }}
            />
          ))}
          {[220, 380, 540, 700].map((y) => (
            <line
              key={y}
              x1="72"
              y1={y}
              x2="1128"
              y2={y}
              style={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
            />
          ))}
          <rect
            x="180"
            y="220"
            width="160"
            height="160"
            style={{ fill: "var(--stone)" }}
          />
          <rect
            x="500"
            y="380"
            width="160"
            height="160"
            style={{ fill: "var(--action)", opacity: 0.8 }}
          />
          <rect
            x="820"
            y="220"
            width="160"
            height="320"
            style={{
              fill: "var(--surface)",
              stroke: "var(--art)",
              strokeWidth: 1.5,
            }}
          />
          <circle
            cx="580"
            cy="460"
            r="210"
            fill="none"
            style={{ stroke: "var(--art)", strokeWidth: 1, opacity: 0.65 }}
          />
        </g>
      );

    case "seminar-hall":
      return (
        <g>
          <rect
            width="1200"
            height="900"
            style={{ fill: "var(--background)" }}
          />
          <rect
            x="120"
            y="120"
            width="960"
            height="660"
            style={{
              fill: "var(--surface)",
              stroke: "var(--border-strong)",
              strokeWidth: 1,
            }}
          />
          <path
            d="M240 660 A360 360 0 0 1 960 660"
            fill="none"
            style={{ stroke: "var(--border-strong)", strokeWidth: 1.5 }}
          />
          <path
            d="M340 660 A260 260 0 0 1 860 660"
            fill="none"
            style={{ stroke: "var(--art)", strokeWidth: 1.5 }}
          />
          <path
            d="M440 660 A160 160 0 0 1 760 660"
            fill="none"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
          <rect
            x="540"
            y="590"
            width="120"
            height="70"
            style={{ fill: "var(--action)", opacity: 0.8 }}
          />
          <line
            x1="120"
            y1="660"
            x2="1080"
            y2="660"
            style={{ stroke: "var(--border-strong)", strokeWidth: 1 }}
          />
          <line
            x1="600"
            y1="120"
            x2="600"
            y2="780"
            style={{ stroke: "var(--border)", strokeWidth: 1 }}
          />
        </g>
      );
  }
}
