/** Accounts, sessions, memberships and the central authorization decision. */
export const moduleInfo = { name: "identity", layer: "base" } as const;

export {
  type AccountDeletionCleanup,
  lockAccountForWrite,
  registerAccountDeletionCleanup,
  runAccountDeletionCleanups,
} from "./account-deletion.ts";
export { getActor } from "./actor.ts";
export {
  EmailNotVerifiedError,
  grantTeamRole,
  InvalidValidUntilError,
  loadUserActorByEmail,
  type RepairedMembership,
  repairUsersWithoutMembership,
  revokeTeamRole,
  TeamRoleAlreadyGrantedError,
  UserNotFoundError,
} from "./admin.ts";
export {
  type Auth,
  type BackgroundTaskHandler,
  getAuth,
  setAuthBackgroundTaskHandler,
} from "./auth.ts";
export {
  type Action,
  type ActiveMembership,
  type Actor,
  authorize,
  type Decision,
  GLOBAL_RESOURCE,
  type GlobalResource,
  type InstitutionResource,
  type Resource,
  type ResourceFor,
  type UserResource,
} from "./authorization.ts";
export { hasBeenInTeam } from "./memberships.ts";
export type { CaseResource, RehearsalActor } from "./rehearsal.ts";
export {
  DEFAULT_RATE_LIMIT_MAX_AGE_MS,
  type PruneIdentityOptions,
  type PruneIdentityResult,
  pruneExpiredIdentityData,
} from "./retention.ts";
