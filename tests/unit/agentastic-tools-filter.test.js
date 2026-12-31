import { describe, expect, it } from "vitest";
import { AgentasticExecutor } from "../../open-sse/executors/agentastic.js";

// Free coding gateway rejects non-local tools with 403 "Free coding supports
// local function and custom tools." — Codex Responses sends hosted tools
// (web_search) and namespace groups. The executor must keep only
// function/custom tools (namespace flattened) before dispatch.
describe("AgentasticExecutor tool filtering", () => {
  const executor = new AgentasticExecutor();
  const fn = { type: "function", name: "calc", parameters: { type: "object", properties: { a: { type: "number" } }, required: ["a"] } };

  const transform = (body) => executor.transformRequest("particle", body, true, { accessToken: "x" });

  it("keeps function tools, drops hosted tools", () => {
    const out = transform({ input: "hi", tools: [fn, { type: "web_search" }, { type: "file_search" }] });
    expect(out.tools).toEqual([fn]);
  });

  it("flattens namespace children to <ns>__<tool> function tools", () => {
    const out = transform({ input: "hi", tools: [{ type: "namespace", name: "ns1", tools: [fn, { type: "web_search" }] }] });
    expect(out.tools).toHaveLength(1);
    expect(out.tools[0].type).toBe("function");
    expect(out.tools[0].name).toBe("ns1__calc");
  });

  it("keeps custom tools", () => {
    const custom = { type: "custom", name: "mytool", format: { type: "text" } };
    const out = transform({ input: "hi", tools: [custom] });
    expect(out.tools).toEqual([custom]);
  });

  it("removes tools field when nothing allowed remains; tool_choice falls back to auto", () => {
    const out = transform({ input: "hi", tools: [{ type: "web_search" }], tool_choice: { type: "web_search" } });
    expect(out.tools).toBeUndefined();
    expect(out.tool_choice).toBe("auto");
  });

  it("rewrites namespace tool_choice to the flattened function name", () => {
    const out = transform({
      input: "hi",
      tools: [{ type: "namespace", name: "ns1", tools: [fn] }],
      tool_choice: { type: "namespace", namespace: "ns1", name: "calc" },
    });
    expect(out.tool_choice).toEqual({ type: "function", name: "ns1__calc" });
  });

  it("filters additional_tools input items too", () => {
    const out = transform({
      input: [
        { type: "additional_tools", tools: [fn, { type: "web_search" }] },
        { type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] },
      ],
    });
    expect(out.input[0].tools).toEqual([fn]);
  });

  it("still sends thread/turn identifiers and explicit input array", () => {
    const out = transform({ input: "hi", tools: [fn] });
    expect(out.client_metadata.turn_id).toBeTruthy();
    expect(executor._threadId).toBeTruthy();
  });
});
