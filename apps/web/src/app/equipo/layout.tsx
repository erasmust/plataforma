import type { ReactNode } from "react";
import { ZoneProvider } from "../../i18n/zone-provider";

export default function TeamLayout({ children }: { children: ReactNode }) {
  return <ZoneProvider zone="equipo">{children}</ZoneProvider>;
}
