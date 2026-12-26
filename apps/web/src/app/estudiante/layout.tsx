import { getActor } from "@ea/identity";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { StudentFrame } from "./shell/student-frame";

export default async function StudentLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <StudentFrame actor={await getActor(await headers())}>
      {children}
    </StudentFrame>
  );
}
