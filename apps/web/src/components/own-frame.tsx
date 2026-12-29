"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { bringsOwnFrame } from "./frame-paths";
import { PublicFrame } from "./public-frame";

/**
 * A refusal replaces the page with its frame. Where the area brings its own,
 * nothing would be left around: it gets the public one.
 */
export function OwnFrame({ children }: { children: ReactNode }) {
  return bringsOwnFrame(usePathname()) ? (
    <PublicFrame>{children}</PublicFrame>
  ) : (
    children
  );
}
