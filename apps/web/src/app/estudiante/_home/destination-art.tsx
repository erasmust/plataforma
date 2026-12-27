import { artFor } from "./art";
import { Icon } from "./icons";

/** Drawing of the city or, without one, `fallback` or a quiet panel. */
export function DestinationArt({
  name,
  fallback,
  className = "",
}: {
  name: string;
  /** Drawing for a destination without its own. */
  fallback?: string;
  className?: string;
}) {
  const src = artFor(name) ?? fallback;
  return src ? (
    // biome-ignore lint/performance/noImgElement: static decorative drawing, already sized and compressed.
    <img
      src={src}
      alt=""
      className={`size-full object-cover object-[50%_58%] ${className}`}
    />
  ) : (
    <span
      aria-hidden="true"
      className={`flex size-full items-center justify-center bg-accent-soft text-fit-partial ${className}`}
    >
      <Icon name="pin" size={40} strokeWidth={1.2} />
    </span>
  );
}
