"use client";

import { useTranslations } from "next-intl";
import { useSyncExternalStore } from "react";
import { phoneToInstallOn } from "../lib/phone";
import { SettingsRow, SettingsSection } from "./settings-section";

const never = () => () => {};
const phone = () =>
  phoneToInstallOn(
    navigator,
    window.matchMedia("(display-mode: standalone)").matches,
  );

/**
 * How to put Erasmust on the home screen (M6-40): only in Ajustes, only on a
 * phone and never inside the installed app. iPhone has no notice of its own.
 */
export function InstallSection() {
  const t = useTranslations("InstallApp");
  const current = useSyncExternalStore(never, phone, () => null);
  if (!current) return null;
  return (
    <SettingsSection headingId="ajustes-movil" title={t("title")}>
      <SettingsRow title={t("add")} detail={t(current)} />
    </SettingsSection>
  );
}
