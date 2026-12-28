"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { authClient } from "../lib/auth-client";
import { isNetworkError } from "../lib/network-error";
import { safeNextPath } from "../lib/safe-redirect";
import { AuthPanel } from "./auth/auth-panel";
import { FieldError, FormErrorSummary, type FormErrors } from "./form-error";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

/** `next` is already sanitized by the page; it is checked again before using it. */
export function TwoFactorVerifyForm({ next }: { next: string }) {
  const t = useTranslations();
  const [useBackup, setUseBackup] = useState(false);
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code") ?? "")
      .replace(/\s/g, "")
      .trim();
    if (!code) {
      setErrors({
        summary: t("Common.checkFields"),
        fields: {
          code: useBackup
            ? t("TwoFactorVerify.enterBackupCode")
            : t("Common.enterCode6"),
        },
      });
      return;
    }
    setPending(true);
    setErrors(null);
    const { error } = useBackup
      ? await authClient.twoFactor.verifyBackupCode({ code })
      : await authClient.twoFactor.verifyTotp({ code });
    if (error) {
      setPending(false);
      setErrors(
        isNetworkError(error)
          ? { summary: t("Common.networkError") }
          : error.status === 429
            ? { summary: t("Common.tooManyAttemptsShort") }
            : {
                summary: t("TwoFactorVerify.errorSummary"),
                fields: { code: t("TwoFactorVerify.errorField") },
              },
      );
      return;
    }
    window.location.assign(safeNextPath(next));
  }

  const message = errors?.fields?.code;
  return (
    <AuthPanel
      title={t("TwoFactorVerify.title")}
      description={
        useBackup
          ? t("TwoFactorVerify.descriptionBackup")
          : t("TwoFactorVerify.descriptionTotp")
      }
    >
      <form
        onSubmit={onSubmit}
        noValidate
        className="flex flex-col gap-5"
        aria-label={t("TwoFactorVerify.title")}
      >
        <FormErrorSummary errors={errors} id="verificacion-errores" />
        <div className="flex flex-col gap-2">
          <Label htmlFor="code">
            {useBackup
              ? t("TwoFactorVerify.backupLabel")
              : t("Common.code6Label")}
          </Label>
          <Input
            key={useBackup ? "backup" : "totp"}
            id="code"
            name="code"
            inputMode={useBackup ? "text" : "numeric"}
            autoComplete="one-time-code"
            required
            className={useBackup ? "font-data" : "font-data tracking-[0.12em]"}
            aria-invalid={message ? true : undefined}
            aria-describedby={message ? "code-error" : undefined}
          />
          <FieldError id="code-error" message={message} />
        </div>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? t("Common.checking") : t("TwoFactorVerify.submit")}
        </Button>
        <div className="pt-0">
          <Button
            type="button"
            variant="link"
            className="px-0 text-accent-text hover:text-accent-hover"
            onClick={() => {
              setUseBackup((value) => !value);
              setErrors(null);
            }}
          >
            {useBackup
              ? t("TwoFactorVerify.useTotp")
              : t("TwoFactorVerify.useBackup")}
          </Button>
        </div>
      </form>
    </AuthPanel>
  );
}
