"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { cn } from "../../../../lib/utils";
import { Icon } from "../../_home/icons";
import {
  MAP_STATUSES,
  type MapStatus,
  pinLabel,
  STATUS_DOT,
  type statusCounts,
} from "./map";

/**
 * The map of Destinos (M7-05). The server already draws it framed on the
 * destinations: its size and place are CSS, so nothing jumps when the script
 * arrives and it can be read without it. The script adds zoom and dragging,
 * and hides the names that would cover a better one.
 */

export type MapPin = {
  code: string;
  name: string;
  count: number;
  /** The best of its destinations. */
  status: MapStatus;
  statuses: ReturnType<typeof statusCounts>;
  x: number;
  y: number;
  href: string;
};

const SIZE = 1000;
const MAX_ZOOM = 5;
const MAP = "/images/map/europe.svg";

const LAND: Record<MapStatus, string> = {
  encaja: "fill-[color-mix(in_srgb,var(--fit-partial)_55%,var(--surface))]",
  aclarar: "fill-status-conditional-bg",
  sin_candidata: "fill-surface",
  sin_evaluar: "fill-surface",
  analizando: "fill-surface",
  sin_analizar: "fill-surface",
};
const CONTROL =
  "flex size-11 items-center justify-center text-foreground hover:bg-soft disabled:opacity-35 disabled:hover:bg-transparent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:pointer-fine:size-[38px]";

