import { createHash, randomBytes } from "node:crypto";

/**
 * WorkBuddy gateway compliance utilities (Issue #16978).
 *
 * Enforces mandatory headers, stable turn/conversation tracking, system prompt
 * injection, tool schema normalization (preventing upstream 11133 errors on DeepSeek/Kimi/GLM),
 * and competitor prompt anti-ban sanitization (preventing 11128 errors).
 */

// Pure-data identity constants live in workbuddyHeaders.js (no Node built-ins) so
// the provider registry can import them without pulling `node:crypto` into the
// browser bundle. Re-exported here so every existing import path keeps working.
import {
  WORKBUDDY_UA_VERSION,
  WORKBUDDY_USER_AGENT,
  WORKBUDDY_CLIENT_HEADERS,
  WORKBUDDY_DEFAULT_HEADERS,
  WORKBUDDY_CN_UA_VERSION,
  WORKBUDDY_CN_HOST,
  WORKBUDDY_CN_CLIENT_HEADERS,
  WORKBUDDY_CN_DEFAULT_HEADERS,
} from "./workbuddyHeaders.js";

export {
  WORKBUDDY_UA_VERSION,
  WORKBUDDY_USER_AGENT,
  WORKBUDDY_CLIENT_HEADERS,
  WORKBUDDY_DEFAULT_HEADERS,
  WORKBUDDY_CN_UA_VERSION,
  WORKBUDDY_CN_HOST,
  WORKBUDDY_CN_CLIENT_HEADERS,
  WORKBUDDY_CN_DEFAULT_HEADERS,
};

const SALT = randomBytes(16).toString("hex");

function idFor(kind, key) {
  return createHash("sha256").update(`${SALT}|${kind}|${key}`).digest("hex").slice(0, 32);
}

function hex32() {
  return randomBytes(16).toString("hex");
}

function signatureOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  let out = "";
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const type = typeof part.type === "string" ? part.type : "";
    if (type === "" || type === "text") {
      out += typeof part.text === "string" ? part.text : "";
    } else if (type !== "tool_result" && type !== "tool-result") {
      out += `[${type}:${createHash("sha256").update(JSON.stringify(part)).digest("hex").slice(0, 8)}]`;
    }
  }
  return out;
}

function answeredBefore(msgs, i) {
  const prev = msgs[i - 1];
  if (!prev || typeof prev !== "object") return false;
  if (prev.role === "tool") return true;
  return prev.role === "assistant" && Array.isArray(prev.tool_calls) && prev.tool_calls.length > 0;
}

export function turnKey(chat) {
  const msgs = Array.isArray(chat?.messages) ? chat.messages : [];
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i]?.role !== "user" || answeredBefore(msgs, i)) continue;
    const sig = signatureOf(msgs[i].content);
    if (sig) return `u${i}:${sig}`;
  }
  return "";
}

export function conversationKey(chat, session) {
  if (session) return `session:${session}`;
  const msgs = Array.isArray(chat?.messages) ? chat.messages : [];
  for (const m of msgs) {
    if (m?.role !== "user") continue;
    const sig = signatureOf(m?.content);
    if (sig) return `first:${sig}`;
  }
  return "";
}

/**
 * Attach conversation-tracking headers to pass Tencent's gateway attribution.
 */
export function withWorkbuddyHeaders(headers, body = null, session) {
  const b = body && typeof body === "object" ? body : null;
  const sess =
    session ||
    (typeof b?.session_id === "string" ? b.session_id : undefined) ||
    (typeof b?.prompt_cache_key === "string" ? b.prompt_cache_key : undefined);

  const conv = conversationKey(b, sess);
  const msg = hex32();

  const write = (name, val) => {
    if (typeof headers?.set === "function") {
      headers.set(name, val);
    } else if (headers && typeof headers === "object") {
      headers[name] = val;
    }
  };

  const has = (name) => {
    if (typeof headers?.has === "function") {
      return headers.has(name);
    }
    return Boolean(headers && headers[name]);
  };

  write("X-Conversation-Message-ID", msg);
  write("X-Request-ID", msg);

  if (!has("X-Conversation-Request-ID")) {
    const turn = turnKey(b);
    write("X-Conversation-Request-ID", turn ? idFor("turn", `${conv}|${turn}`) : hex32());
  }

  if (conv && !has("X-Conversation-ID")) {
    write("X-Conversation-ID", idFor("conversation", conv));
  }

  return headers;
}

