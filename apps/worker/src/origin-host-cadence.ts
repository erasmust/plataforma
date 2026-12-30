import {
  AGH_DEFAULT_BASE_URL,
  AGH_MIN_INTERVAL_SECONDS,
  BERGEN_DEFAULT_BASE_URL,
  BERGEN_MIN_INTERVAL_SECONDS,
  PostgresHostRateLimiter,
  UAM_DEFAULT_BASE_URL,
  UAM_EPS_OFFER_LANDING_URL,
  UAM_EPS_OFFER_MIN_INTERVAL_SECONDS,
  UAM_MIN_INTERVAL_SECONDS,
  URJC_DEFAULT_BASE_URL,
  URJC_MIN_INTERVAL_SECONDS,
} from "@ea/sources";

const originHostIntervals = new Map([
  [new URL(UAM_DEFAULT_BASE_URL).host, UAM_MIN_INTERVAL_SECONDS * 1000],
  [new URL(URJC_DEFAULT_BASE_URL).host, URJC_MIN_INTERVAL_SECONDS * 1000],
  [
    new URL(UAM_EPS_OFFER_LANDING_URL).host,
    UAM_EPS_OFFER_MIN_INTERVAL_SECONDS * 1000,
  ],
  [new URL(BERGEN_DEFAULT_BASE_URL).host, BERGEN_MIN_INTERVAL_SECONDS * 1000],
  [new URL(AGH_DEFAULT_BASE_URL).host, AGH_MIN_INTERVAL_SECONDS * 1000],
]);

export function createOriginHostRateLimiter(signal?: AbortSignal) {
  return new PostgresHostRateLimiter(originHostIntervals, signal);
}

export const originHostRateLimiter = createOriginHostRateLimiter();
