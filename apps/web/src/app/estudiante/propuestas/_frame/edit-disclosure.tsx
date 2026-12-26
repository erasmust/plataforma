"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "../../_home/icons";

/**
 * «Editar la propuesta»: folded under the document. A link to something
 * inside it opens it first, from this page or from the command palette.
 */
export function EditDisclosure({
  label,
  note,
  initiallyOpen,
  children,
}: {
  label: string;
  note: string;
  initiallyOpen: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(initiallyOpen);

  useEffect(() => {
    const reveal = (hash: string) => {
      let id = "";
      try {
        id = decodeURIComponent(hash.replace(/^#/, ""));
      } catch {
        // A badly written address points nowhere.
      }
      const target = id ? document.getElementById(id) : null;
      if (!target || !ref.current?.contains(target)) return;
      setOpen(true);
      requestAnimationFrame(() => target.scrollIntoView());
    };
    reveal(window.location.hash);
    const onHash = () => reveal(window.location.hash);
    // The same link again does not change the hash.
    const onClick = (event: MouseEvent) => {
      const link = (event.target as HTMLElement).closest?.("a");
      if (link?.hash && link.pathname === window.location.pathname)
        reveal(link.hash);
    };
    window.addEventListener("hashchange", onHash);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick);
    };
  }, []);

  return (
    <details
      ref={ref}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="group/edit rounded-lg border bg-surface"
    >
      <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-4 rounded-lg px-5 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:px-7 [&::-webkit-details-marker]:hidden">
        <span className="flex flex-col">
          <span className="font-semibold">{label}</span>
          <span className="text-sm text-pretty text-muted-foreground">
            {note}
          </span>
        </span>
        <Icon
          name="chevron"
          size={18}
          className="shrink-0 text-muted-foreground transition-transform group-open/edit:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="border-t px-5 py-6 sm:px-7">{children}</div>
    </details>
  );
}
