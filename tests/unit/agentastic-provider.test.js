import { describe, expect, it } from "vitest";
import agentastic from "../../open-sse/providers/registry/agentastic.js";
import registry from "../../open-sse/providers/registry/index.js";
import { PROVIDERS } from "../../open-sse/config/providers.js";
import { PROVIDER_MODELS } from "../../open-sse/providers/index.js";
import { parseModel } from "../../open-sse/services/model.js";
import { getModelUpstreamId, getProviderModels } from "../../open-sse/config/providerModels.js";

describe("agentastic (OAuth free) provider — ported from ZamRouter v0.8.5", () => {
  it("is registered once with the Responses transport", () => {
    expect(registry.filter((p) => p.id === "agentastic")).toHaveLength(1);
    expect(PROVIDERS.agentastic).toBeTruthy();
    expect(agentastic.transport.baseUrl).toBe("https://api.agentastic.ai/v1/responses");
    expect(agentastic.transport.format).toBe("openai-responses");
    expect(agentastic.transport.forceStream).toBe(true);
    expect(agentastic.transport.headers?.["x-agentastic-protocol-version"]).toBe("3");
    expect(agentastic.category).toBe("oauth");
  });

  it("alias is agt (ag stays Antigravity's in this fork) and priority is free", () => {
    expect(agentastic.alias).toBe("agt");
    // PROVIDER_MODELS is keyed by alias: agt must not overwrite antigravity's ag models.
    expect(getProviderModels("agt").map((m) => m.id)).toEqual([
      "particle",
      "code-free",
      "free",
      "fast",
      "flash-lite",
      "muse-ember",
      "gpt-luna",
      "mistral-flash",
    ]);
    expect(getProviderModels("ag").length).toBeGreaterThan(0);
    expect(PROVIDER_MODELS.agt).toBeTruthy();
    expect(registry.filter((p) => p.priority === agentastic.priority)).toHaveLength(1);
  });

  it("resolves agentastic/* and agt/* to agentastic, ag/* stays antigravity", () => {
    expect(parseModel("agentastic/particle")).toMatchObject({ provider: "agentastic", model: "particle" });
    expect(parseModel("agt/code-free")).toMatchObject({ provider: "agentastic", model: "code-free" });
    expect(parseModel("ag/gemini-3.8-flash-high").provider).toBe("antigravity");
  });

  it("maps seed ids to agentastic:<name> upstream ids", () => {
    expect(getModelUpstreamId("agt", "particle")).toBe("agentastic:particle");
    expect(getModelUpstreamId("agt", "code-free")).toBe("agentastic:code-free");
    expect(getModelUpstreamId("agt", "free")).toBe("agentastic:free");
    expect(getModelUpstreamId("agt", "fast")).toBe("agentastic:fast");
    expect(getModelUpstreamId("agt", "flash-lite")).toBe("agentastic:flash-lite");
    expect(getModelUpstreamId("agt", "muse-ember")).toBe("agentastic:muse-ember");
    expect(getModelUpstreamId("agt", "gpt-luna")).toBe("agentastic:gpt-luna");
    expect(getModelUpstreamId("agt", "mistral-flash")).toBe("agentastic:mistral-flash");
  });
});