// Tool schema normalization
const NAME_OK = /^[A-Za-z0-9_-]+$/;
const NUL_ESCAPE = /\\\\|\\0(?![0-9])/g;
const TYPES = new Set(["string", "number", "integer", "boolean", "object", "array", "null"]);
const SUB_ONE = [
  "items",
  "additionalItems",
  "unevaluatedItems",
  "contains",
  "not",
  "if",
  "then",
  "else",
  "propertyNames",
  "additionalProperties",
  "unevaluatedProperties",
];
const SUB_LIST = ["anyOf", "oneOf", "allOf", "prefixItems"];
const SUB_MAP = ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"];
const BOOL_OK = new Set(["additionalProperties", "unevaluatedProperties"]);

function safeToolName(name, taken) {
  const base = String(name).replace(/[^A-Za-z0-9_-]/g, "_") || "tool";
  let n = base;
  for (let i = 2; taken.has(n); i++) n = `${base}_${i}`;
  taken.add(n);
  return n;
}

function fitNulPattern(obj) {
  if (typeof obj.pattern !== "string" || !obj.pattern.includes("\\0")) return false;
  const p = obj.pattern.replace(NUL_ESCAPE, (m) => (m === "\\\\" ? m : "\\u0000"));
  if (p === obj.pattern) return false;
  obj.pattern = p;
  return true;
}

function fitTupleItems(obj) {
  if (!Array.isArray(obj.items)) return false;
  const list = obj.items.filter((v) => v && typeof v === "object");
  obj.items = list.length === 0 ? {} : list.length === 1 ? list[0] : { anyOf: list };
  delete obj.additionalItems;
  return true;
}

function fitSchemaEach(values, depth) {
  let changed = false;
  for (const v of values) if (fitSchema(v, depth)) changed = true;
  return changed;
}

export function fitSchema(s, depth = 0) {
  if (!s || typeof s !== "object" || depth > 64) return false;
  if (Array.isArray(s)) return fitSchemaEach(s, depth + 1);
  const obj = s;
  const pattern = fitNulPattern(obj);
  const items = fitTupleItems(obj);
  const nested = fitSchemaEach(Object.values(obj), depth + 1);
  return pattern || items || nested;
}

function valueType(v) {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (typeof v === "number") return Number.isInteger(v) ? "integer" : "number";
  return typeof v;
}

function listedTypes(s) {
  if (Array.isArray(s.type)) return s.type;
  return typeof s.type === "string" ? [s.type] : [];
}

function groupEnumByType(values) {
  const byType = new Map();
  for (const v of values) {
    const t = valueType(v);
    const group = byType.get(t);
    if (group) group.push(v);
    else byType.set(t, [v]);
  }
  if (byType.has("integer") && byType.has("number")) {
    byType.get("number").push(...byType.get("integer"));
    byType.delete("integer");
  }
  return byType;
}

function setSingleEnumType(s, byType, hasNull) {
  const [t] = byType.keys();
  const want = t === undefined ? "null" : hasNull ? [t, "null"] : t;
  if (JSON.stringify(want) === JSON.stringify(s.type)) return false;
  s.type = want;
  return true;
}

function splitEnumByType(s, byType, hasNull) {
  const split = [...byType].map(([t, vs]) => ({ type: t, enum: vs }));
  if (hasNull) split.push({ type: "null" });
  delete s.enum;
  delete s.type;
  if (Array.isArray(s.anyOf)) {
    s.allOf = [...(Array.isArray(s.allOf) ? s.allOf : []), { anyOf: split }];
  } else {
    s.anyOf = split;
  }
  return true;
}

