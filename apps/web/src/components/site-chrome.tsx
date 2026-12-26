"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AuthFrame, isAuthPath } from "./auth/auth-frame";
import { bringsOwnFrame } from "./frame-paths";
import { PublicFrame } from "./public-frame";

/**
 * Access pages share the AuthFrame. Public and team pages keep the simple
 * header and a centred column. The rest bring their own frame, with their own
 * <main>, so they render without this chrome.
 */
export function SiteChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (bringsOwnFrame(pathname)) return children;
  if (isAuthPath(pathname)) return <AuthFrame>{children}</AuthFrame>;
  return <PublicFrame>{children}</PublicFrame>;
}
