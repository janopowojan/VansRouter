import { dedupRefresh } from "./dedup.js";
import { PROVIDER_OAUTH } from "../../config/providers.js";
import {
  WORKBUDDY_UA_VERSION,
  WORKBUDDY_CN_UA_VERSION,
  WORKBUDDY_CN_HOST,
} from "../../utils/workbuddyGateway.js";

const EDITIONS = {
  workbuddy: {
    label: "WorkBuddy",
    host: "www.workbuddy.ai",
    version: WORKBUDDY_UA_VERSION,
  },
  // China edition: same refresh contract on its own host. The host and client
  // version are part of the fingerprint, so they follow the edition.
  "workbuddy-cn": {
    label: "WorkBuddy CN",
    host: WORKBUDDY_CN_HOST,
    version: WORKBUDDY_CN_UA_VERSION,
  },
};

/**
 * WorkBuddy token refresh — POST /v2/plugin/auth/token/refresh
 * with the refresh token carried in the X-Refresh-Token header.
 */
async function refreshEdition(providerId, refreshToken, log) {
  if (!refreshToken) return null;
  const edition = EDITIONS[providerId];

  return dedupRefresh(providerId, refreshToken, async () => {
    const oauth = PROVIDER_OAUTH[providerId] || {};
    const url = oauth.refreshUrl || `https://${edition.host}/v2/plugin/auth/token/refresh`;

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Refresh-Token": refreshToken,
          "X-Product": "SaaS",
          "X-Domain": edition.host,
          "User-Agent": `WorkBuddy/${edition.version}`,
        },
        body: "{}",
      });

      if (!response.ok) {
        log?.error?.("TOKEN_REFRESH", `Failed to refresh ${edition.label} token: HTTP ${response.status}`, {
          error: await response.text(),
        });
        return null;
      }

      const data = await response.json();
      if (data?.code !== 0 || !data?.data?.accessToken) {
        log?.error?.("TOKEN_REFRESH", `${edition.label} token refresh returned no token`, {
          code: data?.code,
          msg: data?.msg,
        });
        return null;
      }

      log?.info?.("TOKEN_REFRESH", `Successfully refreshed ${edition.label} token`, {
        hasNewAccessToken: !!data.data.accessToken,
        hasNewRefreshToken: !!data.data.refreshToken,
        expiresIn: data.data.expiresIn,
      });

      return {
        accessToken: data.data.accessToken,
        refreshToken: data.data.refreshToken || refreshToken,
        expiresIn: data.data.expiresIn,
      };
    } catch (error) {
      log?.error?.("TOKEN_REFRESH", `Error refreshing ${edition.label} token: ${error.message}`);
      return null;
    }
  }, log);
}

export function refreshWorkbuddyToken(refreshToken, log) {
  return refreshEdition("workbuddy", refreshToken, log);
}

export function refreshWorkbuddyCnToken(refreshToken, log) {
  return refreshEdition("workbuddy-cn", refreshToken, log);
}
