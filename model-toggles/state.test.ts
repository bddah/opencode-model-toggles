import assert from "node:assert/strict"
import { test } from "node:test"
import {
  applyModelEnabled,
  applyProviderActivation,
  buildSnapshot,
  emptyState,
  isModelDisabled,
  isProviderDisabled,
  modelKey,
  normalizeState,
  parseModelKey,
  sameState,
  setModelDisabled,
  setProviderDisabled,
  setProviderModelsDisabled,
  type CatalogProvider,
  type ToggleState,
} from "./state.ts"

test("modelKey keeps slashes inside the model ID", () => {
  assert.equal(modelKey("cloudru", "GigaChat/GigaChat-4-708B-A41"), "cloudru/GigaChat/GigaChat-4-708B-A41")
  assert.deepEqual(parseModelKey("cloudru/GigaChat/GigaChat-4-708B-A41"), {
    providerID: "cloudru",
    modelID: "GigaChat/GigaChat-4-708B-A41",
  })
  assert.deepEqual(parseModelKey("deepseek/deepseek-flash"), { providerID: "deepseek", modelID: "deepseek-flash" })
})

test("parseModelKey rejects malformed keys", () => {
  for (const bad of ["", "deepseek", "/model", "provider/", "/"]) {
    assert.equal(parseModelKey(bad), null, bad)
  }
})

test("normalizeState turns garbage into an empty state", () => {
  for (const raw of [undefined, null, 42, "text", [], {}]) {
    assert.deepEqual(normalizeState(raw), { disabledProviders: [], disabledModels: [] })
  }
})

test("normalizeState trims, dedupes and drops invalid entries", () => {
  const raw = {
    disabledProviders: [" timeweb ", "timeweb", "", 7, null, "deepseek"],
    disabledModels: ["deepseek/a", "deepseek/a", "broken", "/x", "y/", "cloudru/GigaChat/GigaChat-4-708B-A41", 3],
    extra: "ignored",
  }
  assert.deepEqual(normalizeState(raw), {
    disabledProviders: ["timeweb", "deepseek"],
    disabledModels: ["deepseek/a", "cloudru/GigaChat/GigaChat-4-708B-A41"],
  })
})

test("normalizeState is idempotent", () => {
  const once = normalizeState({ disabledProviders: ["a", "a"], disabledModels: ["p/m"] })
  assert.deepEqual(normalizeState(once), once)
})

test("setProviderDisabled adds and removes a provider", () => {
  const s0 = emptyState()
  const s1 = setProviderDisabled(s0, "timeweb", true)
  assert.deepEqual(s1.disabledProviders, ["timeweb"])
  assert.equal(isProviderDisabled(s1, "timeweb"), true)
  assert.equal(isProviderDisabled(s1, "timeweb2"), false)
  // No-op returns the same object.
  assert.equal(setProviderDisabled(s1, "timeweb", true), s1)
  assert.equal(setProviderDisabled(s1, "other", false), s1)
  const s2 = setProviderDisabled(s1, "timeweb", false)
  assert.deepEqual(s2.disabledProviders, [])
})

test("setModelDisabled adds and removes a model without touching others", () => {
  const s1 = setModelDisabled(emptyState(), "timeweb", "model-a", true)
  assert.deepEqual(s1.disabledModels, ["timeweb/model-a"])
  assert.equal(isModelDisabled(s1, "timeweb", "model-a"), true)
  assert.equal(isModelDisabled(s1, "timeweb", "model-b"), false)
  assert.equal(isModelDisabled(s1, "timeweb2", "model-a"), false)
  assert.equal(setModelDisabled(s1, "timeweb", "model-a", true), s1)
  assert.equal(setModelDisabled(s1, "timeweb", "other", false), s1)
  const s2 = setModelDisabled(s1, "timeweb", "model-a", false)
  assert.deepEqual(s2.disabledModels, [])
})

