"use client";

import { useEffect } from "react";

/** Opens the folded section with that id, if it is one, and goes into it. */
function enter(id: string) {
  const target = id ? document.getElementById(id) : null;
  if (!target) return;
  const fold = target.closest("details");
  if (fold) fold.open = true;
  target.focus();
}

/** Without scripts these are plain links and every section is already open. */
export function SectionNav({
  label,
  sections,
  linkClass,
}: {
  label: string;
  sections: { id: string; name: string }[];
  linkClass: string;
}) {
  useEffect(() => {
    const follow = () => enter(window.location.hash.slice(1));
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  return (
    <nav
      aria-label={label}
      className="mt-5 flex flex-wrap gap-x-5 border-y py-1 text-sm print:hidden"
    >
      {sections.map(({ id, name }) => (
        <a
          key={id}
          href={`#${id}`}
          // The address may already be this one, and then nothing would change.
          onClick={() => enter(id)}
          className={`inline-flex min-h-11 items-center sm:pointer-fine:min-h-9 ${linkClass}`}
        >
          {name}
        </a>
      ))}
    </nav>
  );
}
