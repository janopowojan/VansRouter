/**
 * WorkBuddy client identity constants — pure data, NO imports.
 *
 * Kept free of Node built-ins on purpose: provider registry entries are bundled
 * into browser components (e.g. EditConnectionModal via shared/constants), and
 * webpack cannot resolve `node:crypto`. workbuddyGateway.js needs crypto, so the
 * registry must not import it; it imports this file instead, and the gateway
 * re-exports these names so existing imports keep working.
 */

export const WORKBUDDY_UA_VERSION = "5.5.6";
export const WORKBUDDY_USER_AGENT = `WorkBuddy/${WORKBUDDY_UA_VERSION}`;

export const WORKBUDDY_CLIENT_HEADERS = {
  "User-Agent": WORKBUDDY_USER_AGENT,
  "X-Product": "SaaS",
  "X-IDE-Type": "WorkBuddy",
  "X-IDE-Name": "WorkBuddy",
  "X-IDE-Version": WORKBUDDY_UA_VERSION,
  "X-Requested-With": "XMLHttpRequest",
  "X-Domain": "www.workbuddy.ai",
};

export const WORKBUDDY_DEFAULT_HEADERS = {
  ...WORKBUDDY_CLIENT_HEADERS,
  "X-Agent-Intent": "craft",
  "X-Agent-Purpose": "conversation",
  "X-Agent-Type": "main",
};

/**
 * China edition (www.workbuddy.cn). Same product and wire protocol as the
 * international build, but a separate host and account system, so the client
 * fingerprint must follow the host: Tencent's WAF flags an account whose auth
 * and chat calls disagree about client identity.
 *
 * 5.9.3 is the version the CN desktop app (com.tencent.workbuddy.mac) reports.
 */
export const WORKBUDDY_CN_UA_VERSION = "5.9.3";
export const WORKBUDDY_CN_HOST = "www.workbuddy.cn";

export const WORKBUDDY_CN_CLIENT_HEADERS = {
  ...WORKBUDDY_CLIENT_HEADERS,
  "User-Agent": `WorkBuddy/${WORKBUDDY_CN_UA_VERSION}`,
  "X-IDE-Version": WORKBUDDY_CN_UA_VERSION,
  "X-Domain": WORKBUDDY_CN_HOST,
};

export const WORKBUDDY_CN_DEFAULT_HEADERS = {
  ...WORKBUDDY_CN_CLIENT_HEADERS,
  "X-Agent-Intent": "craft",
  "X-Agent-Purpose": "conversation",
  "X-Agent-Type": "main",
};
