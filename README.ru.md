# opencode-model-toggles

> [!WARNING]
> **Репозиторий устарел:** его заменил [opencode-model-hub](https://github.com/bddah/opencode-model-hub) – единый плагин, объединивший переключатели провайдеров и моделей, мониторинг TeamoRouter, панель Pareto frontier и анализ моделей. Этот репозиторий оставлен для истории и больше не поддерживается.

[English](README.md) | **Русский**

Плагин OpenCode V2 для редактирования списка доступных моделей: включение и выключение целых провайдеров или отдельных моделей через GUI-панель, инструменты агента и RPC.

## Возможности

- **Переключатели провайдеров**: выключенный провайдер исчезает из `/api/provider` вместе со всеми своими моделями в `/api/model`. Включение возвращает его обратно.
- **Переключатели моделей**: скрытие и возврат отдельных моделей. Поддерживаются ID с `/` (например `GigaChat/GigaChat-4-708B-A41` или `qwen/qwen3-coder-30b`): ключ – `${providerID}/${modelID}`, провайдер отделяется только по первому слэшу.
- **Массовые переключатели моделей**: кнопки «Включить все» / «Выключить все» у каждого провайдера (`setProviderModels`).
- **Неразрушающе**: переключатели хранятся в собственном хранилище плагина на сервере (`ctx.storage`, ключ `state`) и применяются через `ctx.provider.transform` / `ctx.model.transform` + `reload()`. Файл `opencode.jsonc` не изменяется, а «Сбросить всё» возвращает провайдеров и модели к состоянию из конфигурации.
- **Учёт конфигурации**: провайдеры, выключенные в конфигурации (`activation: "disabled"`), и модели, выключенные в конфигурации, показываются заблокированными (🔒) и не могут быть включены плагином. Модели, явно заданные в `opencode.jsonc`, при этом можно выключать плагином.
- **GUI-панель «Провайдеры и модели»** в Desktop (Psychoscript, контракт 1.22): список провайдеров с переключателями, раскрываемый список моделей с переключателем у каждой, «Включить все / Выключить все» у провайдера, поиск по провайдерам и моделям, сводные счётчики, «Сбросить всё», переключатель языка EN/RU сохраняется в Store плагина.
- **Открытие панели**: меню панелей сессии (+ меню), палитра команд, слэш-команда `/model-toggles`, сочетание `Mod+Shift+M`.
- **Инструменты агента** (namespace `models`): `list`, `set_provider`, `set_model`, `set_provider_models`, `reset`.
- **RPC-мост** между server- и GUI-частью: `list`, `setProvider`, `setModel`, `setProviderModels`, `reset` (все возвращают полный каталог с эффективным состоянием).

## Структура

```
model-toggles/
  index.ts          – server-часть: transforms, хранилище, обработчики RPC, инструменты агента
  rpc.ts            – описание RPC (id "model-toggles") и типы wire-формата
  state.ts          – чистая логика состояния переключателей и снапшота
  state.test.ts     – модульные тесты (node --test)
  gui/
    plugin.toml     – GUI-манифест (id, contract 1.22, entry, capabilities, stores)
    init.ts         – window half: панель, команда, пункт меню
  package.json      – exports ".", "./rpc", "./gui-experimental"
  tsconfig.json     – проверка типов server-части
  tsconfig.gui.json – проверка типов GUI (окружение типов из @opencode/plugin/gui-experimental)
```

## Установка

1. Положить папку плагина в глобальную папку плагинов OpenCode:

```sh
git clone <this-repo> ~/.config/opencode/plugins/opencode-model-toggles
```

2. Добавить папку пакета в `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "plugins": [
    "./plugins/opencode-model-toggles/model-toggles"
  ]
}
```

3. Перезапустить OpenCode Desktop и включить плагин в Settings → Extensions → Plugins (GUI-часть – Psychoscript-плагин, при первом запуске запрашивает capability `server-rpc`).

Один пакет даёт обе части: `exports["."]` – server-часть, `exports["./gui-experimental"]` указывает на `./gui/plugin.toml` для Desktop.

## Как это работает

- Переключатели хранятся как `{ "disabledProviders": string[], "disabledModels": string[] }` в хранилище плагина.
- Provider transform выставляет `activation = "disabled"` для провайдеров из `disabledProviders`; model transform выставляет `enabled = false` для моделей из `disabledModels`. Удаление записи из состояния возвращает значение к базовому из конфигурации/каталога.
- OpenCode активирует внешние плагины раньше встроенного `ConfigProviderPlugin`, чей transform сбрасывает `provider.activation` для каждого настроенного провайдера. Чтобы переключатели побеждали конфигурацию, плагин перерегистрирует свои transforms в конец цепочки после события `plugin.updated` (и перед первым RPC-вызовом). После перезапуска сервера сохранённые переключатели применяются автоматически.
- Выключение провайдера делается через активацию (`disabled`) – он пропадает из `/api/provider` и `/api/model`. Выключение модели скрывает её только из `/api/model`, провайдер остаётся доступным.
- Снапшот для GUI и RPC содержит всех активных провайдеров, всех настроенных провайдеров и всё, что выключил плагин, с флагами `enabled`, `disabled`, `baseEnabled` и `locked` у провайдеров и моделей.

## Инструменты и RPC

Инструменты агента (namespace `models`):

| Инструмент | Вход | Действие |
|---|---|---|
| `models.list` | `providerID?`, `query?` | Показать провайдеров и модели с состоянием |
| `models.set_provider` | `providerID`, `enabled` | Включить или выключить провайдера целиком |
| `models.set_model` | `providerID`, `modelID`, `enabled` | Включить или выключить одну модель |
| `models.set_provider_models` | `providerID`, `enabled` | Включить или выключить все модели провайдера |
| `models.reset` | – | Сбросить все переключатели |

Методы RPC `model-toggles`: `list`, `setProvider { providerID, enabled }`, `setModel { providerID, modelID, enabled }`, `setProviderModels { providerID, enabled }`, `reset`. По HTTP тело оборачивается как `{"input": {...}}`:

```sh
opencode-cli api --server http://127.0.0.1:4096 POST /api/rpc/model-toggles/setProvider -d '{"input":{"providerID":"lmstudio","enabled":false}}'
```

## Разработка

Запускать из папки `model-toggles`:

```sh
node node_modules/typescript/bin/tsc --noEmit
node node_modules/typescript/bin/tsc -p tsconfig.gui.json --noEmit
node --test state.test.ts
```

GUI-часть (`gui/plugin.toml` + `gui/init.ts`) загружается Desktop напрямую: типы снимаются, шага сборки нет. Правьте `gui/init.ts` и перезагрузите плагин в Settings → Extensions → Plugins (или запустите Desktop с `--plugin-hot`). Декларации типов лежат в пакете `@opencode/plugin`.

## Лицензия

MIT
