"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { PAGE } from "./comparar/_explorer/page-class";
import { isEdgeToEdgePage } from "./shell/navigation";

/** The margins a page sets on its own where the frame leaves none. */
export function PageMargins({ children }: { children: ReactNode }) {
  return isEdgeToEdgePage(usePathname()) ? (
    <div className={PAGE}>{children}</div>
  ) : (
    children
  );
}
