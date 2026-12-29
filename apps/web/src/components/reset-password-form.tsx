"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";
import { authClient } from "../lib/auth-client";
import { isNetworkError } from "../lib/network-error";
import { AuthLink } from "./auth/auth-link";
import { AuthNotice } from "./auth/auth-notice";
import { AuthPanel } from "./auth/auth-panel";
import { PasswordInput } from "./auth/password-input";
import { FieldError, FormErrorSummary, type FormErrors } from "./form-error";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";
import { Label } from "./ui/label";

export function ResetPasswordForm({
  token,
  invalidToken,
}: {
  token: string | null;
  invalidToken: boolean;
}) {
  const t = useTranslations();
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [tokenExpired, setTokenExpired] = useState(invalidToken || !token);

  // Strip the reset token (or error marker) from the browser URL so it does
  // not linger in session history or leak through a Referer header.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("token") || url.searchParams.has("error")) {
      url.searchParams.delete("token");
      url.searchParams.delete("error");
      window.history.replaceState(
        window.history.state,
        "",
        `${url.pathname}${url.search}${url.hash}`,
      );
    }
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) {
      setTokenExpired(true);
      return;
    }
    const password = String(
      new FormData(event.currentTarget).get("password") ?? "",
    );

    if (!password) {
      setErrors({
        summary: t("Common.checkFields"),
        fields: { password: t("SignUp.enterPassword") },
      });
      return;
    }

    setPending(true);
    setErrors(null);
    const { error } = await authClient.resetPassword({
      newPassword: password,
      token,
    });
    setPending(false);

    if (!error) {
      setDone(true);
      return;
    }
    if (isNetworkError(error)) {
      setErrors({ summary: t("Common.networkError") });
    } else if (error.code === "PASSWORD_TOO_SHORT") {
      setErrors({
        summary: t("SignUp.passwordRequirements"),
        fields: { password: t("SignUp.passwordTooShort") },
      });
    } else if (error.code === "PASSWORD_TOO_LONG") {
      setErrors({
        summary: t("SignUp.passwordRequirements"),
        fields: { password: t("SignUp.passwordTooLong") },
      });
    } else if (error.code === "INVALID_TOKEN") {
      setTokenExpired(true);
    } else if (error.status === 429) {
      setErrors({ summary: t("Common.tooManyAttempts") });
    } else {
      setErrors({ summary: t("ResetPassword.genericError") });
    }
  }

  if (done) {
    return (
      <AuthPanel
        key="done"
        focusTitle
        title={t("ResetPassword.doneTitle")}
        description={t("ResetPassword.doneDescription")}
      >
        <AuthNotice
          icon="check"
          body={t("ResetPassword.doneBody")}
          action={
            <AuthLink href="/entrar">{t("ResetPassword.signInLink")}</AuthLink>
          }
        />
      </AuthPanel>
    );
  }

  if (tokenExpired) {
    return (
      <AuthPanel title={t("ResetPassword.title")}>
        <div className="flex flex-col gap-4">
          <Alert variant="destructive" className="bg-error-bg">
            <AlertTitle as="h2">
              {t("ResetPassword.invalidTokenTitle")}
            </AlertTitle>
            <AlertDescription>
              {t("ResetPassword.invalidTokenBody")}
            </AlertDescription>
          </Alert>
          <p className="text-sm">
            <AuthLink href="/recuperar-contrasena">
              {t("ResetPassword.requestNewLink")}
            </AuthLink>
          </p>
        </div>
      </AuthPanel>
    );
  }

  return (
    <AuthPanel
      title={t("ResetPassword.title")}
      description={t("ResetPassword.description")}
    >
      <form
        method="post"
        onSubmit={onSubmit}
        noValidate
        className="flex flex-col gap-5"
        aria-label={t("ResetPassword.title")}
      >
        <FormErrorSummary errors={errors} id="restablecer-errores" />
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">
            {t("ResetPassword.newPasswordLabel")}
          </Label>
          <PasswordInput
            id="password"
            name="password"
            autoComplete="new-password"
            required
            aria-invalid={errors?.fields?.password ? true : undefined}
            aria-describedby={
              errors?.fields?.password
                ? "password-help password-error"
                : "password-help"
            }
          />
          <p id="password-help" className="text-sm text-muted-foreground">
            {t("SignUp.passwordHelp")}
          </p>
          <FieldError id="password-error" message={errors?.fields?.password} />
        </div>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? t("ResetPassword.submitting") : t("ResetPassword.submit")}
        </Button>
      </form>
    </AuthPanel>
  );
}
