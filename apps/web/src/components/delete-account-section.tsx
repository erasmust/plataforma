"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { forgetErasmo } from "../app/estudiante/_erasmo/store";
import { authClient } from "../lib/auth-client";
import { isNetworkError } from "../lib/network-error";
import { reportSessionEnded } from "../lib/session-ended";
import { tellSignedOut } from "../lib/session-watch";
import { PasswordInput } from "./auth/password-input";
import { FieldError, FormErrorSummary, type FormErrors } from "./form-error";
import { SettingsSection } from "./settings-section";
import { Button } from "./ui/button";
import { Label } from "./ui/label";

/** `team`: the account is or was in the team, and more of its data stays. */
export function DeleteAccountSection({ team }: { team: boolean }) {
  const t = useTranslations();
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password") ?? "");
    const confirmed = data.get("confirm") === "on";

    const fields: Record<string, string> = {};
    if (!password) fields.password = t("Common.enterYourPassword");
    if (!confirmed) fields.confirm = t("DeleteAccount.confirmRequired");
    if (Object.keys(fields).length > 0) {
      setErrors({ summary: t("Common.checkFields"), fields });
      return;
    }

    setPending(true);
    setErrors(null);
    const { error } = await authClient.deleteUser({ password });
    setPending(false);

    if (!error) {
      tellSignedOut();
      forgetErasmo();
      window.location.assign("/cuenta/eliminada");
      return;
    }

    if (reportSessionEnded(error)) return;
    if (isNetworkError(error)) {
      setErrors({ summary: t("Common.networkError") });
    } else if (error.status === 429) {
      setErrors({ summary: t("Common.tooManyAttempts") });
    } else if (
      error.code === "INVALID_PASSWORD" ||
      error.code === "PASSWORD_REQUIRED"
    ) {
      setErrors({
        summary: t("DeleteAccount.cannotDelete"),
        fields: { password: t("DeleteAccount.wrongPassword") },
      });
    } else {
      setErrors({ summary: t("DeleteAccount.genericError") });
    }
  }

  return (
    <SettingsSection headingId="borrar-cuenta" title={t("DeleteAccount.title")}>
      <div className="flex flex-col gap-5">
        <p className="max-w-[70ch] text-pretty">
          {t("DeleteAccount.description")}
        </p>
        <p className="max-w-[70ch] text-sm text-pretty text-muted-foreground">
          {t("DeleteAccount.auditNote")}
        </p>
        {team ? (
          <p className="max-w-[70ch] text-sm text-pretty text-muted-foreground">
            {t("DeleteAccount.teamNote")}
          </p>
        ) : null}
        <form
          method="post"
          onSubmit={onSubmit}
          noValidate
          className="flex max-w-md flex-col items-start gap-5"
          aria-label={t("DeleteAccount.formLabel")}
        >
          <FormErrorSummary errors={errors} id="eliminar-cuenta-errores" />
          <div className="flex w-full flex-col gap-2">
            <Label htmlFor="delete-account-password">
              {t("DeleteAccount.passwordLabel")}
            </Label>
            <PasswordInput
              id="delete-account-password"
              name="password"
              autoComplete="current-password"
              required
              aria-invalid={errors?.fields?.password ? true : undefined}
              aria-describedby={
                errors?.fields?.password
                  ? "delete-account-password-error"
                  : undefined
              }
            />
            <FieldError
              id="delete-account-password-error"
              message={errors?.fields?.password}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label className="flex min-h-11 cursor-pointer items-center gap-3 leading-snug font-normal">
              <input
                id="delete-account-confirm"
                name="confirm"
                type="checkbox"
                className="size-5 shrink-0 accent-action"
                aria-invalid={errors?.fields?.confirm ? true : undefined}
                aria-describedby={
                  errors?.fields?.confirm
                    ? "delete-account-confirm-error"
                    : undefined
                }
              />
              {t("DeleteAccount.confirmLabel")}
            </Label>
            <FieldError
              id="delete-account-confirm-error"
              message={errors?.fields?.confirm}
            />
          </div>
          <Button type="submit" variant="destructive" disabled={pending}>
            {pending
              ? t("DeleteAccount.submitting")
              : t("DeleteAccount.submit")}
          </Button>
        </form>
      </div>
    </SettingsSection>
  );
}
