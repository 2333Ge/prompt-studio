/** Client-safe + shared auth helpers. Do not re-export server-only guards here. */

export {
  SITE_ACCESS_COOKIE,
  SITE_ACCESS_COOKIE_MAX_AGE,
  SITE_ACCESS_PUBLIC_API_PREFIXES,
  SITE_ACCESS_REQUIRED_CODE,
  isPublicApiPath,
  isSiteAccessProtectionEnabled,
} from "@/lib/auth/site-access";

export {
  fetchSiteAccessStatus,
  isSiteAccessRequiredResponse,
  lockSiteAccess,
  unlockSiteAccess,
  type SiteAccessStatus,
} from "@/lib/auth/client";
