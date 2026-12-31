import { WORKBUDDY_CLIENT_HEADERS, WORKBUDDY_CN_CLIENT_HEADERS } from "../utils/workbuddyGateway.js";

const WORKBUDDY_MEDIA_TAGS = new Set([
  "text-to-image",
  "image-to-image",
  "text-to-video",
  "image-to-video",
]);

function asRecord(val) {
  return val && typeof val === "object" && !Array.isArray(val) ? val : {};
}

function toNonEmptyString(val) {
  return typeof val === "string" && val.trim() ? val.trim() : "";
}

export function isWorkbuddyMediaModel(item) {
  const tags = Array.isArray(item?.tags) ? item.tags : [];
  return tags.length > 0 && tags.every((t) => typeof t === "string" && WORKBUDDY_MEDIA_TAGS.has(t));
}

/**
 * Normalizes GET /v3/config models response from WorkBuddy.
 */
export function normalizeWorkbuddyModelsResponse(data, ownedBy = "workbuddy") {
  const root = asRecord(data);
  const inner = asRecord(root.data);
  const payload = inner.models ?? root.models;

  const items = Array.isArray(payload)
    ? payload
    : payload && typeof payload === "object"
      ? Object.entries(asRecord(payload)).map(([id, value]) => ({ id, ...asRecord(value) }))
      : [];

  return items
    .map((value) => {
      const item = asRecord(value);
      const id = toNonEmptyString(item.id) || toNonEmptyString(item.model);
      if (!id) return null;
      if (isWorkbuddyMediaModel(item)) return null;
      const name = toNonEmptyString(item.name) || toNonEmptyString(item.displayName) || id;
      return { id, name, owned_by: ownedBy };
    })
    .filter(Boolean);
}

export const WORKBUDDY_MODELS_CONFIG = {
  url: "https://www.workbuddy.ai/v3/config",
  method: "GET",
  headers: {
    "Content-Type": "application/json",
    ...WORKBUDDY_CLIENT_HEADERS,
  },
  authHeader: "Authorization",
  authPrefix: "Bearer ",
  parseResponse: normalizeWorkbuddyModelsResponse,
};

// China edition: same catalogue endpoint on its own host, with the CN client
// fingerprint (the WAF flags discovery and chat calls that disagree on identity).
export const WORKBUDDY_CN_MODELS_CONFIG = {
  url: "https://www.workbuddy.cn/v3/config",
  method: "GET",
  headers: {
    "Content-Type": "application/json",
    ...WORKBUDDY_CN_CLIENT_HEADERS,
  },
  authHeader: "Authorization",
  authPrefix: "Bearer ",
  parseResponse: (data) => normalizeWorkbuddyModelsResponse(data, "workbuddy-cn"),
};
