"use client";

import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { fetchOrNetworkError } from "./network-error";

// Same origin as the page: no base URL needed. When Better Auth asks for a
// second factor, the client sends the browser to the verification page.
export const authClient = createAuthClient({
  fetchOptions: { customFetchImpl: fetchOrNetworkError },
  plugins: [
    twoFactorClient({
      onTwoFactorRedirect() {
        window.location.assign(`/entrar/verificacion${window.location.search}`);
      },
    }),
  ],
});
