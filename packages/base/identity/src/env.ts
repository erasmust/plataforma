import { z } from "zod";

export const DEFAULT_APP_NAME = "Erasmust";

const LEGACY_APP_NAME_PREFIX = /^erasmus\s+academic(?=$|[^a-z0-9])/i;

/**
 * Normalizes the public application name to Erasmust (S-24, MA-05) while
 * preserving environment qualifiers inherited from deployment config, such as
 * "Erasmus Academic (pruebas)" -> "Erasmust (pruebas)".
 */
export function resolvePublicAppName(appName: string): string {
  const trimmed = appName.trim();
  if (trimmed.length === 0) {
    return DEFAULT_APP_NAME;
  }
  return trimmed.replace(LEGACY_APP_NAME_PREFIX, DEFAULT_APP_NAME);
}

const envSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url(),
  APP_NAME: z
    .string()
    .trim()
    .min(1)
    .default(DEFAULT_APP_NAME)
    .transform(resolvePublicAppName),
  // EMAIL_TRANSPORT and EMAIL_OUTBOX_FILE are validated by @ea/notifications.
});

export type IdentityEnv = z.infer<typeof envSchema>;

export function readIdentityEnv(
  env: Record<string, string | undefined> = process.env,
): IdentityEnv {
  return envSchema.parse(env);
}
