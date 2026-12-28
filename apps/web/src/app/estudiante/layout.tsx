import { getActor } from "@ea/identity";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { ZoneProvider } from "../../i18n/zone-provider";
import { StudentFrame } from "./shell/student-frame";

export default async function StudentLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <ZoneProvider zone="estudiante">
      <StudentFrame actor={await getActor(await headers())}>
        {children}
      </StudentFrame>
    </ZoneProvider>
  );
}
