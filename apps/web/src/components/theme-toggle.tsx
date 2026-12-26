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
export function ThemeToggle({ compact = false }: { compact?: boolean }) {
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
          compact
            ? "mb-1 font-data text-xs uppercase tracking-[0.08em] text-label"
            : "mb-1.5 px-1 font-data text-xs uppercase tracking-[0.08em] text-label"
        }
      >
        {t("themeLabel")}
      </legend>
      <div
        className={
          compact
            ? "inline-grid grid-cols-3 gap-1 rounded-md border border-border-strong bg-background p-1"
            : "grid grid-cols-3 gap-1 rounded-md bg-stone p-1"
        }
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
                className={
                  compact
                    ? "flex min-h-8 cursor-pointer items-center justify-center rounded-sm border border-transparent px-2.5 text-xs text-ink-2 peer-checked:border-border peer-checked:bg-surface peer-checked:font-medium peer-checked:text-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring"
                    : "flex min-h-9 cursor-pointer items-center justify-center rounded-sm border border-transparent px-2 text-xs text-ink-2 peer-checked:border-border peer-checked:bg-surface peer-checked:font-medium peer-checked:text-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring"
                }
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
