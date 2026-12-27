"use client";

import { useEffect, useRef, useState } from "react";

type Thread = { key: string; path: string; from: number[]; to: number[] };

/**
 * Threads from the student's guide to every quote the analysis found in the
 * other one. They only draw what the text already says, so they are hidden
 * from assistive technology and absent without JavaScript or side by side.
 */
export function CitationThreads() {
  const svg = useRef<SVGSVGElement>(null);
  const [threads, setThreads] = useState<Thread[]>([]);

  useEffect(() => {
    const box = svg.current?.parentElement;
    if (!box) return;
    const draw = () => {
      const base = box.getBoundingClientRect();
      const source = box
        .querySelector("[data-thread-from]")
        ?.getBoundingClientRect();
      if (!source || !base.width) return setThreads([]);
      const x1 = source.right - base.left;
      const y1 = source.top + source.height / 2 - base.top;
      setThreads(
        [...box.querySelectorAll<HTMLElement>("[data-thread-to]")].flatMap(
          (row) => {
            const end = row.getBoundingClientRect();
            const x2 = end.left - base.left;
            const y2 = end.top + end.height / 2 - base.top;
            // One above the other: nothing to cross.
            if (x2 <= x1) return [];
            const m = (x1 + x2) / 2;
            return {
              key: row.dataset.threadTo ?? "",
              path: `M${x1},${y1} C${m},${y1} ${m},${y2} ${x2},${y2}`,
              from: [x1, y1],
              to: [x2, y2],
            };
          },
        ),
      );
    };
    draw();
    const watch = new ResizeObserver(draw);
    watch.observe(box);
    for (const card of box.querySelectorAll("figure")) watch.observe(card);
    return () => watch.disconnect();
  }, []);

  return (
    <svg
      ref={svg}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 size-full overflow-visible"
    >
      {threads.map((thread) => (
        <g key={thread.key} className="text-status-recommended-bar">
          <path
            d={thread.path}
            pathLength={1}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeOpacity={0.6}
            className="motor-thread"
          />
          <circle
            cx={thread.from[0]}
            cy={thread.from[1]}
            r={3.5}
            fill="currentColor"
          />
          <circle
            cx={thread.to[0]}
            cy={thread.to[1]}
            r={3.5}
            fill="currentColor"
          />
        </g>
      ))}
    </svg>
  );
}
