"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AuthFrame, isAuthPath } from "./auth/auth-frame";

/**
 * Access pages share the AuthFrame. Public and team pages keep the simple header and a centred column. The
 * public landing (/) and the student area (app/estudiante/layout.tsx) bring
 * their own editorial/app frames with their own <main>, so they render
 * without this chrome.
 */
export function SiteChrome({
  header,
  children,
}: {
  header: ReactNode;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const ownFrame =
    pathname === "/" ||
    pathname === "/estudiante" ||
    pathname.startsWith("/estudiante/");
  if (ownFrame) return children;
  if (isAuthPath(pathname)) return <AuthFrame>{children}</AuthFrame>;
  return (
    <>
      {header}
      <main
        id="contenido"
        tabIndex={-1}
        className="mx-auto max-w-3xl px-6 py-12 focus:outline-none"
      >
        {children}
      </main>
    </>
  );
}
