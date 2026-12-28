import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import messages from "../../messages/es.json";
import { ZONE_NAMESPACES, type Zone } from "./zone-messages";

/** Gives the client components of a zone their texts, and no others. */
export function ZoneProvider({
  zone,
  children,
}: {
  zone: Zone;
  children: ReactNode;
}) {
  return (
    <NextIntlClientProvider
      messages={Object.fromEntries(
        ZONE_NAMESPACES[zone].map((name) => [name, messages[name]]),
      )}
    >
      {children}
    </NextIntlClientProvider>
  );
}
