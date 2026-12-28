"use client";

import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { fetchOrNetworkError } from "./network-error";
import { signInHref } from "./return-path";

// Same origin as the page: no base URL needed. When Better Auth asks for a
// second factor, the client sends the browser to the verification page.
export const authClient = createAuthClient({
  fetchOptions: { customFetchImpl: fetchOrNetworkError },
  plugins: [
    twoFactorClient({
      onTwoFactorRedirect() {
        const next = new URLSearchParams(window.location.search);
        window.location.assign(
          signInHref(next.get("siguiente"), "/entrar/verificacion"),
        );
      },
    }),
  ],
});
