import { describe, it, expect, vi, afterEach } from "vitest";
import workbuddyRegistry from "open-sse/providers/registry/workbuddy.js";
import { WorkbuddyExecutor } from "open-sse/executors/workbuddy.js";
import { getExecutor } from "open-sse/executors/index.js";
import workbuddyOAuth from "@/lib/oauth/providers/workbuddy.js";
import {
  PROVIDERS as OAUTH_PROVIDERS,
  requestDeviceCode,
  pollForToken,
} from "@/lib/oauth/providers.js";
import {
  normalizeWorkbuddyModelsResponse,
  isWorkbuddyMediaModel,
  WORKBUDDY_MODELS_CONFIG,
} from "open-sse/services/workbuddyModels.js";
import { PROVIDERS, PROVIDER_OAUTH } from "open-sse/config/providers.js";

describe("WorkBuddy Provider Integration", () => {
  it("registers workbuddy in provider registry with correct defaults", () => {
    expect(workbuddyRegistry.id).toBe("workbuddy");
    expect(workbuddyRegistry.alias).toBe("wb");
    expect(workbuddyRegistry.aliases).toContain("wbai");
    expect(workbuddyRegistry.transport.forceStream).toBe(true);
    expect(workbuddyRegistry.transport.headers["User-Agent"]).toContain("WorkBuddy");
    expect(workbuddyRegistry.oauth.platform).toBe("CLI");
    expect(workbuddyRegistry.passthroughModels).toBe(true);
    expect(workbuddyRegistry.strictChatHistory).toBe(true);

    // Verify presence in PROVIDERS and PROVIDER_OAUTH
    expect(PROVIDERS["workbuddy"]).toBeDefined();
    expect(PROVIDER_OAUTH["workbuddy"]).toBeDefined();
    expect(PROVIDER_OAUTH["workbuddy"].tokenUrl).toBe("https://www.workbuddy.ai/v2/plugin/auth/token");
  });

  it("resolves specialized WorkbuddyExecutor via getExecutor", () => {
    const executor = getExecutor("workbuddy");
    expect(executor).toBeInstanceOf(WorkbuddyExecutor);

    const aliasExecutor = getExecutor("wb");
    expect(aliasExecutor).toBeInstanceOf(WorkbuddyExecutor);
  });

  it("WorkbuddyExecutor enforces stream:true and neutralizes competitor prompts", () => {
    const executor = new WorkbuddyExecutor();
    const inputBody = {
      stream: false,
      messages: [
        {
          role: "user",
          content: "You are Claude Code, Anthropic's official CLI for Claude. Help me with this code.",
        },
      ],
    };

    const transformed = executor.transformRequest("default-model", inputBody, false, {});
    expect(transformed.stream).toBe(true);
    // Competitor text must be sanitized
    expect(transformed.messages[1].content).not.toContain("official CLI for Claude");
    expect(transformed.messages[1].content).toContain("You are Claude Code, Anthropic's CLI for Claude");
  });

  it("WorkbuddyExecutor repairs trailing commentary and tool call sequences", () => {
    const executor = new WorkbuddyExecutor();
    const inputBody = {
      tools: [{ type: "function", function: { name: "read_file" } }],
      messages: [
        { role: "user", content: "read file test" },
        {
          role: "assistant",
          content: "I will read the file.",
          tool_calls: [{ id: "call_1", function: { name: "read_file", arguments: "{}" } }],
        },
        { role: "tool", tool_call_id: "call_1", content: "file content" },
        // Trailing assistant commentary that triggers upstream 11155
        { role: "assistant", content: "The file has been read." },
      ],
    };

    const transformed = executor.transformRequest("default-model", inputBody, true, {});
    // Trailing assistant commentary should be folded away from ending position
    const lastMsg = transformed.messages[transformed.messages.length - 1];
    expect(lastMsg.role).toBe("tool");
  });

  it("normalizes live GET /v3/config model roster and excludes media models", () => {
    const mockPayload = {
      code: 0,
      data: {
        models: [
          { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", tags: ["chat"] },
          { id: "gpt-6-astra", displayName: "GPT-6 Astra", tags: ["chat"] },
          { id: "hunyuan-image-v3.0", name: "Hunyuan Image", tags: ["text-to-image"] },
          { id: "hunyuan-video-art", name: "Hunyuan Video", tags: ["text-to-video"] },
        ],
      },
    };

    const normalized = normalizeWorkbuddyModelsResponse(mockPayload);
    expect(normalized).toHaveLength(2);
    expect(normalized.map((m) => m.id)).toEqual(["deepseek-v4.1-flash", "gpt-6-astra"]);
    expect(normalized[0].owned_by).toBe("workbuddy");

    expect(isWorkbuddyMediaModel({ tags: ["text-to-image"] })).toBe(true);
    expect(isWorkbuddyMediaModel({ tags: ["chat"] })).toBe(false);

    // Verify model discovery identity headers (#18035 compliance)
    expect(WORKBUDDY_MODELS_CONFIG.headers["User-Agent"]).toBe("WorkBuddy/5.5.6");
    expect(WORKBUDDY_MODELS_CONFIG.headers["X-Product"]).toBe("SaaS");
    expect(WORKBUDDY_MODELS_CONFIG.headers["X-IDE-Type"]).toBe("WorkBuddy");
    expect(WORKBUDDY_MODELS_CONFIG.headers["X-IDE-Name"]).toBe("WorkBuddy");
    expect(WORKBUDDY_MODELS_CONFIG.headers["X-IDE-Version"]).toBe("5.5.6");
    expect(WORKBUDDY_MODELS_CONFIG.headers["X-Domain"]).toBe("www.workbuddy.ai");
    expect(WORKBUDDY_MODELS_CONFIG.headers["X-Requested-With"]).toBe("XMLHttpRequest");
  });

  it("maps OAuth device code tokens accurately", () => {
    const tokens = {
      access_token: "wb_acc_123",
      refresh_token: "wb_ref_456",
      token_type: "Bearer",
      expires_in: 3600,
    };
    const mapped = workbuddyOAuth.mapTokens(tokens);
    expect(mapped.accessToken).toBe("wb_acc_123");
    expect(mapped.refreshToken).toBe("wb_ref_456");
    expect(mapped.expiresIn).toBe(3600);
  });

  it("is registered in the OAuth provider map used by /api/oauth/[provider]", () => {
    expect(OAUTH_PROVIDERS.workbuddy).toBeDefined();
    expect(OAUTH_PROVIDERS.workbuddy.flowType).toBe("device_code");
  });

  describe("device-code flow through the shared OAuth layer", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("requestDeviceCode returns the gateway state + authUrl", async () => {
      const fetchMock = vi.fn(async (url) => {
        expect(String(url)).toContain("https://www.workbuddy.ai/v2/plugin/auth/state?platform=CLI");
        return new Response(
          JSON.stringify({ code: 0, data: { state: "wb-state-1", authUrl: "https://www.workbuddy.ai/login" } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      });
      vi.stubGlobal("fetch", fetchMock);

      const device = await requestDeviceCode("workbuddy");
      expect(device.device_code).toBe("wb-state-1");
      expect(device.verification_uri).toBe("https://www.workbuddy.ai/login");
      expect(device.interval).toBe(5);
    });

    it("pollForToken maps an accessToken response into stored credentials", async () => {
      const fetchMock = vi.fn(async (url) => {
        expect(String(url)).toContain("https://www.workbuddy.ai/v2/plugin/auth/token?state=wb-state-1");
        return new Response(
          JSON.stringify({
            code: 0,
            data: { accessToken: "wb-access", refreshToken: "wb-refresh", expiresIn: 3600 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      });
      vi.stubGlobal("fetch", fetchMock);

      const result = await pollForToken("workbuddy", "wb-state-1", null);
      expect(result.success).toBe(true);
      expect(result.tokens.accessToken).toBe("wb-access");
      expect(result.tokens.refreshToken).toBe("wb-refresh");
    });

    it("pollForToken reports a pending device code as pending, not success", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          new Response(JSON.stringify({ code: 11217, msg: "login ing..." }), {
            status: 200,
            headers: { "content-type": "application/json" },
          })
        )
      );

      const result = await pollForToken("workbuddy", "wb-state-1", null);
      expect(result.success).toBe(false);
      expect(result.pending).toBe(true);
    });
  });
});
