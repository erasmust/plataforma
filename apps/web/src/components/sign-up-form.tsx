"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type FormEvent, useState } from "react";
import { authClient } from "../lib/auth-client";
import { isNetworkError } from "../lib/network-error";
import { AuthLink } from "./auth/auth-link";
import { AuthPanel } from "./auth/auth-panel";
import { PasswordInput } from "./auth/password-input";
import { FieldError, FormErrorSummary, type FormErrors } from "./form-error";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";

export function SignUpForm() {
  const t = useTranslations();
  const router = useRouter();
  const [errors, setErrors] = useState<FormErrors | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email") ?? "").trim();
    const password = String(data.get("password") ?? "");

    const fields: Record<string, string> = {};
    if (!email) fields.email = t("Common.enterEmail");
    if (!password) fields.password = t("SignUp.enterPassword");
    if (Object.keys(fields).length > 0) {
      setErrors({ summary: t("Common.checkFields"), fields });
      return;
    }

    setPending(true);
    setErrors(null);
    // No name is collected; the server stores an empty one.
    const { error } = await authClient.signUp.email({
      email,
      password,
      name: "",
      callbackURL: "/estudiante",
    });
    setPending(false);

    if (!error) {
      router.push("/registro/revisa-tu-correo");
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
    } else if (
      // The address is the only field the server can find malformed.
      error.code === "INVALID_EMAIL" ||
      error.code === "VALIDATION_ERROR"
    ) {
      setErrors({
        summary: t("SignUp.invalidEmailSummary"),
        fields: { email: t("SignUp.invalidEmailField") },
      });
    } else if (error.status === 429) {
      setErrors({
        summary: t("Common.tooManyAttempts"),
      });
    } else {
      setErrors({
        summary: t("SignUp.genericError"),
      });
    }
  }

  return (
    <AuthPanel title={t("SignUp.title")} description={t("SignUp.description")}>
      <form
        method="post"
        onSubmit={onSubmit}
        noValidate
        className="flex flex-col gap-5"
        aria-label={t("SignUp.title")}
      >
        <FormErrorSummary errors={errors} id="registro-errores" />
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
          {pending ? t("SignUp.submitting") : t("SignUp.submit")}
        </Button>
        <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
          <span>{t("SignUp.haveAccount")}</span>
          <AuthLink href="/entrar">{t("SignUp.signInLink")}</AuthLink>
        </p>
      </form>
    </AuthPanel>
  );
}
