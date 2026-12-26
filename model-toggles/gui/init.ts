import plugin from "@opencode/plugin"
import ui from "@opencode/ui"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface ModelWire {
  id: string
  name: string
  type: string
  enabled: boolean
  baseEnabled: boolean
  disabled: boolean
  locked: boolean
}

interface ProviderWire {
  id: string
  name: string
  activation: string
  available: boolean
  enabled: boolean
  disabled: boolean
  locked: boolean
  models: ModelWire[]
}

interface ListOutput {
  providers: ProviderWire[]
  disabledProviders: string[]
  disabledModels: string[]
}

type Lang = "en" | "ru"

// ---------------------------------------------------------------------------
// i18n (EN / RU), the choice is kept in the Store
// ---------------------------------------------------------------------------

const STRINGS = {
  ru: {
    title: "Провайдеры и модели",
    language: "Язык интерфейса",
    summary: (providers: number, enabledModels: number, totalModels: number, offProviders: number) =>
      `Провайдеров: ${providers} (выключено: ${offProviders}) · моделей включено: ${enabledModels} из ${totalModels}`,
    refresh: "Обновить",
    reset: "Сбросить всё",
    resetTitle: "Вернуть провайдеров и модели к состоянию из конфигурации",
    searchPlaceholder: "Поиск провайдера или модели…",
    error: "Ошибка: ",
    loading: "Загрузка…",
    noProviders: "Ничего не найдено",
    providerOff: "выключен",
    disabledInConfig: "выключено в конфигурации",
    modelsCount: (on: number, total: number) => `моделей: ${on}/${total}`,
    showModels: (on: number, total: number) => `Модели (${on}/${total})`,
    enableAll: "Включить все",
    disableAll: "Выключить все",
  },
  en: {
    title: "Providers & models",
    language: "Interface language",
    summary: (providers: number, enabledModels: number, totalModels: number, offProviders: number) =>
      `Providers: ${providers} (off: ${offProviders}) · models enabled: ${enabledModels} of ${totalModels}`,
    refresh: "Refresh",
    reset: "Reset all",
    resetTitle: "Restore providers and models to the configured state",
    searchPlaceholder: "Search provider or model…",
    error: "Error: ",
    loading: "Loading…",
    noProviders: "Nothing found",
    providerOff: "off",
    disabledInConfig: "disabled in config",
    modelsCount: (on: number, total: number) => `models: ${on}/${total}`,
    showModels: (on: number, total: number) => `Models (${on}/${total})`,
    enableAll: "Enable all",
    disableAll: "Disable all",
  },
} as const