test("setModelDisabled handles model IDs containing a slash", () => {
  const s1 = setModelDisabled(emptyState(), "cloudru", "GigaChat/GigaChat-4-708B-A41", true)
  assert.equal(isModelDisabled(s1, "cloudru", "GigaChat/GigaChat-4-708B-A41"), true)
  const s2 = setModelDisabled(s1, "cloudru", "GigaChat/GigaChat-4-708B-A41", false)
  assert.deepEqual(s2.disabledModels, [])
})

test("setProviderModelsDisabled affects only the given provider", () => {
  const s0 = setModelDisabled(emptyState(), "timeweb2", "x", true)
  const s1 = setProviderModelsDisabled(s0, "timeweb", ["a", "b"], true)
  assert.equal(isModelDisabled(s1, "timeweb", "a"), true)
  assert.equal(isModelDisabled(s1, "timeweb", "b"), true)
  assert.equal(isModelDisabled(s1, "timeweb2", "a"), false)
  assert.equal(isModelDisabled(s1, "timeweb2", "x"), true)

  const s2 = setProviderModelsDisabled(s1, "timeweb", ["a", "b"], false)
  assert.deepEqual(s2.disabledModels, ["timeweb2/x"])
  // Already in the requested state: same object.
  assert.equal(setProviderModelsDisabled(s2, "timeweb", ["a", "b"], false), s2)
})

test("setProviderModelsDisabled does not duplicate already disabled models", () => {
  const s0 = setModelDisabled(emptyState(), "p", "a", true)
  const s1 = setProviderModelsDisabled(s0, "p", ["a", "b"], true)
  assert.deepEqual(s1.disabledModels, ["p/a", "p/b"])
})

test("applyProviderActivation only overrides providers disabled by this plugin", () => {
  const state: ToggleState = { disabledProviders: ["timeweb"], disabledModels: [] }
  assert.equal(applyProviderActivation("enabled", state, "timeweb"), "disabled")
  assert.equal(applyProviderActivation("auto", state, "timeweb"), "disabled")
  assert.equal(applyProviderActivation("disabled", state, "timeweb"), "disabled")
  assert.equal(applyProviderActivation("enabled", state, "deepseek"), "enabled")
  assert.equal(applyProviderActivation("auto", state, "deepseek"), "auto")
  assert.equal(applyProviderActivation("disabled", state, "deepseek"), "disabled")
})

test("applyModelEnabled only turns off models disabled by this plugin", () => {
  const state: ToggleState = { disabledProviders: [], disabledModels: ["p/a"] }
  assert.equal(applyModelEnabled(true, state, "p", "a"), false)
  assert.equal(applyModelEnabled(false, state, "p", "a"), false)
  assert.equal(applyModelEnabled(true, state, "p", "b"), true)
  assert.equal(applyModelEnabled(false, state, "p", "b"), false)
})

test("sameState ignores order and duplicates", () => {
  const a: ToggleState = { disabledProviders: ["a", "b"], disabledModels: ["p/1", "p/2"] }
  const b: ToggleState = { disabledProviders: ["b", "a", "a"], disabledModels: ["p/2", "p/1"] }
  assert.equal(sameState(a, b), true)
  assert.equal(sameState(a, { disabledProviders: ["a"], disabledModels: ["p/1", "p/2"] }), false)
})

const catalog: CatalogProvider[] = [
  {
    id: "timeweb2",
    name: "Timeweb 2",
    activation: "enabled",
    models: [{ id: "m2", name: "Model 2", type: "chat", baseEnabled: true }],
  },
  {
    id: "timeweb",
    name: "Timeweb",
    activation: "enabled",
    models: [
      { id: "m1", name: "Model 1", type: "chat", baseEnabled: true },
      { id: "m-off", name: "Off by config", type: "chat", baseEnabled: false },
    ],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    activation: "auto",
    models: [{ id: "claude", name: "Claude", type: "chat", baseEnabled: true }],
  },
  {
    id: "opencode",
    name: "OpenCode",
    activation: "auto",
    models: [{ id: "free", name: "Free", type: "chat", baseEnabled: true }],
  },
  {
    id: "hidden",
    name: "Hidden",
    activation: "disabled",
    models: [{ id: "x", name: "X", type: "chat", baseEnabled: true }],
  },
]

