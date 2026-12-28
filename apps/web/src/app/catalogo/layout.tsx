import type { ReactNode } from "react";
import { ZoneProvider } from "../../i18n/zone-provider";

export default function CatalogLayout({ children }: { children: ReactNode }) {
  return <ZoneProvider zone="catalogo">{children}</ZoneProvider>;
}
