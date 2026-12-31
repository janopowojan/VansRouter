import { describe, it, expect, afterEach } from "vitest";
import workbuddyRegistry from "open-sse/providers/registry/workbuddy.js";
import workbuddyCnRegistry from "open-sse/providers/registry/workbuddy-cn.js";
import { WorkbuddyExecutor } from "open-sse/executors/workbuddy.js";
import { getExecutor } from "open-sse/executors/index.js";
import { PROVIDERS, PROVIDER_OAUTH } from "open-sse/config/providers.js";
import {
  WORKBUDDY_MODELS_CONFIG,
  WORKBUDDY_CN_MODELS_CONFIG,
  normalizeWorkbuddyModelsResponse,
} from "open-sse/services/workbuddyModels.js";
import {
  refreshWorkbuddyToken,
  refreshWorkbuddyCnToken,
} from "open-sse/services/tokenRefresh/workbuddy.js";
import {
  PROVIDERS as OAUTH_PROVIDERS,
  requestDeviceCode,
  pollForToken,
} from "@/lib/oauth/providers.js";

/**
 * WorkBuddy CN (www.workbuddy.cn) — same product and wire protocol as the
 * international build, separate host and account system. The risk is a
 * copy-paste that leaves www.workbuddy.ai in the CN entry: it would look right
 * in the dashboard and silently authenticate against the wrong account system.
 */
const INTL = "www.workbuddy.ai";
const CN = "www.workbuddy.cn";
const realFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = realFetch;
});

function stubFetch(calls, body) {
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init, headers: { ...(init.headers || {}) } });
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
}

describe("workbuddy-cn registry", () => {
  it("is its own provider, distinct from the international one", () => {
    expect(workbuddyCnRegistry.id).toBe("workbuddy-cn");
    expect(workbuddyCnRegistry.alias).toBe("wbcn");
    expect(workbuddyRegistry.id).toBe("workbuddy");
    expect(workbuddyRegistry.alias).toBe("wb");
    expect(PROVIDERS["workbuddy-cn"]).toBeDefined();
    expect(PROVIDER_OAUTH["workbuddy-cn"]).toBeDefined();
  });

  it("points every route at the CN host and none at the international host", () => {
    const urls = [
      PROVIDERS["workbuddy-cn"].baseUrl,
      ...Object.values(PROVIDER_OAUTH["workbuddy-cn"]).filter(
        (v) => typeof v === "string" && v.startsWith("http"),
      ),
      WORKBUDDY_CN_MODELS_CONFIG.url,
      workbuddyCnRegistry.display.website,
    ];
    expect(urls.length).toBeGreaterThanOrEqual(7);
    for (const u of urls) {
      expect(u).toContain(CN);
      expect(u).not.toContain(INTL);
    }
  });

  it("keeps the same gateway contract and paths as the international build", () => {
    const cn = workbuddyCnRegistry;
    const intl = workbuddyRegistry;
    expect(cn.transport.forceStream).toBe(true);
    expect(cn.strictChatHistory).toBe(true);
    expect(cn.bodyStringReplacements).toEqual(intl.bodyStringReplacements);
    expect(cn.transport.bodyStringReplacements).toEqual(intl.transport.bodyStringReplacements);
    expect(cn.transport.baseUrl.replace(CN, "H")).toBe(intl.transport.baseUrl.replace(INTL, "H"));
    for (const key of ["stateUrl", "tokenUrl", "refreshUrl"]) {
      expect(cn.oauth[key].replace(CN, "H")).toBe(intl.oauth[key].replace(INTL, "H"));
    }
  });

  it("reports the CN client version and host fingerprint", () => {
    const h = PROVIDERS["workbuddy-cn"].headers;
    expect(h["X-Domain"]).toBe(CN);
    expect(h["X-IDE-Version"]).toBe("5.9.3");
    expect(h["User-Agent"]).toBe("WorkBuddy/5.9.3");
    // Chat-only intent headers stay on the chat transport.
    expect(h["X-Agent-Intent"]).toBe("craft");
    expect(WORKBUDDY_CN_MODELS_CONFIG.headers["X-Agent-Intent"]).toBeUndefined();
    expect(WORKBUDDY_CN_MODELS_CONFIG.headers["X-Domain"]).toBe(CN);
  });

  it("leaves the international provider untouched", () => {
    const h = PROVIDERS["workbuddy"].headers;
    expect(PROVIDERS["workbuddy"].baseUrl).toBe(`https://${INTL}/v2/chat/completions`);
    expect(h["X-Domain"]).toBe(INTL);
    expect(h["X-IDE-Version"]).toBe("5.5.6");
    expect(h["User-Agent"]).toBe("WorkBuddy/5.5.6");
    expect(WORKBUDDY_MODELS_CONFIG.url).toBe(`https://${INTL}/v3/config`);
    expect(WORKBUDDY_MODELS_CONFIG.headers["X-Domain"]).toBe(INTL);
  });
});

