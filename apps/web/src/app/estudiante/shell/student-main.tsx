"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { isEdgeToEdgePage, isWideStudentPage } from "./navigation";

/**
 * Main landmark of the student frame. Every page starts on the same left edge;
 * the ones that are not wide only end earlier, at a reading width. The home
 * and Destinos fill the whole space and set their own margins.
 */
export function StudentMain({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const edge = isEdgeToEdgePage(pathname);
  return (
    <main
      id="contenido"
      tabIndex={-1}
      className={`min-w-0 flex-1 focus:outline-none ${edge ? "" : "px-4 pt-6 pb-28 sm:px-7 lg:py-[22px]"}`}
    >
      {edge ? (
        children
      ) : (
        <div className="mx-auto w-full max-w-[1200px]">
          <div
            className={isWideStudentPage(pathname) ? undefined : "max-w-3xl"}
          >
            {children}
          </div>
        </div>
      )}
    </main>
  );
}
