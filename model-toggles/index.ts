import { Plugin } from "@opencode/plugin"
import type { ModelEditor } from "@opencode/plugin/promise/model"
import type { ProviderEditor } from "@opencode/plugin/promise/provider"
import { ModelTogglesRpc, type ListOutput } from "./rpc.js"
import {
  applyProviderActivation,
  buildSnapshot,
  emptyState,
  isModelDisabled,
  normalizeState,
  sameState,
  setModelDisabled,
  setProviderDisabled,
  setProviderModelsDisabled,
  type Activation,
  type CatalogProvider,
  type ToggleState,
} from "./state.js"

const STORAGE_KEY = "state"

function asActivation(value: unknown): Activation {
  return value === "enabled" || value === "disabled" ? value : "auto"
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

// JSON Schema inputs arrive as `unknown` in TypeScript; these guards narrow
// them and give a clear error if the host ever passes something unexpected.
function readRecord(input: unknown): Record<string, unknown> {
  return input && typeof input === "object" ? (input as Record<string, unknown>) : {}
}

function readString(input: unknown, key: string): string {
  const v = readRecord(input)[key]
  if (typeof v !== "string" || v.length === 0) throw new Error(`Поле ${key} должно быть непустой строкой`)
  return v
}

function readBool(input: unknown, key: string): boolean {
  const v = readRecord(input)[key]
  if (typeof v !== "boolean") throw new Error(`Поле ${key} должно быть true или false`)
  return v
}

function readOptionalString(input: unknown, key: string): string | undefined {
  const v = readRecord(input)[key]
  return typeof v === "string" && v.length > 0 ? v : undefined
}

export default Plugin.define({
  id: "model-toggles",
  async setup(ctx) {
    let state: ToggleState = normalizeState(await ctx.storage.get(STORAGE_KEY))

    // Catalog captured from the provider transform: every provider and its raw
    // models before this plugin's toggles are applied.
    let catalog: CatalogProvider[] = []

    function onProviderTransform(editor: ProviderEditor) {
      const next: CatalogProvider[] = []
      for (const record of editor.list()) {
        const provider = record.provider
        next.push({
          id: provider.id,
          name: provider.name || provider.id,
          activation: asActivation(provider.activation),
          models: Array.from(record.models.values()).map((model) => ({
            id: model.id,
            name: model.name || model.id,
            type: typeof model.type === "string" ? model.type : "",
            baseEnabled: model.enabled !== false,
          })),
        })
      }
      catalog = next

      for (const provider of next) {
        const activation = applyProviderActivation(provider.activation, state, provider.id)
        if (activation === provider.activation) continue
        editor.update(provider.id, (draft) => {
          draft.activation = activation
        })
      }
    }

    function onModelTransform(editor: ModelEditor) {
      for (const model of editor.list()) {
        const enabled = model.enabled !== false
        // Once our transform runs last, `enabled` here is the real base value
        // (including config `disabled`) because our own edit is applied after.
        const provider = catalog.find((p) => p.id === model.providerID)
        const entry = provider?.models.find((m) => m.id === model.id)
        if (entry && entry.baseEnabled !== enabled) entry.baseEnabled = enabled
        if (!enabled || !isModelDisabled(state, model.providerID, model.id)) continue
        editor.update(model.providerID, model.id, (draft) => {
          draft.enabled = false
        })
      }
    }

    type Registration = { dispose: () => Promise<void> }
    let providerRegistration: Registration | undefined
    let modelRegistration: Registration | undefined
    let transformsSettled = false

    // External plugins activate before OpenCode's late built-in config transforms,
    // which reset provider activation for every configured provider. Re-registering
    // appends our transforms at the end of the chain so toggles win over config.
    async function installTransforms(): Promise<void> {
      const previousProvider = providerRegistration
      const previousModel = modelRegistration
      providerRegistration = await ctx.provider.transform(onProviderTransform)
      modelRegistration = await ctx.model.transform(onModelTransform)
      await previousProvider?.dispose()
      await previousModel?.dispose()
    }

    async function settleTransforms(): Promise<void> {
      if (transformsSettled) return
      transformsSettled = true
      await installTransforms()
    }

    await installTransforms()

    let queue: Promise<unknown> = Promise.resolve()
    function enqueue<T>(fn: () => Promise<T>): Promise<T> {
      const next = queue.then(fn, fn)
      queue = next.then(
        () => undefined,
        () => undefined,
      )
      return next
    }

    const events = new AbortController()
    void (async () => {
      try {
        for await (const _event of ctx.event.subscribe({ types: ["plugin.updated"], signal: events.signal })) {
          if (events.signal.aborted) break
          transformsSettled = false
          await enqueue(() => settleTransforms())
        }
      } catch (e) {
        if (!events.signal.aborted) console.error(`[model-toggles] event stream error: ${errorText(e)}`)
      }
    })()

    async function ensureCatalog(): Promise<void> {
      if (catalog.length > 0) return
      await ctx.provider.reload()
      await ctx.model.reload()
    }

    async function snapshot(): Promise<ListOutput> {
      await settleTransforms()
      await ensureCatalog()
      let activeIDs: string[] = []
      try {
        const res = await ctx.provider.list()
        activeIDs = (res?.data ?? []).map((p) => p.id)
      } catch {
        // Fall back to configured providers when the provider API is unavailable.
        activeIDs = catalog.filter((p) => p.activation === "enabled").map((p) => p.id)
      }
      return buildSnapshot(catalog, state, activeIDs)
    }

    async function commit(next: ToggleState, providerChanged: boolean): Promise<ListOutput> {
      await settleTransforms()
      const normalized = normalizeState(next)
      if (sameState(state, normalized)) return snapshot()
      state = normalized
      await ctx.storage.set(STORAGE_KEY, state as any)
      if (providerChanged) await ctx.provider.reload()
      await ctx.model.reload()
      return snapshot()
    }

    function requireProvider(providerID: string): CatalogProvider {
      const provider = catalog.find((p) => p.id === providerID)
      if (!provider) throw new Error(`Провайдер не найден: ${providerID}`)
      return provider
    }

    function requireModel(providerID: string, modelID: string) {
      const provider = requireProvider(providerID)
      const model = provider.models.find((m) => m.id === modelID)
      if (!model) throw new Error(`Модель не найдена: ${providerID}/${modelID}`)
      return { provider, model }
    }

    async function setProvider(providerID: string, enabled: boolean): Promise<ListOutput> {
      await ensureCatalog()
      const provider = requireProvider(providerID)
      if (provider.activation === "disabled") {
        throw new Error(`Провайдер ${providerID} выключен в конфигурации и не управляется плагином`)
      }
      return commit(setProviderDisabled(state, providerID, !enabled), true)
    }

    async function setModel(providerID: string, modelID: string, enabled: boolean): Promise<ListOutput> {
      await ensureCatalog()
      const { model } = requireModel(providerID, modelID)
      if (enabled && !model.baseEnabled) {
        throw new Error(`Модель ${providerID}/${modelID} выключена в конфигурации и не может быть включена плагином`)
      }
      return commit(setModelDisabled(state, providerID, modelID, !enabled), false)
    }

    async function setProviderModels(providerID: string, enabled: boolean): Promise<ListOutput> {
      await ensureCatalog()
      const provider = requireProvider(providerID)
      const ids = provider.models.filter((m) => (enabled ? m.baseEnabled : true)).map((m) => m.id)
      return commit(setProviderModelsDisabled(state, providerID, ids, !enabled), false)
    }

    async function reset(): Promise<ListOutput> {
      return commit(emptyState(), true)
    }

    const rpcRegistration = await ctx.rpc.register(ModelTogglesRpc, {
      list: () => enqueue(() => snapshot()),
      setProvider: (input) => {
        const providerID = readString(input, "providerID")
        const enabled = readBool(input, "enabled")
        return enqueue(() => setProvider(providerID, enabled))
      },
      setModel: (input) => {
        const providerID = readString(input, "providerID")
        const modelID = readString(input, "modelID")
        const enabled = readBool(input, "enabled")
        return enqueue(() => setModel(providerID, modelID, enabled))
      },
      setProviderModels: (input) => {
        const providerID = readString(input, "providerID")
        const enabled = readBool(input, "enabled")
        return enqueue(() => setProviderModels(providerID, enabled))
      },
      reset: () => enqueue(() => reset()),
    })

    // --- tools ---------------------------------------------------------------

    const toolBase = {
      options: { namespace: "models", codemode: true },
    }

    function formatSnapshot(snap: ListOutput, filter: { providerID?: string; query?: string } = {}): string {
      const q = (filter.query ?? "").trim().toLowerCase()
      const lines: string[] = []
      for (const p of snap.providers) {
        if (filter.providerID && p.id !== filter.providerID) continue
        const providerMatches = !q || p.id.toLowerCase().includes(q) || p.name.toLowerCase().includes(q)
        const models = providerMatches
          ? p.models
          : p.models.filter((m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q))
        if (!providerMatches && models.length === 0) continue
        const on = models.filter((m) => m.enabled).length
        lines.push(`${p.disabled ? "❌" : "✅"} ${p.name} (${p.id}) – ${on}/${models.length} моделей включено`)
        for (const m of models) {
          const mark = m.locked ? "🔒" : m.enabled ? "✅" : "❌"
          lines.push(`  ${mark} ${m.id} – ${m.name}${m.type ? ` [${m.type}]` : ""}`)
        }
      }
      if (lines.length === 0) return "Ничего не найдено."
      const totalModels = snap.providers.reduce((n, p) => n + p.models.length, 0)
      const enabledModels = snap.providers.reduce((n, p) => n + p.models.filter((m) => m.enabled).length, 0)
      const offProviders = snap.providers.filter((p) => p.disabled).length
      const header =
        `Провайдеров: ${snap.providers.length} (выключено: ${offProviders}); ` +
        `моделей включено: ${enabledModels} из ${totalModels}.\n` +
        `✅ включено, ❌ выключено, 🔒 выключено в конфигурации.\n\n`
      return header + lines.join("\n")
    }

    await ctx.tool.transform((editor) => {
      editor.namespace({
        name: "models",
        description: "Управление списком доступных провайдеров и моделей OpenCode: включение и выключение.",
      })

      editor.add({
        ...toolBase,
        name: "list",
        description:
          "Показать провайдеров и моделей с состоянием включения. Можно отфильтровать по провайдеру или ключевому слову.",
        input: {
          type: "object",
          properties: {
            providerID: { type: "string", description: "ID провайдера, напр. timeweb, deepseek, cloudru" },
            query: { type: "string", description: "Подстрока в ID или имени провайдера/модели" },
          },
          additionalProperties: false,
        },
        execute: async (input) => {
          const snap = await enqueue(() => snapshot())
          return {
            content: formatSnapshot(snap, {
              providerID: readOptionalString(input, "providerID"),
              query: readOptionalString(input, "query"),
            }),
          }
        },
      })

      editor.add({
        ...toolBase,
        name: "set_provider",
        description: "Включить или выключить провайдера целиком (все его модели скрываются из каталога).",
        input: {
          type: "object",
          properties: {
            providerID: { type: "string", description: "ID провайдера" },
            enabled: { type: "boolean", description: "true – включить, false – выключить" },
          },
          required: ["providerID", "enabled"],
          additionalProperties: false,
        },
        execute: async (input) => {
          try {
            const providerID = readString(input, "providerID")
            const enabled = readBool(input, "enabled")
            const snap = await enqueue(() => setProvider(providerID, enabled))
            const p = snap.providers.find((x) => x.id === providerID)
            const on = p ? p.models.filter((m) => m.enabled).length : 0
            const total = p ? p.models.length : 0
            return {
              content: `${enabled ? "Провайдер включён" : "Провайдер выключен"}: ${p?.name ?? providerID} (${providerID}). Моделей включено: ${on} из ${total}.`,
            }
          } catch (e) {
            return { content: `Ошибка: ${errorText(e)}` }
          }
        },
      })

      editor.add({
        ...toolBase,
        name: "set_model",
        description: "Включить или выключить одну модель у провайдера.",
        input: {
          type: "object",
          properties: {
            providerID: { type: "string", description: "ID провайдера" },
            modelID: { type: "string", description: "ID модели" },
            enabled: { type: "boolean", description: "true – включить, false – выключить" },
          },
          required: ["providerID", "modelID", "enabled"],
          additionalProperties: false,
        },
        execute: async (input) => {
          try {
            const providerID = readString(input, "providerID")
            const modelID = readString(input, "modelID")
            const enabled = readBool(input, "enabled")
            const snap = await enqueue(() => setModel(providerID, modelID, enabled))
            const m = snap.providers.find((p) => p.id === providerID)?.models.find((x) => x.id === modelID)
            return {
              content: `${enabled ? "Модель включена" : "Модель выключена"}: ${m?.name ?? modelID} (${providerID}/${modelID}).`,
            }
          } catch (e) {
            return { content: `Ошибка: ${errorText(e)}` }
          }
        },
      })

      editor.add({
        ...toolBase,
        name: "set_provider_models",
        description: "Включить или выключить все модели одного провайдера разом.",
        input: {
          type: "object",
          properties: {
            providerID: { type: "string", description: "ID провайдера" },
            enabled: { type: "boolean", description: "true – включить все модели, false – выключить" },
          },
          required: ["providerID", "enabled"],
          additionalProperties: false,
        },
        execute: async (input) => {
          try {
            const providerID = readString(input, "providerID")
            const enabled = readBool(input, "enabled")
            const snap = await enqueue(() => setProviderModels(providerID, enabled))
            const p = snap.providers.find((x) => x.id === providerID)
            const on = p ? p.models.filter((m) => m.enabled).length : 0
            const total = p ? p.models.length : 0
            return {
              content: `Модели провайдера ${p?.name ?? providerID}: ${enabled ? "включены" : "выключены"}. Включено: ${on} из ${total}.`,
            }
          } catch (e) {
            return { content: `Ошибка: ${errorText(e)}` }
          }
        },
      })

      editor.add({
        ...toolBase,
        name: "reset",
        description: "Сбросить все переключатели плагина: провайдеры и модели возвращаются к состоянию из конфигурации.",
        input: { type: "object", properties: {}, additionalProperties: false },
        execute: async () => {
          const snap = await enqueue(() => reset())
          return {
            content: `Все переключатели сброшены. Провайдеров: ${snap.providers.length}, выключенных плагином: 0.`,
          }
        },
      })
    })

    return async () => {
      events.abort()
      await Promise.allSettled([
        rpcRegistration?.dispose(),
        providerRegistration?.dispose(),
        modelRegistration?.dispose(),
      ])
    }
  },
})
