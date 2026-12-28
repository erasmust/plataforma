import { LandingShell } from "../components/landing/landing-shell";
import { ZoneProvider } from "../i18n/zone-provider";

export default async function HomePage() {
  return (
    <ZoneProvider zone="portada">
      <LandingShell />
    </ZoneProvider>
  );
}