function fitEnum(s) {
  if (!("enum" in s)) return false;
  if (!Array.isArray(s.enum) || s.enum.length === 0) {
    delete s.enum;
    return true;
  }
  if (listedTypes(s).filter((t) => t !== "null").length === 1) return false;
  const byType = groupEnumByType(s.enum);
  const hasNull = byType.delete("null");
  return byType.size <= 1
    ? setSingleEnumType(s, byType, hasNull)
    : splitEnumByType(s, byType, hasNull);
}

function subSchema(v, key) {
  if (typeof v !== "boolean" || BOOL_OK.has(key)) return v;
  return v ? {} : { not: {} };
}

function fitType(obj) {
  if (!("type" in obj)) return false;
  const list = (Array.isArray(obj.type) ? obj.type : [obj.type])
    .map((t) => (typeof t === "string" ? t.toLowerCase() : t))
    .filter((t) => TYPES.has(t));
  const uniq = [...new Set(list)];
  const want = uniq.length === 0 ? undefined : uniq.length === 1 ? uniq[0] : uniq;
  if (JSON.stringify(want) === JSON.stringify(obj.type)) return false;
  if (want === undefined) delete obj.type;
  else obj.type = want;
  return true;
}

function fitRequired(obj) {
  if ("required" in obj && !Array.isArray(obj.required)) {
    delete obj.required;
    return true;
  }
  if (Array.isArray(obj.required) && obj.required.some((k) => typeof k !== "string")) {
    obj.required = obj.required.filter((k) => typeof k === "string");
    return true;
  }
  return false;
}

function fitSlot(container, slot, key, depth) {
  const v0 = container[slot];
  const v = subSchema(v0, key);
  const replaced = v !== v0;
  if (replaced) container[slot] = v;
  const nested = fitShape(v, depth + 1);
  return replaced || nested;
}

function fitSubOne(obj, depth) {
  let changed = false;
  for (const k of SUB_ONE) {
    if (k in obj && fitSlot(obj, k, k, depth)) changed = true;
  }
  return changed;
}

function fitSubList(obj, depth) {
  let changed = false;
  for (const k of SUB_LIST) {
    const list = obj[k];
    if (!Array.isArray(list)) continue;
    list.forEach((_, i) => {
      if (fitSlot(list, i, k, depth)) changed = true;
    });
  }
  return changed;
}

function fitSubMap(obj, depth) {
  let changed = false;
  for (const k of SUB_MAP) {
    const m = obj[k];
    if (!m || typeof m !== "object" || Array.isArray(m)) continue;
    for (const name of Object.keys(m)) {
      if (fitSlot(m, name, k, depth)) changed = true;
    }
  }
  return changed;
}

export function fitShape(s, depth = 0) {
  if (!s || typeof s !== "object" || Array.isArray(s) || depth > 64) return false;
  const obj = s;
  const results = [
    fitType(obj),
    fitRequired(obj),
    fitEnum(obj),
    fitSubOne(obj, depth),
    fitSubList(obj, depth),
    fitSubMap(obj, depth),
  ];
  return results.some(Boolean);
}

function collectValidToolNames(tools) {
  const taken = new Set();
  for (const t of tools) {
    const n = t?.function?.name;
    if (typeof n === "string" && NAME_OK.test(n)) taken.add(n);
  }
  return taken;
}

function toolFunction(t) {
  const fn = t?.type === "function" || t?.function ? t.function : null;
  return fn && typeof fn === "object" ? fn : null;
}

function fitToolParameters(fn) {
  if (fn.parameters === undefined) return false;
  if (!fn.parameters || typeof fn.parameters !== "object" || Array.isArray(fn.parameters)) {
    fn.parameters = { type: "object", properties: {} };
    return true;
  }
  const schema = fitSchema(fn.parameters);
  const shape = fitShape(fn.parameters);
  return schema || shape;
}

function fitToolFunction(fn, taken, names, theirs) {
  let renamed = false;
  if (typeof fn.name === "string" && !NAME_OK.test(fn.name)) {
    const safe = safeToolName(fn.name, taken);
    names.set(safe, fn.name);
    theirs.set(fn.name, safe);
    fn.name = safe;
    renamed = true;
  }
  const params = fitToolParameters(fn);
  return renamed || params;
}

