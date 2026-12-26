# opencode-model-toggles

> [!WARNING]
> **Deprecated:** this repository is superseded by [opencode-model-hub](https://github.com/bddah/opencode-model-hub), which combines provider and model toggles with TeamoRouter monitoring, the Pareto frontier panel and model analysis in one plugin. This repository is kept for history and is no longer maintained.

**English** | [Русский](README.ru.md)

OpenCode V2 plugin for editing the list of available models: turn whole providers or individual models on and off, from a GUI panel, agent tools or RPC.

## Features

- **Provider toggles**: switch a provider off and it disappears from `/api/provider` together with all its models in `/api/model`. Switch it back on to restore it.
- **Model toggles**: hide or restore individual models. Model IDs with `/` (for example `GigaChat/GigaChat-4-708B-A41` or `qwen/qwen3-coder-30b`) are supported: the key is `${providerID}/${modelID}` and only the first slash separates the provider.
- **Bulk model toggles**: "Enable all" / "Disable all" buttons per provider (`setProviderModels`).
- **Non-destructive**: toggles are stored in the plugin's own server storage (`ctx.storage`, key `state`) and applied through `ctx.provider.transform` / `ctx.model.transform` + `reload()`. `opencode.jsonc` is never modified, and "Reset all" returns providers and models to their configured state.
- **Config-aware**: providers disabled in the config (`activation: "disabled"`) and models disabled in the config are shown as locked (🔒) and cannot be turned on by the plugin. Models explicitly configured in `opencode.jsonc` can still be turned off by the plugin.
- **GUI panel "Providers & models"** in Desktop (Psychoscript, contract 1.22): provider list with switches, collapsible model list with a switch per model, per-provider "Enable all / Disable all", search across providers and models, summary counters, "Reset all", EN/RU language switch stored in the plugin Store.
- **Opening the panel**: session panel menu (+ menu), command palette, slash command `/model-toggles`, shortcut `Mod+Shift+M`.
- **Agent tools** (`models` namespace): `list`, `set_provider`, `set_model`, `set_provider_models`, `reset`.
- **RPC bridge** between the server and GUI parts: `list`, `setProvider`, `setModel`, `setProviderModels`, `reset` (all return the full catalog with effective state).

## Structure

```
model-toggles/
  index.ts          – server part: transforms, storage, RPC handlers, agent tools
  rpc.ts            – RPC definition (id "model-toggles") and wire types
  state.ts          – pure toggle state and snapshot logic
  state.test.ts     – unit tests (node --test)
  gui/
    plugin.toml     – GUI manifest (id, contract 1.22, entry, capabilities, stores)
    init.ts         – window half: panel, command, menu item
  package.json      – exports ".", "./rpc", "./gui-experimental"
  tsconfig.json     – server typecheck
  tsconfig.gui.json – GUI typecheck (ambient types from @opencode/plugin/gui-experimental)
```

## Installation

1. Put the plugin folder into the global OpenCode plugins folder:

```sh
git clone <this-repo> ~/.config/opencode/plugins/opencode-model-toggles
```

2. Add the package folder to `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": [
    "./plugins/opencode-model-toggles/model-toggles"
  ]
}
```

3. Restart OpenCode Desktop and enable the plugin in Settings → Extensions → Plugins (the GUI part is a Psychoscript plugin and asks for the `server-rpc` capability on first run).

A single package provides both halves: `exports["."]` is the server part, `exports["./gui-experimental"]` points to `./gui/plugin.toml` for Desktop.

## How it works

- Toggles are stored as `{ "disabledProviders": string[], "disabledModels": string[] }` in the plugin storage.
- The provider transform forces `activation = "disabled"` for providers in `disabledProviders`; the model transform forces `enabled = false` for models in `disabledModels`. Removing an entry from the state reverts the value to the base one from the config/catalog.
- OpenCode activates external plugins before its built-in `ConfigProviderPlugin`, whose transform resets `provider.activation` for every configured provider. To win over the config, the plugin re-registers its transforms at the end of the chain once `plugin.updated` fires (and before the first RPC call). On a server restart the saved toggles are applied automatically.
- Disabling a provider is done by activation (`disabled`), which removes it from `/api/provider` and `/api/model`. Disabling a model only hides it from `/api/model`; the provider stays available.
- The snapshot returned to the GUI and RPC contains every active provider, every configured provider and anything the plugin disabled, with `enabled`, `disabled`, `baseEnabled` and `locked` flags per provider and model.

## Tools and RPC

Agent tools (`models` namespace):

| Tool | Input | Action |
|---|---|---|
| `models.list` | `providerID?`, `query?` | Print providers and models with their state |
| `models.set_provider` | `providerID`, `enabled` | Turn a whole provider on or off |
| `models.set_model` | `providerID`, `modelID`, `enabled` | Turn one model on or off |
| `models.set_provider_models` | `providerID`, `enabled` | Turn all models of a provider on or off |
| `models.reset` | – | Clear all toggles |

RPC `model-toggles` methods: `list`, `setProvider { providerID, enabled }`, `setModel { providerID, modelID, enabled }`, `setProviderModels { providerID, enabled }`, `reset`. Over HTTP the body is wrapped as `{"input": {...}}`:

```sh
opencode-cli api --server http://127.0.0.1:4096 POST /api/rpc/model-toggles/setProvider -d '{"input":{"providerID":"lmstudio","enabled":false}}'
```

## Development

Run from the `model-toggles` folder:

```sh
node node_modules/typescript/bin/tsc --noEmit
node node_modules/typescript/bin/tsc -p tsconfig.gui.json --noEmit
node --test state.test.ts
```

The GUI part (`gui/plugin.toml` + `gui/init.ts`) is loaded by Desktop directly: types are stripped, there is no build step. Edit `gui/init.ts` and reload the plugin in Settings → Extensions → Plugins (or run Desktop with `--plugin-hot`). TypeScript declarations come from the `@opencode/plugin` package.

## License

MIT
