import { LandingPage } from "../components/landing/landing-page";
import { ZoneProvider } from "../i18n/zone-provider";

export default function HomePage() {
  return (
    <ZoneProvider zone="portada">
      <LandingPage />
    </ZoneProvider>
  );
}
