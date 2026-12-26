"use client";

import { useEffect, useState } from "react";

/**
 * On a phone, the balance of the proposal stays at hand (M6-11, block 4;
 * ficha section 6): once the bar at the top scrolls out of view, a compact
 * strip with the same figures stays at the bottom and leads back to it.
 * Hidden from md up, where the bar and the checks are side by side.
 */
export function MobileBalance({
  barId,
  summary,
  label,
}: {
  barId: string;
  /** «Origen 24,0 · Destino 24,0 · Diferencia 0,0 ECTS». */
  summary: string;
  /** «Ver el balance». */
  label: string;
}) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const bar = document.getElementById(barId);
    if (!bar) return;
    const observer = new IntersectionObserver(([entry]) => {
      setShow(
        entry !== undefined &&
          !entry.isIntersecting &&
          entry.boundingClientRect.top < 0,
      );
    });
    observer.observe(bar);
    return () => observer.disconnect();
  }, [barId]);
  if (!show) return null;
  return (
    <div className="fixed inset-x-3 bottom-3 z-30 md:hidden">
      <a
        href={`#${barId}`}
        className="flex items-center justify-between gap-3 rounded-xl border bg-surface px-4 py-3 font-data text-[12.5px] text-foreground shadow-lg [font-variant-numeric:tabular-nums] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <span className="min-w-0 text-pretty">{summary}</span>
        <span className="shrink-0 font-sans text-xs font-medium text-accent-text">
          {label}
        </span>
      </a>
    </div>
  );
}