type Strings = (typeof STRINGS)[Lang]

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Store = ctx.GetService("Store")
  const Layout = ctx.GetService("Layout")

  const changed = ctx.CreateSignal()
  const langStore = Store.Value<Lang>("lang", "ru")
  const searchEditor = ctx.CreateEditor("")

  const ACCENT = ui.hex("#22d3ee")
  const DANGER = ui.hex("#f87171")

  // --- state -----------------------------------------------------------------

  let lang: Lang = langStore.Get() === "en" ? "en" : "ru"
  let providers: ProviderWire[] = []
  let loading = true
  let busy = false
  let error: string | null = null
  let query = searchEditor.Text()
  let lastLoadedAt = 0
  let openProviders: Record<string, boolean> = {}

  const L = () => STRINGS[lang]

  searchEditor.Changed.Connect((text) => {
    query = text
    changed.Fire()
  })
  langStore.Changed.Connect((v) => {
    lang = v === "en" ? "en" : "ru"
    changed.Fire()
  })

  function setLang(v: Lang) {
    lang = v
    langStore.Set(v)
    changed.Fire()
  }

  function errorText(e: unknown): string {
    if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message)
    return String(e)
  }

  // --- RPC -------------------------------------------------------------------

  async function callRpc<T = any>(method: string, input: Record<string, unknown>): Promise<T> {
    const res = await Server.RpcAsync("model-toggles", method, input)
    if (!res.ok) {
      const detail = res.error || (res.text ? res.text.slice(0, 300) : `HTTP ${res.status}`)
      throw new Error(detail)
    }
    const body = res.json as any
    return (body && typeof body === "object" && "output" in body ? body.output : body) as T
  }

  function applySnapshot(data: ListOutput | undefined | null) {
    if (!data || !Array.isArray(data.providers)) return
    providers = data.providers
    lastLoadedAt = Date.now()
  }

  async function load() {
    loading = true
    error = null
    changed.Fire()
    try {
      applySnapshot(await callRpc<ListOutput>("list", {}))
    } catch (e) {
      error = errorText(e)
    } finally {
      loading = false
      changed.Fire()
    }
  }

  async function mutate(method: string, input: Record<string, unknown>) {
    if (busy) return
    busy = true
    error = null
    changed.Fire()
    try {
      applySnapshot(await callRpc<ListOutput>(method, input))
    } catch (e) {
      error = errorText(e)
    } finally {
      busy = false
      changed.Fire()
    }
  }

  function toggleProvider(id: string, enabled: boolean) {
    void mutate("setProvider", { providerID: id, enabled })
  }

  function toggleModel(providerID: string, modelID: string, enabled: boolean) {
    void mutate("setModel", { providerID, modelID, enabled })
  }

  function toggleAllModels(providerID: string, enabled: boolean) {
    void mutate("setProviderModels", { providerID, enabled })
  }

  function resetAll() {
    void mutate("reset", {})
  }

  // --- panel UI --------------------------------------------------------------

  function modelRow(p: ProviderWire, m: ModelWire, l: Strings): UiNode {
    return ui.row(
      {
        key: `m:${p.id}/${m.id}`,
        w: "full",
        gap: 8,
        align: "center",
        px: 4,
        py: 3,
        radius: 4,
        hover: "surface-hover",
      },
      [
        ui.switch({
          checked: m.enabled,
          disabled: m.locked || busy || loading,
          label: m.name,
          onChange: (e) => toggleModel(p.id, m.id, !!e.checked),
        }),
        ui.col({ gap: 0, grow: 1, minW: 0 }, [
          ui.text(m.name, {
            size: 12,
            weight: "medium",
            color: m.enabled ? "text-base" : "text-weak",
            wrap: true,
          }),
          ui.text(`${m.id}${m.type ? " · " + m.type : ""}${m.locked ? " · " + l.disabledInConfig : ""}`, {
            size: 10,
            color: "text-weaker",
            tabular: true,
            wrap: true,
          }),
        ]),
      ],
    )
  }

  function buildPanel(view: View, props: PanelProps): UiNode {
    const l = L()
    const children: UiNode[] = []

    children.push(
      ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
        ui.text(l.title, { size: 14, weight: "semibold", grow: 1 }),
        ui.segmented({
          items: [
            { id: "en", label: "EN" },
            { id: "ru", label: "RU" },
          ],
          value: lang,
          showLabels: true,
          label: l.language,
          onChange: (e) => setLang(e.value === "en" ? "en" : "ru"),
        }),
      ]),
    )

    const totalModels = providers.reduce((n, p) => n + p.models.length, 0)
    const enabledModels = providers.reduce((n, p) => n + p.models.filter((m) => m.enabled).length, 0)
    const offProviders = providers.filter((p) => p.disabled).length
    const hasToggles = providers.some((p) => p.disabled || p.models.some((m) => m.disabled))

    children.push(
      ui.col({ w: "full", gap: 6 }, [
        ui.text(l.summary(providers.length, enabledModels, totalModels, offProviders), {
          size: 12,
          color: "text-weak",
          tabular: true,
          wrap: true,
        }),
        ui.row({ w: "full", gap: 6, align: "center", wrap: true }, [
          ui.button({
            text: l.refresh,
            size: "small",
            disabled: loading || busy,
            loading: loading,
            onPress: () => {
              void load()
            },
          }),
          ui.button({
            text: l.reset,
            size: "small",
            variant: "ghost",
            disabled: loading || busy || !hasToggles,
            help: l.resetTitle,
            onPress: () => resetAll(),
          }),
        ]),
      ]),
    )

    if (error) {
      children.push(
        ui.box({ w: "full", pad: 6, radius: 8, fill: "status-danger-bg" }, [
          ui.text(l.error + error, { size: 12, color: "status-danger", wrap: true }),
        ]),
      )
    }

    children.push(
      ui.field({
        editor: searchEditor,
        placeholder: l.searchPlaceholder,
        size: "small",
        clearable: searchEditor.Text().length > 0,
      }),
    )

    const q = query.trim().toLowerCase()
    const visible = providers.filter((p) => {
      if (!q) return true
      if (p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)) return true
      return p.models.some((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
    })

    if (loading && providers.length === 0) {
      children.push(
        ui.box({ w: "full", pad: 10, radius: 8, fill: "bg-weak", center: true }, [
          ui.text(l.loading, { size: 12, color: "text-weak" }),
        ]),
      )
    } else if (!loading && visible.length === 0) {
      children.push(
        ui.box({ w: "full", pad: 10, radius: 8, fill: "bg-weak", center: true }, [
          ui.text(l.noProviders, { size: 12, color: "text-weak" }),
        ]),
      )
    }

    for (const p of visible) {
      const providerMatches = !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)
      const models = providerMatches
        ? p.models
        : p.models.filter((m) => m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q))
      const on = p.models.filter((m) => m.enabled).length
      const open = openProviders[p.id] ?? (q.length > 0 || p.models.length <= 20)
      const toggleable = models.filter((m) => !m.locked)
      const allEnabled = toggleable.length > 0 && toggleable.every((m) => m.enabled)

      children.push(
        ui.col(
          {
            key: `p:${p.id}`,
            w: "full",
            gap: 4,
            pad: 8,
            radius: 10,
            fill: "surface-1",
            border: p.disabled ? DANGER : ACCENT,
            borderWidth: 1,
          },
          [
            ui.row({ w: "full", gap: 8, align: "center" }, [
              ui.switch({
                checked: p.enabled,
                disabled: p.locked || busy || loading,
                label: p.name,
                onChange: (e) => toggleProvider(p.id, !!e.checked),
              }),
              ui.col({ gap: 0, grow: 1, minW: 0 }, [
                ui.text(p.name, { size: 13, weight: "semibold", wrap: true }),
                ui.text(
                  `${p.id} · ${l.modelsCount(on, p.models.length)}${p.disabled ? " · " + l.providerOff : ""}${
                    p.locked ? " · " + l.disabledInConfig : ""
                  }`,
                  { size: 11, color: "text-weak", tabular: true, wrap: true },
                ),
              ]),
              ui.button({
                text: allEnabled ? l.disableAll : l.enableAll,
                size: "small",
                variant: "ghost",
                disabled: busy || loading || p.locked || toggleable.length === 0,
                onPress: () => toggleAllModels(p.id, !allEnabled),
              }),
            ]),
            ui.collapsible(
              {
                title: l.showModels(on, p.models.length),
                open,
                size: "small",
                onToggle: (e) => {
                  openProviders[p.id] = !!e.open
                  changed.Fire()
                },
              },
              [ui.col({ w: "full", gap: 2, pt: 4 }, models.map((m) => modelRow(p, m, l)))],
            ),
          ],
        ),
      )
    }

    return ui.col({ w: "full", h: "full", pad: 12, gap: 10, scrollY: true }, children)
  }

  function renderPanel(view: View, props: PanelProps): UiNode | null {
    const version = `${changed.Version()}:${langStore.Version()}:${searchEditor.Version()}:${Math.round(
      props.width,
    )}:${view.dark ? 1 : 0}`
    return view.Memo("model-toggles-panel", version, () => buildPanel(view, props))
  }

  // --- contributions ---------------------------------------------------------

  ctx.AddPanel({
    id: "toggles",
    title: "Providers & models",
    description: "Enable or disable providers and models",
    icon: "server",
    order: 45,
    width: 440,
    first: false,
    fallback: false,
    mobile: { title: "Providers & models", order: 45, kind: "menu", icon: "server" },
    render: renderPanel,
    onFocus: () => {
      if (!lastLoadedAt || Date.now() - lastLoadedAt > 15_000) void load()
    },
  })

  ctx.AddMenuItem({
    menu: "session.panel",
    id: "open",
    title: "Providers & models",
    icon: "server",
    order: 45,
    description: "Enable or disable providers and models",
    keybind: `${ctx.id}.open-toggles`,
    opened: (sessionId) => Layout.PanelState("toggles", sessionId) !== "closed",
    run: (target) => {
      Layout.OpenPanel("toggles", target ? { sessionId: target } : undefined)
    },
  })

  ctx.AddCommand({
    id: "open-toggles",
    title: "Providers & models – enable/disable",
    description: "Open the panel that toggles OpenCode providers and models",
    keywords: "models providers toggle disable enable hide",
    section: "model",
    slash: { name: "model-toggles" },
    bind: "mod+shift+m",
    run: () => {
      Layout.OpenPanel("toggles")
    },
  })

  // --- initial load ----------------------------------------------------------

  void load()
  Server.Connected.Connect((connected) => {
    if (connected) void load()
  })
})
