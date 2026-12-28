import type { ReactNode } from "react";
import { ZoneProvider } from "../../i18n/zone-provider";

export default function AccountLayout({ children }: { children: ReactNode }) {
  return <ZoneProvider zone="cuenta">{children}</ZoneProvider>;
}
