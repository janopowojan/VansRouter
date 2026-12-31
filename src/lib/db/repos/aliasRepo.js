import { getAdapter } from "../driver.js";
import { parseJson, stringifyJson } from "../helpers/jsonCol.js";
import { makeKv } from "../helpers/kvStore.js";
import { invalidateUserModelCaps } from "../../userModelCaps.js";

const aliasKv = makeKv("modelAliases");
const customKv = makeKv("customModels");
const mitmKv = makeKv("mitmAlias");

// modelAliases: key=alias, value=modelString
export async function getModelAliases() {
  return await aliasKv.getAll();
}

export async function setModelAlias(alias, model) {
  await aliasKv.set(alias, model);
}

export async function deleteModelAlias(alias) {
  await aliasKv.remove(alias);
}

// customModels: key=`${providerAlias}|${id}|${type}`, value=full model object
function customKey(providerAlias, id, type) {
  return `${providerAlias}|${id}|${type}`;
}

export async function getCustomModels() {
  const all = await customKv.getAll();
  return Object.values(all);
}

// Atomic upsert inside transaction to prevent duplicate races.
// Re-adding an existing model updates caps/name/transport without resetting omitted fields.
// (Upstream's version of this is what carries the model-level `transport` marker the
// Live-STT dispatch reads; our previous check-then-insert skipped re-adds entirely.)
// `capsOverride` is the model editor's sparse override (only the fields the
// user set; {} = all Auto = clear). It is stored alongside the legacy `caps`
// and never merged with it: the runtime and /api/models read capsOverride
// only, so an old add-flow row ({vision, reasoning} defaults) can never
// turn a detected capability off by accident. Both paths invalidate the
// user-caps cache — an edit to an existing row must be visible on the next
// request, not after the TTL.
export async function addCustomModel({ providerAlias, id, type = "llm", name, caps, capsOverride, transport, upstreamModelId }) {
  const k = customKey(providerAlias, id, type);
  const db = await getAdapter();
  const cleanUpstream = typeof upstreamModelId === "string" && upstreamModelId.trim()
    ? upstreamModelId.trim()
    : null;
  let added = false;
  db.transaction(() => {
    const row = db.get(`SELECT value FROM kv WHERE scope = 'customModels' AND key = ?`, [k]);
    if (row) {
      const prev = parseJson(row.value) || {};
      const next = {
        ...prev,
        ...(name ? { name } : {}),
        ...(caps ? { caps } : {}),
        ...(capsOverride !== undefined ? { capsOverride } : {}),
        ...(transport ? { transport } : {}),
        ...(cleanUpstream ? { upstreamModelId: cleanUpstream } : {}),
      };
      db.run(`UPDATE kv SET value = ? WHERE scope = 'customModels' AND key = ?`, [stringifyJson(next), k]);
      return;
    }
    const value = stringifyJson({
      providerAlias,
      id,
      type,
      name: name || id,
      ...(caps ? { caps } : {}),
      ...(capsOverride !== undefined ? { capsOverride } : {}),
      ...(transport ? { transport } : {}),
      ...(cleanUpstream ? { upstreamModelId: cleanUpstream } : {}),
    });
    db.run(`INSERT INTO kv(scope, key, value) VALUES('customModels', ?, ?)`, [k, value]);
    added = true;
  });
  invalidateUserModelCaps();
  return added;
}

export async function addCustomModelsBulk(models = []) {
  if (!Array.isArray(models) || models.length === 0) return 0;
  const db = await getAdapter();
  let addedCount = 0;
  db.transaction(() => {
    for (const item of models) {
      const { providerAlias, id, type = "llm", name } = item || {};
      if (!providerAlias || !id) continue;
      const k = customKey(providerAlias, id, type);
      const row = db.get(`SELECT 1 FROM kv WHERE scope = 'customModels' AND key = ?`, [k]);
      if (row) continue;
      const value = stringifyJson({ providerAlias, id, type, name: name || id });
      db.run(`INSERT INTO kv(scope, key, value) VALUES('customModels', ?, ?)`, [k, value]);
      addedCount += 1;
    }
  });
  return addedCount;
}

export async function deleteCustomModel({ providerAlias, id, type = "llm" }) {
  await customKv.remove(customKey(providerAlias, id, type));
  invalidateUserModelCaps();
}

// mitmAlias: key=toolName, value=mappings object
export async function getMitmAlias(toolName) {
  if (toolName) {
    const v = await mitmKv.get(toolName);
    return v || {};
  }
  return await mitmKv.getAll();
}

export async function setMitmAliasAll(toolName, mappings) {
  await mitmKv.set(toolName, mappings || {});
}
