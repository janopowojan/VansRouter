import workbuddy from "./workbuddy.js";
// Import the pure-data module, NOT workbuddyGateway.js: the gateway imports
// node:crypto, and registry entries are bundled into browser components.
import { WORKBUDDY_CN_DEFAULT_HEADERS } from "../../utils/workbuddyHeaders.js";

/**
 * WorkBuddy CN (www.workbuddy.cn) — China edition of `workbuddy`.
 *
 * Same product, same wire protocol, separate host and account system (like
 * codebuddy-cn / codebuddy-intl): a www.workbuddy.ai credential is not valid
 * here and vice versa. Verified against the bundled CN desktop app 5.9.3, which
 * drives /v2/chat/completions, /v2/plugin/auth/* and /v3/config unchanged.
 *
 * The gateway contract (forceStream, strictChatHistory, body rewrites) is
 * reused from the international entry so a future rule change lands in both.
 * Only the host, X-Domain and client version differ.
 */
const workbuddyCn = {
  id: "workbuddy-cn",
  alias: "wbcn",
  aliases: [],
  uiAlias: "wbcn",
  category: "oauth",
  authType: "oauth",
  hasOAuth: true,
  authModes: ["oauth", "apikey"],
  priority: 84,
  display: {
    name: "WorkBuddy CN",
    icon: "smart_toy",
    color: "#08C8A0",
    website: "https://www.workbuddy.cn",
    notice: {
      signupUrl: "https://www.workbuddy.cn",
    },
  },
  transport: {
    baseUrl: "https://www.workbuddy.cn/v2/chat/completions",
    format: "openai",
    forceStream: workbuddy.transport.forceStream,
    strictChatHistory: workbuddy.transport.strictChatHistory,
    bodyStringReplacements: workbuddy.transport.bodyStringReplacements,
    headers: { ...WORKBUDDY_CN_DEFAULT_HEADERS },
    // Tencent billing endpoint (same protocol as codebuddy-cn) — powers the
    // dashboard quota tracker. Handler: open-sse/services/usage/workbuddy.js
    usage: {
      url: "https://www.workbuddy.cn/v2/billing/meter/get-user-resource",
    },
    auth: {
      combined: true,
      header: "Authorization",
      scheme: "bearer",
    },
  },
  oauth: {
    baseUrl: "https://www.workbuddy.cn",
    stateUrl: "https://www.workbuddy.cn/v2/plugin/auth/state",
    tokenUrl: "https://www.workbuddy.cn/v2/plugin/auth/token",
    refreshUrl: "https://www.workbuddy.cn/v2/plugin/auth/token/refresh",
    platform: "CLI",
    pollInterval: 5000,
  },
  passthroughModels: true,
  strictChatHistory: workbuddy.strictChatHistory,
  features: {
    usage: true,
    usageApikey: true,
  },
  bodyStringReplacements: workbuddy.bodyStringReplacements,
  // The live roster is authenticated and per-account; it is discovered from
  // /v3/config. Seed list mirrors the international edition's known ids.
  models: workbuddy.models,
};

export default workbuddyCn;
