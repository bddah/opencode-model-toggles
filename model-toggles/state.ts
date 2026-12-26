import type { ListOutput, ModelWire, ProviderWire } from "./rpc.js"

// Durable toggle state stored in ctx.storage.
export interface ToggleState {
  disabledProviders: string[]
  disabledModels: string[]
}

export type Activation = "auto" | "enabled" | "disabled"

export interface CatalogModel {
  id: string
  name: string
  type: string
  baseEnabled: boolean
}

export interface CatalogProvider {
  id: string
  name: string
  activation: Activation
  models: CatalogModel[]
}

export function emptyState(): ToggleState {
  return { disabledProviders: [], disabledModels: [] }
}

// Model IDs may contain "/" (e.g. "GigaChat/GigaChat-4-708B-A41"), so only the
// first slash separates the provider from the model.
export function modelKey(providerID: string, modelID: string): string {
  return `${providerID}/${modelID}`
}

export function parseModelKey(key: string): { providerID: string; modelID: string } | null {
  const i = key.indexOf("/")
  if (i <= 0 || i === key.length - 1) return null
  return { providerID: key.slice(0, i), modelID: key.slice(i + 1) }
}

function cleanList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of value) {
    if (typeof item !== "string") continue
    const s = item.trim()
    if (!s || seen.has(s)) continue
    seen.add(s)
    out.push(s)
  }
  return out
}

// Accepts anything that came from storage or an older plugin version and
// returns a valid state. Unknown fields are dropped.
export function normalizeState(raw: unknown): ToggleState {
  if (!raw || typeof raw !== "object") return emptyState()
  const rec = raw as Record<string, unknown>
  const disabledProviders = cleanList(rec.disabledProviders)
  const disabledModels = cleanList(rec.disabledModels).filter((key) => parseModelKey(key) !== null)
  return { disabledProviders, disabledModels }
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a)
  const setB = new Set(b)
  if (setA.size !== setB.size) return false
  for (const item of setA) if (!setB.has(item)) return false
  return true
}

export function sameState(a: ToggleState, b: ToggleState): boolean {
  return sameSet(a.disabledProviders, b.disabledProviders) && sameSet(a.disabledModels, b.disabledModels)
}

export function isProviderDisabled(state: ToggleState, providerID: string): boolean {
  return state.disabledProviders.includes(providerID)
}

export function isModelDisabled(state: ToggleState, providerID: string, modelID: string): boolean {
  return state.disabledModels.includes(modelKey(providerID, modelID))
}

export function setProviderDisabled(state: ToggleState, providerID: string, disabled: boolean): ToggleState {
  const has = state.disabledProviders.includes(providerID)
  if (disabled === has) return state
  return {
    ...state,
    disabledProviders: disabled
      ? [...state.disabledProviders, providerID]
      : state.disabledProviders.filter((id) => id !== providerID),
  }
}

export function setModelDisabled(state: ToggleState, providerID: string, modelID: string, disabled: boolean): ToggleState {
  const key = modelKey(providerID, modelID)
  const has = state.disabledModels.includes(key)
  if (disabled === has) return state
  return {
    ...state,
    disabledModels: disabled
      ? [...state.disabledModels, key]
      : state.disabledModels.filter((k) => k !== key),
  }
}

export function setProviderModelsDisabled(
  state: ToggleState,
  providerID: string,
  modelIDs: readonly string[],
  disabled: boolean,
): ToggleState {
  const keys = new Set(modelIDs.map((id) => modelKey(providerID, id)))
  const kept = state.disabledModels.filter((k) => {
    const parsed = parseModelKey(k)
    return !(parsed && parsed.providerID === providerID && keys.has(k))
  })
  const next = disabled ? [...kept, ...keys] : kept
  if (sameSet(state.disabledModels, next)) return state
  return { ...state, disabledModels: Array.from(new Set(next)) }
}

// What the provider transform writes to Provider.Info.activation.
export function applyProviderActivation(base: Activation, state: ToggleState, providerID: string): Activation {
  if (isProviderDisabled(state, providerID)) return "disabled"
  return base
}

// What the model transform writes to Model.Info.enabled.
export function applyModelEnabled(base: boolean, state: ToggleState, providerID: string, modelID: string): boolean {
  if (isModelDisabled(state, providerID, modelID)) return false
  return base
}

// Builds the GUI/RPC snapshot: catalog providers and models with effective state.
export function buildSnapshot(
  catalog: readonly CatalogProvider[],
  state: ToggleState,
  activeProviderIDs: Iterable<string>,
): ListOutput {
  const active = new Set(activeProviderIDs)
  const disabledProviders = new Set(state.disabledProviders)
  const disabledModels = new Set(state.disabledModels)
  const providers: ProviderWire[] = []

  for (const p of catalog) {
    const disabledByPlugin = disabledProviders.has(p.id)
    const locked = p.activation === "disabled"
    const disabled = disabledByPlugin || locked
    const available = active.has(p.id) && !disabled
    // Hide catalog templates the user has no connection for: only show active
    // providers, configured ones, and anything this plugin disabled.
    if (!available && !disabledByPlugin && !locked && p.activation !== "enabled") continue

    const models: ModelWire[] = p.models.map((m) => {
      const modelDisabled = disabledModels.has(modelKey(p.id, m.id))
      const baseEnabled = m.baseEnabled
      return {
        id: m.id,
        name: m.name || m.id,
        type: m.type,
        baseEnabled,
        disabled: modelDisabled,
        enabled: baseEnabled && !modelDisabled,
        locked: !baseEnabled,
      }
    })

    providers.push({
      id: p.id,
      name: p.name || p.id,
      activation: p.activation,
      available,
      enabled: !disabled,
      disabled,
      locked,
      models,
    })
  }

  providers.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  return {
    providers,
    disabledProviders: [...state.disabledProviders],
    disabledModels: [...state.disabledModels],
  }
}