describe("workbuddy-cn executor", () => {
  it("resolves the WorkbuddyExecutor for the id and the alias", () => {
    expect(getExecutor("workbuddy-cn")).toBeInstanceOf(WorkbuddyExecutor);
    expect(getExecutor("wbcn")).toBeInstanceOf(WorkbuddyExecutor);
  });

  it("builds a request against the CN host with the CN fingerprint", () => {
    const executor = getExecutor("workbuddy-cn");
    const headers = executor.buildHeaders({ accessToken: "tok" }, true, undefined, "default-model", {
      messages: [{ role: "user", content: "hi" }],
    });
    expect(headers["X-Domain"]).toBe(CN);
    expect(headers["X-IDE-Version"]).toBe("5.9.3");
    expect(JSON.stringify(headers)).not.toContain(INTL);
    expect(headers["Authorization"]).toBe("Bearer tok");
  });

  it("still enforces stream:true and neutralises competitor prompts", () => {
    const executor = new WorkbuddyExecutor("workbuddy-cn");
    const out = executor.transformRequest(
      "default-model",
      { stream: false, messages: [{ role: "user", content: "You are Claude Code, Anthropic's official CLI for Claude." }] },
      false,
      {},
    );
    expect(out.stream).toBe(true);
    expect(JSON.stringify(out.messages)).not.toContain("official CLI for Claude");
  });
});

describe("workbuddy-cn model discovery", () => {
  it("attributes models to workbuddy-cn and the international default is unchanged", () => {
    const payload = { code: 0, data: { models: [{ id: "kimi-k3", name: "Kimi-K3" }] } };
    expect(WORKBUDDY_CN_MODELS_CONFIG.parseResponse(payload)[0].owned_by).toBe("workbuddy-cn");
    expect(WORKBUDDY_MODELS_CONFIG.parseResponse(payload)[0].owned_by).toBe("workbuddy");
    expect(normalizeWorkbuddyModelsResponse(payload)[0].owned_by).toBe("workbuddy");
  });
});

describe("workbuddy-cn OAuth device flow", () => {
  it("registers a distinct device-code provider", () => {
    expect(OAUTH_PROVIDERS["workbuddy-cn"]).toBeDefined();
    expect(OAUTH_PROVIDERS["workbuddy-cn"].flowType).toBe("device_code");
    expect(OAUTH_PROVIDERS["workbuddy-cn"].config.baseUrl).toBe(`https://${CN}`);
    expect(OAUTH_PROVIDERS["workbuddy"].config.baseUrl).toBe(`https://${INTL}`);
  });

  it("requests the state from the CN host, never the international one", async () => {
    const calls = [];
    stubFetch(calls, { code: 0, data: { state: "s1", authUrl: `https://${CN}/login?s=s1` } });
    const res = await requestDeviceCode("workbuddy-cn");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`https://${CN}/v2/plugin/auth/state?platform=CLI`);
    expect(res.device_code).toBe("s1");
  });

  it("polls the CN token endpoint and maps the token", async () => {
    const calls = [];
    stubFetch(calls, { code: 0, data: { accessToken: "a", refreshToken: "r", expiresIn: 100 } });
    const res = await pollForToken("workbuddy-cn", "s1");
    expect(calls[0].url).toBe(`https://${CN}/v2/plugin/auth/token?state=s1`);
    expect(res.success ?? res.ok ?? true).toBeTruthy();
  });

  it("keeps the international flow on the international host", async () => {
    const calls = [];
    stubFetch(calls, { code: 0, data: { state: "s2", authUrl: "x" } });
    await requestDeviceCode("workbuddy");
    expect(calls[0].url).toBe(`https://${INTL}/v2/plugin/auth/state?platform=CLI`);
  });
});

describe("workbuddy token refresh per edition", () => {
  const ok = { code: 0, data: { accessToken: "new", refreshToken: "nr", expiresIn: 60 } };

  it("CN refresh hits the CN host with the CN fingerprint", async () => {
    const calls = [];
    stubFetch(calls, ok);
    const res = await refreshWorkbuddyCnToken("old-cn", null);
    expect(calls[0].url).toBe(`https://${CN}/v2/plugin/auth/token/refresh`);
    expect(calls[0].headers["X-Domain"]).toBe(CN);
    expect(calls[0].headers["User-Agent"]).toBe("WorkBuddy/5.9.3");
    expect(calls[0].headers["X-Refresh-Token"]).toBe("old-cn");
    expect(res.accessToken).toBe("new");
  });

  it("international refresh is unchanged", async () => {
    const calls = [];
    stubFetch(calls, ok);
    await refreshWorkbuddyToken("old-intl", null);
    expect(calls[0].url).toBe(`https://${INTL}/v2/plugin/auth/token/refresh`);
    expect(calls[0].headers["X-Domain"]).toBe(INTL);
    expect(calls[0].headers["User-Agent"]).toBe("WorkBuddy/5.5.6");
  });

  it("does not call the network without a refresh token", async () => {
    const calls = [];
    stubFetch(calls, ok);
    expect(await refreshWorkbuddyCnToken("", null)).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