test("buildSnapshot shows active, configured and plugin-disabled providers only", () => {
  const state = setProviderDisabled(emptyState(), "timeweb", true)
  const snap = buildSnapshot(catalog, state, ["timeweb2", "opencode"])
  assert.deepEqual(
    snap.providers.map((p) => p.id),
    ["hidden", "opencode", "timeweb", "timeweb2"],
  )
  assert.equal(snap.providers.some((p) => p.id === "anthropic"), false)
  assert.deepEqual(snap.disabledProviders, ["timeweb"])
})

test("buildSnapshot sorts providers by name", () => {
  const snap = buildSnapshot(catalog, emptyState(), ["timeweb", "timeweb2"])
  assert.deepEqual(
    snap.providers.map((p) => p.name),
    ["Hidden", "Timeweb", "Timeweb 2"],
  )
})

test("buildSnapshot marks plugin-disabled provider as disabled but not locked", () => {
  const state = setProviderDisabled(emptyState(), "timeweb", true)
  const snap = buildSnapshot(catalog, state, ["timeweb2"])
  const tw = snap.providers.find((p) => p.id === "timeweb")!
  assert.equal(tw.disabled, true)
  assert.equal(tw.enabled, false)
  assert.equal(tw.locked, false)
  assert.equal(tw.available, false)
  assert.equal(tw.activation, "enabled")
})

test("buildSnapshot marks base-disabled provider as locked", () => {
  const snap = buildSnapshot(catalog, emptyState(), [])
  const hidden = snap.providers.find((p) => p.id === "hidden")!
  assert.equal(hidden.disabled, true)
  assert.equal(hidden.enabled, false)
  assert.equal(hidden.locked, true)
  assert.equal(hidden.available, false)
})

test("buildSnapshot computes effective model state", () => {
  const state = setModelDisabled(emptyState(), "timeweb", "m1", true)
  const snap = buildSnapshot(catalog, state, ["timeweb", "timeweb2"])
  const tw = snap.providers.find((p) => p.id === "timeweb")!
  const m1 = tw.models.find((m) => m.id === "m1")!
  assert.deepEqual(m1, {
    id: "m1",
    name: "Model 1",
    type: "chat",
    baseEnabled: true,
    disabled: true,
    enabled: false,
    locked: false,
  })
  const off = tw.models.find((m) => m.id === "m-off")!
  assert.equal(off.baseEnabled, false)
  assert.equal(off.disabled, false)
  assert.equal(off.enabled, false)
  assert.equal(off.locked, true)
  assert.deepEqual(snap.disabledModels, ["timeweb/m1"])
})

test("buildSnapshot keeps active auto providers with enabled state", () => {
  const snap = buildSnapshot(catalog, emptyState(), ["opencode"])
  const oc = snap.providers.find((p) => p.id === "opencode")!
  assert.equal(oc.activation, "auto")
  assert.equal(oc.available, true)
  assert.equal(oc.enabled, true)
  assert.equal(oc.disabled, false)
  assert.equal(oc.locked, false)
})

test("buildSnapshot hides auto providers that are not active", () => {
  const snap = buildSnapshot(catalog, emptyState(), ["timeweb", "timeweb2"])
  assert.equal(snap.providers.some((p) => p.id === "opencode"), false)
  assert.equal(snap.providers.some((p) => p.id === "anthropic"), false)
})

test("buildSnapshot handles an empty catalog", () => {
  assert.deepEqual(buildSnapshot([], emptyState(), []), {
    providers: [],
    disabledProviders: [],
    disabledModels: [],
  })
})