export function MapPane({
  pins,
  origin,
  frame,
  selected,
  closeHref,
  legend,
  className,
  children,
}: {
  pins: readonly MapPin[];
  origin: { code: string; name: string; x: number; y: number } | null;
  frame: { cx: number; cy: number; width: number; height: number };
  /** Code of the open country. */
  selected: string | null;
  /** The same page without the open country. */
  closeHref: string;
  legend: ReactNode;
  className?: string;
  /** The card of the open country. */
  children?: ReactNode;
}) {
  const t = useTranslations("StudentMap");
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ z: 1, cx: frame.cx, cy: frame.cy });
  const [dragging, setDragging] = useState(false);
  const moved = view.z !== 1 || view.cx !== frame.cx || view.cy !== frame.cy;

  /** Pixels per unit, and the centre that is really seen at the edges. */
  const measure = useCallback(() => {
    const [outer, inner] = [box.current, layer.current];
    if (!outer || !inner) return null;
    const [o, i] = [
      outer.getBoundingClientRect(),
      inner.getBoundingClientRect(),
    ];
    const k = i.width / SIZE;
    return {
      k,
      left: i.left,
      top: i.top,
      cx: (o.left + o.width / 2 - i.left) / k,
      cy: (o.top + o.height / 2 - i.top) / k,
    };
  }, []);

  const zoom = useCallback(
    (factor: number, at?: { x: number; y: number }) => {
      const m = measure();
      if (!m) return;
      setView((v) => {
        const z = Math.max(1, Math.min(MAX_ZOOM, v.z * factor));
        const f = z / v.z;
        // The point under the pointer stays under it.
        const x = at ? (at.x - m.left) / m.k : m.cx;
        const y = at ? (at.y - m.top) / m.k : m.cy;
        return { z, cx: x - (x - m.cx) / f, cy: y - (y - m.cy) / f };
      });
    },
    [measure],
  );

  // Pinch and Ctrl+wheel zoom; the plain wheel goes on scrolling the page.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoom(Math.exp(-event.deltaY * 0.01), {
        x: event.clientX,
        y: event.clientY,
      });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [zoom]);

  // Names never cover each other: the best status keeps its own.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again when any of these moves the names
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const settle = () => {
      const labels = [
        ...el.querySelectorAll<HTMLElement>("[data-map-label]"),
      ].sort((a, b) => Number(a.dataset.mapLabel) - Number(b.dataset.mapLabel));
      const taken = [
        ...(root.current?.querySelectorAll<HTMLElement>("[data-map-solid]") ??
          []),
      ].map((e) => e.getBoundingClientRect());
      const edge = el.getBoundingClientRect();
      for (const label of labels) {
        const sides = ["right", "left", "top", "bottom"];
        const fits = sides.some((side) => {
          label.dataset.side = side;
          const r = label.getBoundingClientRect();
          if (
            r.left < edge.left + 4 ||
            r.right > edge.right - 4 ||
            r.top < edge.top + 4 ||
            r.bottom > edge.bottom - 4 ||
            taken.some(
              (o) =>
                r.left < o.right + 2 &&
                r.right > o.left - 2 &&
                r.top < o.bottom + 2 &&
                r.bottom > o.top - 2,
            )
          )
            return false;
          taken.push(r);
          return true;
        });
        label.dataset.hidden = String(!fits);
      }
    };
    settle();
    const watch = new ResizeObserver(settle);
    watch.observe(el);
    if (card.current) watch.observe(card.current);
    if (layer.current) watch.observe(layer.current);
    // The names change width with their typeface.
    let gone = false;
    document.fonts.ready.then(() => {
      if (!gone) settle();
    });
    return () => {
      gone = true;
      watch.disconnect();
    };
  }, [view, pins, origin, selected]);

  // The card takes the focus when it opens, and its country gets it back.
  const last = useRef(selected);
  useEffect(() => {
    const before = last.current;
    last.current = selected;
    if (before === selected) return;
    if (selected) card.current?.focus();
    else if (document.activeElement === document.body)
      root.current
        ?.querySelector<HTMLElement>(`[data-map-pin="${before}"]`)
        ?.focus();
  }, [selected]);

  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    cx: number;
    cy: number;
  } | null>(null);
  const drop = (event: { pointerId: number }) => {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
  };
  const style = {
    "--k": `calc(max(min(100cqw / ${frame.width}, 100cqh / ${frame.height}), 100cqw / ${SIZE}, 100cqh / ${SIZE}) * ${view.z.toFixed(4)})`,
    width: `calc(var(--k) * ${SIZE})`,
    height: `calc(var(--k) * ${SIZE})`,
    left: `clamp(100cqw - var(--k) * ${SIZE}, 50cqw - var(--k) * ${view.cx.toFixed(2)}, 0px)`,
    top: `clamp(100cqh - var(--k) * ${SIZE}, 50cqh - var(--k) * ${view.cy.toFixed(2)}, 0px)`,
  } as CSSProperties;
  const place = ({ x, y }: { x: number; y: number }) => ({
    left: `${x / 10}%`,
    top: `${y / 10}%`,
  });

  const openPin = pins.find((p) => p.code === selected);
  return (
    // The list beside it says the same: the map is one more way to read it.
    <section
      ref={root}
      aria-label={t("mapLabel")}
      className={cn("relative overflow-hidden bg-tint", className)}
    >
      <div
        ref={box}
        className={cn(
          "absolute inset-0 overflow-hidden select-none [container-type:size]",
          dragging ? "cursor-grabbing" : "cursor-grab",
          // At its first size a finger still scrolls the page.
          view.z > 1 ? "touch-none" : "touch-pan-y",
        )}
        onPointerDown={(event) => {
          // Only the first finger moves it.
          if (
            event.button ||
            drag.current ||
            (event.target as Element).closest("a,button")
          )
            return;
          const m = measure();
          if (!m) return;
          drag.current = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            cx: m.cx,
            cy: m.cy,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const from = drag.current;
          const m = from?.id === event.pointerId && measure();
          if (!from || !m) return;
          const [dx, dy] = [event.clientX - from.x, event.clientY - from.y];
          if (!dragging && Math.hypot(dx, dy) < 4) return;
          setDragging(true);
          setView((v) => ({
            ...v,
            cx: from.cx - dx / m.k,
            cy: from.cy - dy / m.k,
          }));
        }}
        onPointerUp={drop}
        onPointerCancel={drop}
      >
        <div ref={layer} className="absolute" style={style}>
          <svg
            viewBox={`0 0 ${SIZE} ${SIZE}`}
            aria-hidden="true"
            className="absolute inset-0 size-full"
          >
            <use
              href={`${MAP}#land`}
              className="fill-soft stroke-border-strong"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
            {pins.map((pin) => (
              <use
                key={pin.code}
                href={`${MAP}#${pin.code}`}
                className={cn("stroke-border-strong", LAND[pin.status])}
                strokeWidth={1}
              />
            ))}
            {origin
              ? pins
                  .filter(
                    (p) => p.status === "encaja" && p.code !== origin.code,
                  )
                  .map((p) => {
                    const [mx, my] = [
                      (p.x + origin.x) / 2,
                      (p.y + origin.y) / 2,
                    ];
                    // Bends to the north, a fifth of its length.
                    const bend = Math.hypot(p.x - origin.x, p.y - origin.y) / 5;
                    return (
                      <path
                        key={p.code}
                        d={`M${origin.x} ${origin.y}Q${mx} ${my - bend} ${p.x} ${p.y}`}
                        fill="none"
                        className="stroke-accent-text"
                        strokeWidth={1.6}
                        vectorEffect="non-scaling-stroke"
                      />
                    );
                  })
              : null}
          </svg>
          {origin ? (
            <span
              className="pointer-events-none absolute z-20 -translate-1/2"
              style={place(origin)}
            >
              <span
                data-map-solid=""
                className="block size-3.5 rounded-full border-2 border-surface bg-coral shadow-sm"
              />
              <MapLabel order={-1} tone="origin">
                {t("origin")}
                <span className="sr-only">: {origin.name}</span>
              </MapLabel>
            </span>
          ) : null}
          <ul>
            {pins.map((pin) => {
              const open = pin.code === selected;
              const good = pin.status === "encaja" || pin.status === "aclarar";
              return (
                <li
                  key={pin.code}
                  className={cn(
                    "absolute -translate-1/2 hover:z-30 focus-within:z-30",
                    open ? "z-20" : good ? "z-10" : "",
                  )}
                  // The country of the student keeps both marks apart.
                  style={place(
                    pin.code === origin?.code ? { ...pin, y: pin.y + 24 } : pin,
                  )}
                >
                  <Link
                    href={pin.href}
                    scroll={false}
                    draggable={false}
                    data-map-pin={pin.code}
                    aria-current={open ? "true" : undefined}
                    className="group/pin relative flex size-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring md:pointer-fine:size-7"
                  >
                    <span
                      data-map-solid=""
                      data-swatch=""
                      className={cn(
                        "block rounded-full shadow-sm ring-2 ring-surface transition-transform group-hover/pin:scale-125 motion-reduce:transition-none",
                        good ? "size-3.5" : "size-2.5",
                        open && "scale-125 ring-accent-text",
                        STATUS_DOT[pin.status],
                      )}
                    />
                    <MapLabel
                      order={
                        open
                          ? -2
                          : MAP_STATUSES.indexOf(pin.status) * 100 - pin.count
                      }
                      tone={good || open ? "card" : "plain"}
                    >
                      {pin.name}
                      <span className="font-normal text-muted-foreground">
                        {" "}
                        <span aria-hidden="true">{pin.count}</span>
                        <span className="sr-only">
                          {pinLabel(pin.statuses, t)}
                        </span>
                      </span>
                    </MapLabel>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      <div
        data-map-solid=""
        className="absolute top-4 right-4 z-30 flex flex-col divide-y overflow-hidden rounded-[9px] border bg-surface shadow-md noscript:hidden"
      >
        <button
          type="button"
          onClick={() => zoom(1.5)}
          disabled={view.z >= MAX_ZOOM}
          className={CONTROL}
        >
          <Icon name="plus" size={17} />
          <span className="sr-only">{t("zoomIn")}</span>
        </button>
        <button
          type="button"
          onClick={() => zoom(1 / 1.5)}
          disabled={view.z <= 1}
          className={CONTROL}
        >
          <Icon name="minus" size={17} />
          <span className="sr-only">{t("zoomOut")}</span>
        </button>
        <button
          type="button"
          onClick={() => setView({ z: 1, cx: frame.cx, cy: frame.cy })}
          disabled={!moved}
          title={t("zoomReset")}
          className={CONTROL}
        >
          <Icon name="expand" size={16} />
          <span className="sr-only">{t("zoomReset")}</span>
        </button>
      </div>
      <div
        data-map-solid=""
        className={cn(
          "absolute bottom-4 left-4 z-20 max-w-[calc(100%-2rem)] lg:max-w-[calc(100%-11rem)]",
          children && "max-md:hidden",
        )}
      >
        {legend}
      </div>
      {children ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: Escape is one more way to its close link
        <div
          ref={card}
          tabIndex={-1}
          data-map-solid=""
          onKeyDown={(event) => {
            if (event.key === "Escape")
              router.push(closeHref, { scroll: false });
          }}
          className={cn(
            "rounded-[10px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            "absolute inset-x-3 bottom-3 z-40 flex max-h-[calc(100%-1.5rem)] md:inset-x-auto md:top-4 md:bottom-auto md:max-h-[calc(100%-6rem)] md:w-[300px]",
            // On the other side of the country it talks about.
            openPin && openPin.x < frame.cx ? "md:right-[70px]" : "md:left-4",
          )}
        >
          {children}
        </div>
      ) : null}
    </section>
  );
}

function MapLabel({
  order,
  tone,
  children,
}: {
  /** The lowest keeps its place. */
  order: number;
  tone: "card" | "plain" | "origin";
  children: ReactNode;
}) {
  return (
    <span
      data-map-label={order}
      data-side="right"
      className={cn(
        "absolute rounded-[7px] text-[13px] leading-[1.25] font-medium whitespace-nowrap",
        "data-[side=right]:top-1/2 data-[side=right]:left-[calc(50%+13px)] data-[side=right]:-translate-y-1/2",
        "data-[side=left]:top-1/2 data-[side=left]:right-[calc(50%+13px)] data-[side=left]:-translate-y-1/2",
        "data-[side=top]:bottom-[calc(50%+13px)] data-[side=top]:left-1/2 data-[side=top]:-translate-x-1/2",
        "data-[side=bottom]:top-[calc(50%+13px)] data-[side=bottom]:left-1/2 data-[side=bottom]:-translate-x-1/2",
        // Hidden to the eye only: the link keeps its name.
        "data-[hidden=true]:pointer-events-none data-[hidden=true]:opacity-0 group-hover/pin:opacity-100 group-focus-visible/pin:opacity-100",
        tone === "card" && "bg-surface px-2.5 py-1 text-foreground shadow-md",
        tone === "plain" &&
          "px-1.5 py-0.5 text-foreground group-hover/pin:bg-surface group-hover/pin:shadow-md",
        tone === "origin" && "bg-foreground px-2.5 py-1 text-background",
      )}
    >
      {children}
    </span>
  );
}
