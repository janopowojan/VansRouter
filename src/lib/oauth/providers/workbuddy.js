export const WORKBUDDY_CONFIG = {
  baseUrl: "https://www.workbuddy.ai",
  stateUrl: "https://www.workbuddy.ai/v2/plugin/auth/state",
  tokenUrl: "https://www.workbuddy.ai/v2/plugin/auth/token",
  refreshUrl: "https://www.workbuddy.ai/v2/plugin/auth/token/refresh",
  platform: "CLI",
  pollInterval: 5000,
};

/**
 * China edition (www.workbuddy.cn): same plugin-auth protocol, separate host and
 * account system. A token minted here is rejected by the international gateway
 * and vice versa, so it is its own config rather than an alias of the above.
 */
export const WORKBUDDY_CN_CONFIG = {
  baseUrl: "https://www.workbuddy.cn",
  stateUrl: "https://www.workbuddy.cn/v2/plugin/auth/state",
  tokenUrl: "https://www.workbuddy.cn/v2/plugin/auth/token",
  refreshUrl: "https://www.workbuddy.cn/v2/plugin/auth/token/refresh",
  platform: "CLI",
  pollInterval: 5000,
};

/**
 * WorkBuddy (Tencent — www.workbuddy.ai) — Device-code OAuth flow.
 *
 * 1. POST stateUrl?platform=CLI -> { code: 0, data: { state, authUrl } }
 * 2. Open authUrl in browser
 * 3. GET tokenUrl?state=<state> until code 0 (11217 = pending)
 */
const workbuddy = {
  config: WORKBUDDY_CONFIG,
  flowType: "device_code",

  requestDeviceCode: async (config = WORKBUDDY_CONFIG) => {
    const cfg = { ...WORKBUDDY_CONFIG, ...config };
    const stateUrl = `${cfg.stateUrl}?platform=${encodeURIComponent(cfg.platform)}`;
    const response = await fetch(stateUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Product": "SaaS",
      },
      body: JSON.stringify({ platform: cfg.platform }),
    });

    if (!response.ok) {
      throw new Error(`WorkBuddy state request failed (${response.status}): ${await response.text()}`);
    }

    const data = await response.json();
    if (data.code !== 0 || !data.data?.state) {
      throw new Error(`WorkBuddy state error: ${data.msg || "no state in response"}`);
    }

    const state = String(data.data.state);
    const authUrl = String(data.data.authUrl || data.data.url || "");
    return {
      device_code: state,
      verification_uri: authUrl,
      user_code: state,
      interval: Math.max(1, Math.floor((cfg.pollInterval || 5000) / 1000)),
      _isCodeBuddy: true, // Reuse browser polling UI handler
    };
  },

  pollToken: async (config = WORKBUDDY_CONFIG, deviceCode) => {
    const cfg = { ...WORKBUDDY_CONFIG, ...config };
    const response = await fetch(`${cfg.tokenUrl}?state=${encodeURIComponent(deviceCode)}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "X-Product": "SaaS",
      },
    });

    if (!response.ok) return { ok: false, data: { error: "request_failed" } };

    const data = await response.json();
    // code 0 = success, code 11217 = authorization pending
    if (data.code === 0 && data.data?.accessToken) {
      return {
        ok: true,
        data: {
          access_token: String(data.data.accessToken),
          refresh_token: data.data.refreshToken ? String(data.data.refreshToken) : "",
          token_type: data.data.tokenType ? String(data.data.tokenType) : "Bearer",
          expires_in: data.data.expiresIn,
        },
      };
    }
    if (data.code === 11217) return { ok: true, data: { error: "authorization_pending" } };
    return { ok: false, data: { error: data.msg || "unknown_error" } };
  },

  mapTokens: (tokens) => ({
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresIn: tokens.expires_in || 31104000,
    providerSpecificData: {},
  }),
};

export default workbuddy;
