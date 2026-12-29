"use client";

import { useTranslations } from "next-intl";
import { type FormEvent, useEffect, useState } from "react";
import { forgetErasmo } from "../app/estudiante/_erasmo/store";
import { authClient } from "../lib/auth-client";
import { forgetStudent } from "../lib/forget-browser";
import { isNetworkError } from "../lib/network-error";
import { DEFAULT_NEXT_PATH, safeNextPath } from "../lib/safe-redirect";
import { AuthLink } from "./auth/auth-link";
import { AuthPanel } from "./auth/auth-panel";
import { PasswordInput } from "./auth/password-input";
import { FieldError, FormErrorSummary, type FormErrors } from "./form-error";
import { Alert, AlertDescription, AlertTitle } from "./ui/alert";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

/** `next` is already sanitized by the page; it is checked again before using it. */
export function SignInForm({
  next,
  failedLink = false,
}: {
  next: string;
  /** The visitor comes from a confirmation link that did not work. */
  failedLink?: boolean;
}) {
  const t = useTranslations();
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [pending, setPending] = useState(false);
  // A session that expired with no page open to see it ends up here.
  useEffect(() => {
    forgetErasmo();
    forgetStudent();
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");

    const fields: Record<string, string> = {};
    if (!email) fields.email = t("Common.enterEmail");
    if (!password) fields.password = t("Common.enterYourPassword");
    if (Object.keys(fields).length > 0) {
      setErrors({ summary: t("Common.checkFields"), fields });
      return;
    }

    setPending(true);
    setErrors(null);
    // With a second factor enabled, the client plugin redirects to the
    // verification page instead of resolving with a session.
    const { data: result, error } = await authClient.signIn.email(
      {
        email,
        password,
        // Where the confirmation link this may send comes back to, as in
        // sign-up. It is not where signing in goes: that is `next`, below.
        callbackURL: DEFAULT_NEXT_PATH,
      },
      {
        // The client would also navigate to it, against the one below.
        onSuccess({ data }) {
          data.redirect = false;
        },
      },
    );
    if (error) {
      setPending(false);
      setErrors({
        summary: isNetworkError(error)
          ? t("Common.networkError")
          : error.status === 429
            ? t("Common.tooManyAttempts")
            : error.status >= 500
              ? t("SignIn.serverError")
              : // Same text for every rejected sign-in: it must not reveal whether an
                // email exists, is unverified, or has a different password.
                t("SignIn.genericError"),
      });
      return;
    }
    if (result && "twoFactorRedirect" in result && result.twoFactorRedirect) {
      return; // The client is navigating to the verification page.
    }
    // Full navigation so the server renders the next page with the new session.
    window.location.assign(safeNextPath(next));
  }

  return (
    <AuthPanel title={t("SignIn.title")} description={t("SignIn.description")}>
      <form
        method="post"
        onSubmit={onSubmit}
        noValidate
        className="flex flex-col gap-5"
        aria-label={t("SignIn.title")}
      >
        {failedLink && !errors ? (
          <Alert role="status">
            <AlertTitle as="h2">{t("SignIn.failedLinkTitle")}</AlertTitle>
            <AlertDescription>{t("SignIn.failedLinkBody")}</AlertDescription>
          </Alert>
        ) : null}
        <FormErrorSummary errors={errors} id="entrar-errores" />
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
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">{t("Common.passwordLabel")}</Label>
          <PasswordInput
            id="password"
            name="password"
            autoComplete="current-password"
            required
            aria-invalid={errors?.fields?.password ? true : undefined}
            aria-describedby={
              errors?.fields?.password ? "password-error" : undefined
            }
          />
          <FieldError id="password-error" message={errors?.fields?.password} />
        </div>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? t("SignIn.submitting") : t("SignIn.submit")}
        </Button>
        <div className="flex flex-col gap-1">
          <p className="text-sm">
            <AuthLink href="/recuperar-contrasena">
              {t("SignIn.forgotPasswordLink")}
            </AuthLink>
          </p>
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
            <span>{t("SignIn.noAccount")}</span>
            <AuthLink href="/registro">{t("SignIn.signUpLink")}</AuthLink>
          </p>
        </div>
      </form>
    </AuthPanel>
  );
}