function renameMessageToolRefs(m, theirs) {
  if (Array.isArray(m?.tool_calls)) {
    for (const c of m.tool_calls) {
      const fn = c?.function;
      const safe = theirs.get(fn?.name);
      if (safe && fn) fn.name = safe;
    }
  }
  if (m?.role === "tool" && typeof m.name === "string" && theirs.has(m.name)) {
    m.name = theirs.get(m.name);
  }
}

export function fitTools(body) {
  const names = new Map();
  if (!Array.isArray(body?.tools) || !body.tools.length) return { changed: false, names };
  const tools = body.tools;
  const taken = collectValidToolNames(tools);
  const theirs = new Map();
  let changed = false;
  for (const t of tools) {
    const fn = toolFunction(t);
    if (fn && fitToolFunction(fn, taken, names, theirs)) changed = true;
  }
  if (theirs.size && Array.isArray(body.messages)) {
    for (const m of body.messages) renameMessageToolRefs(m, theirs);
  }
  return { changed, names };
}

export function sanitizeToolChoice(body) {
  if (!("tool_choice" in body)) return false;
  const choice = body.tool_choice;
  if (typeof choice === "string") {
    if (choice.trim().toLowerCase() === "none") {
      delete body.tool_choice;
      delete body.tools;
      delete body.functions;
      return true;
    }
    return false;
  }
  if (!choice || typeof choice !== "object" || Array.isArray(choice)) {
    delete body.tool_choice;
    return true;
  }
  const c = choice;
  const type = typeof c.type === "string" ? c.type.trim().toLowerCase() : "";
  if (type === "none") {
    delete body.tool_choice;
    delete body.tools;
    delete body.functions;
    return true;
  }
  if (type === "auto" || type === "required") {
    body.tool_choice = type;
    return true;
  }
  if (type === "function") {
    const fn = c.function;
    const name = typeof fn?.name === "string" ? fn.name.trim() : "";
    body.tool_choice = name || "auto";
    return true;
  }
  delete body.tool_choice;
  return true;
}

const BILLING_HEADER_RE = /x-anthropic-billing-header:[^\n]*\n?/gi;

function stripBillingHeader(text) {
  // A /g regex carries lastIndex between calls — reset it so .test() is stateless.
  BILLING_HEADER_RE.lastIndex = 0;
  if (!BILLING_HEADER_RE.test(text)) return text;
  BILLING_HEADER_RE.lastIndex = 0;
  return text.replace(BILLING_HEADER_RE, "").trim();
}

export function sanitizeWorkbuddyBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return body;
  const b = { ...body };

  // Normalize parameters
  if (b.max_completion_tokens !== undefined) {
    if (b.max_tokens === undefined) b.max_tokens = b.max_completion_tokens;
    delete b.max_completion_tokens;
  }

  // Normalize messages
  if (Array.isArray(b.messages) && b.messages.length > 0) {
    const msgs = b.messages.map((m) => {
      if (!m || typeof m !== "object") return m;
      const msg = { ...m };
      if (msg.role === "developer") msg.role = "system";
      if (typeof msg.content === "string") {
        const stripped = stripBillingHeader(msg.content);
        if (stripped !== msg.content) msg.content = stripped;
      }
      return msg;
    });

    // Enforce first message is system prompt
    if (msgs[0]?.role !== "system") {
      msgs.unshift({ role: "system", content: "You are a helpful assistant." });
    }

    // Gemini turn alignment (error 11153):
    // If ending with tool results followed by user messages, pad with an empty assistant message
    let i = msgs.length - 1;
    while (i >= 0 && msgs[i]?.role === "user") i--;
    if (i < msgs.length - 1 && i >= 0 && msgs[i]?.role === "tool") {
      msgs.splice(i + 1, 0, { role: "assistant", content: "" });
    }

    b.messages = msgs;
  }

  fitTools(b);
  sanitizeToolChoice(b);

  return b;
}
