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
    <div className="grid min-h-dvh grid-rows-[auto_1fr] bg-background lg:grid-cols-2 lg:grid-rows-1">
      <div className="order-2 flex flex-col px-5 py-5 sm:px-10 sm:py-6 lg:order-1 lg:border-r lg:border-border lg:px-16 lg:py-10">
        <header>
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          >
            <Logotipo label={t("homeLabel")} width={150} height={38} />
          </Link>
        </header>
        <main
          id="contenido"
          tabIndex={-1}
          className="mx-auto flex w-full max-w-md grow flex-col justify-start pt-5 pb-10 focus:outline-none sm:justify-center sm:pt-8"
        >
          {children}
        </main>
      </div>
      <div className="relative order-1 h-36 overflow-hidden border-b border-border bg-tint sm:h-44 lg:order-2 lg:h-auto lg:border-b-0">
        {/* Decorative: the page says everything in text. */}
        <Image
          src="/images/auth/bled.webp"
          alt=""
          fill
          priority
          sizes="(min-width: 1024px) 50vw, 100vw"
          className="auth-scene-image object-cover object-[50%_26%] lg:object-[36%_50%] xl:object-[39%_50%]"
        />
      </div>
    </div>
  );
}
