import Image from "next/image";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Logotipo } from "../brand/logotipo";
import "./auth-frame.css";

const AUTH_PATHS = [
  "/entrar",
  "/registro",
  "/recuperar-contrasena",
  "/restablecer-contrasena",
];

/** Sign-in, sign-up and recovery, with their subpages. */
export function isAuthPath(pathname: string): boolean {
  return AUTH_PATHS.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
}

/** Frame of the access pages (M6-18): the form and a scene band on mobile, split at 1024 px. */
export function AuthFrame({ children }: { children: ReactNode }) {
  const t = useTranslations("AuthFrame");
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] bg-surface lg:grid-cols-2 lg:grid-rows-1">
      <div className="order-2 mx-auto flex w-full max-w-[608px] flex-col px-4 pt-4 pb-10 sm:px-8 lg:order-1 lg:mx-0 lg:justify-self-end lg:justify-center lg:px-12 lg:py-12">
        <header>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            <Logotipo label={t("homeLabel")} width={118} height={30} />
          </Link>
        </header>
        <main
          id="contenido"
          tabIndex={-1}
          className="flex w-full flex-col pt-4 focus:outline-none lg:pt-10"
        >
          {children}
          <p className="mt-6 flex items-center gap-2.5 border-t pt-5 text-sm">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="shrink-0 text-muted-foreground"
            >
              <path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />
            </svg>
            {t("promise")}
          </p>
        </main>
      </div>
      <div className="relative order-1 h-36 overflow-hidden bg-tint sm:h-44 lg:order-2 lg:h-auto">
        {/* Decorative: the page says everything in text. */}
        <Image
          src="/images/auth/bled.webp"
          alt=""
          fill
          priority
          sizes="100vw"
          className="auth-scene-image object-cover object-[50%_26%] lg:object-[36%_50%] xl:object-[43%_50%]"
        />
      </div>
    </div>
  );
}
