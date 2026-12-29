"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { authClient } from "../lib/auth-client";
import { isNetworkError } from "../lib/network-error";
import { AuthLink } from "./auth/auth-link";
import { AuthNotice } from "./auth/auth-notice";
import { AuthPanel } from "./auth/auth-panel";
import { FieldError, FormErrorSummary, type FormErrors } from "./form-error";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

export function ForgotPasswordForm() {
  const t = useTranslations();
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(
      new FormData(event.currentTarget).get("email") ?? "",
    ).trim();

    if (!email) {
      setErrors({
        summary: t("Common.checkFields"),
        fields: { email: t("Common.enterEmail") },
      });
      return;
    }

    setPending(true);
    setErrors(null);
    const { error } = await authClient.requestPasswordReset({
      email,
      redirectTo: "/restablecer-contrasena",
    });
    setPending(false);

    if (isNetworkError(error)) {
      setErrors({ summary: t("Common.networkError") });
      return;
    }
    if (error?.status === 429) {
      setErrors({ summary: t("Common.tooManyAttempts") });
      return;
    }
    if (error?.code === "INVALID_EMAIL" || error?.code === "VALIDATION_ERROR") {
      setErrors({
        summary: t("SignUp.invalidEmailSummary"),
        fields: { email: t("SignUp.invalidEmailField") },
      });
      return;
    }
    // Always show the same neutral confirmation so the form never reveals
    // whether an email address is registered (S-05).
    setSent(true);
  }

  if (sent) {
    return (
      <AuthPanel
        key="done"
        focusTitle
        title={t("ForgotPassword.sentTitle")}
        description={t("ForgotPassword.sentDescription")}
      >
        <AuthNotice
          icon="mail"
          body={t("ForgotPassword.sentBody")}
          action={
            <AuthLink href="/entrar">
              {t("ForgotPassword.backToSignIn")}
            </AuthLink>
          }
        />
      </AuthPanel>
    );
  }

  return (
    <AuthPanel
      title={t("ForgotPassword.title")}
      description={t("ForgotPassword.description")}
    >
      <form
        method="post"
        onSubmit={onSubmit}
        noValidate
        className="flex flex-col gap-5"
        aria-label={t("ForgotPassword.title")}
      >
        <FormErrorSummary errors={errors} id="recuperar-errores" />
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">{t("Common.emailLabel")}</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            aria-invalid={errors?.fields?.email ? true : undefined}
            aria-describedby={errors?.fields?.email ? "email-error" : undefined}
          />
          <FieldError id="email-error" message={errors?.fields?.email} />
        </div>
        <Button type="submit" size="lg" disabled={pending}>
          {pending
            ? t("ForgotPassword.submitting")
            : t("ForgotPassword.submit")}
        </Button>
        <p className="text-sm">
          <AuthLink href="/entrar">{t("ForgotPassword.backToSignIn")}</AuthLink>
        </p>
      </form>
    </AuthPanel>
  );
}
