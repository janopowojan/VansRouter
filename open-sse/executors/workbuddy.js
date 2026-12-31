import { DefaultExecutor } from "./default.js";
import { withWorkbuddyHeaders, sanitizeWorkbuddyBody } from "../utils/workbuddyGateway.js";
import { repairChatHistory } from "../utils/strictChatHistory.js";
import workbuddyRegistry from "../providers/registry/workbuddy.js";

/**
 * WorkbuddyExecutor — talks to https://www.workbuddy.ai/v2/chat/completions
 *
 * WorkBuddy (Tencent) enforces strict single-turn & multi-turn constraints:
 *   1. 11101: non-stream requests rejected -> force stream: true
 *   2. 11128: competitor prompts rejected -> bodyStringReplacements sanitization
 *   3. 11148: tool_call_sequence_broken -> tool sequence normalization
 *   4. 11155: trailing commentary / reasoning broken -> fold trailing commentary
 *   5. Gateway attribution headers: X-Conversation-Message-ID, X-Conversation-Request-ID, etc.
 */
export class WorkbuddyExecutor extends DefaultExecutor {
  constructor(provider = "workbuddy") {
    super(provider);
  }

  buildHeaders(credentials, stream = true, url, model, body = null) {
    const headers = super.buildHeaders(credentials, stream, url, model, body);
    withWorkbuddyHeaders(headers, body);
    return headers;
  }

  transformRequest(model, body, stream, credentials) {
    let transformed = super.transformRequest(model, body, stream, credentials);

    // 11101: Force stream on the wire; 9router will re-aggregate to JSON if client requested non-stream
    if (transformed && typeof transformed === "object") {
      transformed.stream = true;
    }

    // 11133 / tool schema & system prompt sanitization
    transformed = sanitizeWorkbuddyBody(transformed);

    // 11148 / 11155 / 11128 strict chat history repairs & competitor prompt neutralization
    const replacements = this.config?.bodyStringReplacements || workbuddyRegistry.bodyStringReplacements || [];
    transformed = repairChatHistory(transformed, {
      bodyStringReplacements: replacements,
      repairSequence: true,
    });

    return transformed;
  }

  parseError(response, bodyText) {
    if (bodyText) {
      try {
        const data = JSON.parse(bodyText);
        const code = data?.code;
        const msg = data?.msg || data?.message || data?.error?.message || "";

        let diagnosis = msg;
        if (code === 11101) diagnosis = `[11101] WorkBuddy requires streaming: ${msg}`;
        else if (code === 11128) diagnosis = `[11128] WorkBuddy rejected competitor agent prompt: ${msg}`;
        else if (code === 11133) diagnosis = `[11133] WorkBuddy tool schema error: ${msg}`;
        else if (code === 11148) diagnosis = `[11148] WorkBuddy tool call sequence broken: ${msg}`;
        else if (code === 11155) diagnosis = `[11155] WorkBuddy reasoning / trailing turn error: ${msg}`;

        return {
          status: response.status,
          code,
          message: diagnosis,
        };
      } catch {
        // Fall back to default parsing
      }
    }
    return super.parseError(response, bodyText);
  }
}
