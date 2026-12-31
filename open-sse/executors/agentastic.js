import { randomUUID } from "crypto";
import { DefaultExecutor } from "./default.js";
import { agentasticHeaders, refreshAgentasticToken } from "../services/agentasticAuth.js";

// Free-coding models (agentastic:particle / agentastic:code-free) reject
// requests without a conversation + turn identifier (400 "Free coding
// requires a conversation and turn identifier."). Verified live against
// api.agentastic.ai (CLI 0.28.1 protocol v3): the conversation id is the
// `thread-id` header, the turn id is `client_metadata.turn_id` in the
// body, and `input` must be an explicit item array (a bare string fails
// with "Free coding requires explicit conversation input."). Harmless for
// agentastic:free, so it is applied to every model.
//
// Free coding also rejects non-local tool types with 403 "Free coding
// supports local function and custom tools." (verified live: a Codex
// Responses request carrying the hosted `web_search` tool fails, plain
// function tools pass). Codex additionally declares tools in namespace
// groups, which the gateway does not accept either — so namespace children
// are flattened to plain function tools (`<ns>__<tool>`) and every other
// tool type is dropped. Chat Completions clients never send hosted tools,
// which is why the same models work there unchanged.
const ALLOWED_TOOL_TYPES = new Set(["function", "custom"]);

function flattenAllowedTools(tools) {
  if (!Array.isArray(tools)) return tools;
  const usedNames = new Set();
  for (const t of tools) {
    if (t?.type !== "namespace" && (t?.name || t?.function?.name)) usedNames.add(t.name || t.function.name);
  }
  const out = [];
  for (const tool of tools) {
    if (!tool || typeof tool !== "object") continue;
    if (ALLOWED_TOOL_TYPES.has(tool.type)) {
      out.push(tool);
    } else if (tool.type === "namespace" && Array.isArray(tool.tools)) {
      for (const child of tool.tools) {
        if (!child || !ALLOWED_TOOL_TYPES.has(child.type)) continue;
        const childName = child.name || child.function?.name;
        if (!childName) continue;
        let flatName = `${tool.name || "ns"}__${childName}`.replace(/[^a-zA-Z0-9_-]/g, "_");
        for (let i = 1; usedNames.has(flatName); i++) flatName = `${tool.name || "ns"}__${childName}_${i}`.replace(/[^a-zA-Z0-9_-]/g, "_");
        usedNames.add(flatName);
        out.push(child.type === "function"
          ? { ...child, name: flatName }
          : { ...child, name: flatName });
      }
    }
    // hosted/other types (web_search, file_search, computer, ...) dropped
  }
  return out;
}

function filterToolChoice(choice, allowedNames) {
  if (!choice || typeof choice === "string") return choice; // auto/required/none pass through
  if (typeof choice !== "object") return choice;
  if (choice.type === "namespace" && (choice.name || choice.namespace)) {
    // Shapes seen in the wild: {type:"namespace", namespace, name} and
    // {type:"namespace", name: <ns>, tool_name: <child>}.
    const ns = choice.namespace || choice.name;
    const childName = choice.namespace ? (choice.name || choice.tool_name) : choice.tool_name;
    if (!ns || !childName) return "auto";
    const flat = `${ns}__${childName}`.replace(/[^a-zA-Z0-9_-]/g, "_");
    return allowedNames.has(flat) ? { type: "function", name: flat } : "auto";
  }
  if (!ALLOWED_TOOL_TYPES.has(choice.type)) return "auto";
  const name = choice.name || choice.function?.name;
  if (name && !allowedNames.has(name)) return "auto";
  return choice;
}

export class AgentasticExecutor extends DefaultExecutor {
  constructor() { super("agentastic"); }
  transformRequest(model, body, stream, credentials) {
    let transformed = super.transformRequest(model, body, stream, credentials);
    if (transformed && typeof transformed === "object" && !Array.isArray(transformed)) {
      transformed = { ...transformed };
      this._threadId = randomUUID();
      const clientMetadata =
        transformed.client_metadata && typeof transformed.client_metadata === "object" && !Array.isArray(transformed.client_metadata)
          ? transformed.client_metadata
          : {};
      transformed.client_metadata = { ...clientMetadata, turn_id: clientMetadata.turn_id || randomUUID() };
      if (typeof transformed.input === "string") {
        transformed.input = [
          { type: "message", role: "user", content: [{ type: "input_text", text: transformed.input }] },
        ];
      }
      if (Array.isArray(transformed.tools)) {
        transformed.tools = flattenAllowedTools(transformed.tools);
        const allowedNames = new Set(transformed.tools.map((t) => t.name || t.function?.name).filter(Boolean));
        transformed.tool_choice = filterToolChoice(transformed.tool_choice, allowedNames);
        if (transformed.tools.length === 0) delete transformed.tools;
      }
      // Codex can also carry late-bound tools in input items.
      if (Array.isArray(transformed.input)) {
        transformed.input = transformed.input.map((item) => {
          if (item?.type === "additional_tools" && Array.isArray(item.tools)) {
            return { ...item, tools: flattenAllowedTools(item.tools) };
          }
          return item;
        });
      }
    }
    return transformed;
  }
  buildHeaders(credentials, stream = true) {
    const headers = {
      "Content-Type": "application/json",
      ...(this.config.headers || {}),
      ...agentasticHeaders(credentials),
      "thread-id": this._threadId || randomUUID(),
    };
    if (stream) headers["Accept"] = "text/event-stream";
    return headers;
  }
  async refreshCredentials(credentials, log) {
    if (!credentials.refreshToken) return null;
    try {
      const result = await refreshAgentasticToken(credentials, log);
      if (result && !result.error) log?.info?.("TOKEN", "agentastic refreshed");
      return result;
    } catch (error) {
      log?.error?.("TOKEN", `agentastic refresh error: ${error.message}`);
      return null;
    }
  }
}
