"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import {
  parseThemePreference,
  THEME_PREFERENCES,
  THEME_STORAGE_KEY,
  type ThemePreference,
  themeAttributeFor,
} from "../lib/theme";

const LABEL_KEYS = {
  light: "themeLight",
  dark: "themeDark",
  system: "themeSystem",
} as const satisfies Record<ThemePreference, string>;

const THEME_CHANGE_EVENT = "ea-theme-change";

/** Light, dark or system theme, as a three-option radio group. */
export function ThemeToggle({
  compact = false,
  bare = false,
}: {
  compact?: boolean;
  /** Beside its own visible title, as in «Ajustes». */
  bare?: boolean;
}) {
  const t = useTranslations("StudentShell");
  const name = useId();
  const [preference, setPreference] = useState<ThemePreference>("system");

  useEffect(() => {
    const sync = () => {
      try {
        setPreference(
          parseThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY)),
        );
      } catch {
        // Storage unavailable (private mode): keep following the system.
      }
    };
    const onThemeChange = (event: Event) => {
      const next = (event as CustomEvent<ThemePreference>).detail;
      if (next) setPreference(next);
    };
    sync();
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
      window.removeEventListener("storage", sync);
    };
  }, []);

  function choose(next: ThemePreference) {
    setPreference(next);
    const attribute = themeAttributeFor(next);
    const root = document.documentElement;
    if (attribute) root.dataset.theme = attribute;
    else delete root.dataset.theme;
    try {
      if (next === "system") window.localStorage.removeItem(THEME_STORAGE_KEY);
      else window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // The choice still applies to this page.
    }
    window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT, { detail: next }));
  }

  return (
    <fieldset
      className={compact ? "flex flex-col gap-1" : "flex flex-col gap-1.5"}
    >
      <legend
        className={
          bare
            ? "sr-only"
            : compact
              ? "mb-1 font-data text-xs uppercase tracking-[0.08em] text-label"
              : "mb-1.5 px-1 font-data text-xs uppercase tracking-[0.08em] text-label"
        }
      >
        {t("themeLabel")}
      </legend>
      <div
        className={`grid-cols-3 gap-1 rounded-md border bg-background p-1 ${compact ? "inline-grid border-border-strong" : "grid"} ${bare ? "border-transparent bg-stone" : ""}`}
      >
        {THEME_PREFERENCES.map((option) => {
          const id = `${name}-${option}`;
          return (
            <div key={option} className="relative">
              <input
                id={id}
                type="radio"
                name={name}
                value={option}
                checked={preference === option}
                onChange={() => choose(option)}
                className="peer sr-only"
              />
              <label
                htmlFor={id}
                className={`flex cursor-pointer items-center justify-center rounded-sm border border-transparent ${bare ? "px-3.5 text-sm" : "text-xs"} text-ink-2 peer-checked:border-border peer-checked:bg-surface peer-checked:font-medium peer-checked:text-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring ${compact ? "min-h-8 px-2.5" : "min-h-11 px-1.5 lg:pointer-fine:min-h-8"}`}
              >
                {t(LABEL_KEYS[option])}
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
