import workbuddy, { WORKBUDDY_CN_CONFIG } from "./workbuddy.js";

/**
 * WorkBuddy CN (Tencent — www.workbuddy.cn) — Device-code OAuth flow.
 *
 * Identical protocol to the international provider, so the flow is reused.
 * Copying it would mean two places to fix the next time Tencent changes a code
 * (11217 pending). What must NOT be shared is the config: sharing it would send
 * the CN flow to the international host and mint a credential for the wrong
 * account system.
 *
 * The inherited methods default their `config` argument to the international
 * one, so each is rebound here to make the CN config the default.
 */
const workbuddyCn = {
  ...workbuddy,
  config: WORKBUDDY_CN_CONFIG,
  requestDeviceCode: (config = WORKBUDDY_CN_CONFIG) =>
    workbuddy.requestDeviceCode({ ...WORKBUDDY_CN_CONFIG, ...config }),
  pollToken: (config = WORKBUDDY_CN_CONFIG, deviceCode) =>
    workbuddy.pollToken({ ...WORKBUDDY_CN_CONFIG, ...config }, deviceCode),
};

export default workbuddyCn;
