# Internationalization (i18n) & Weblate Workflow

This repository uses a **zero-runtime-i18n backend** paired with a **vue-i18n frontend** and **Nested JSON** translation files managed through the self-hosted [Weblate](https://weblate.org/) instance at [https://i18n.luogu.me](https://i18n.luogu.me).

## Architecture Overview

1. **Backend (`packages/backend`)**
    - Keeps zero i18n runtime dependencies and never reads `Accept-Language` or emits `Vary: Accept-Language`, preserving shared Vercel Edge Cache hit rates.
    - Emits optional `messageKey` (and optional `messageParams`) on `ctx.fail(...)` JSON error envelopes, and optional `infoKey` (and optional `infoParams`) on workflow task nodes returned by `GET /workflow/query/:id`.
    - Canonical keys and English fallback strings live in `packages/backend/src/shared/message-keys.ts` (`BACKEND_MESSAGES`).
    - API contract is specified in `spec/api-middleware.spec.md` (§5 Response Helper).

2. **Frontend (`packages/frontend`)**
    - Uses `vue-i18n` (`legacy: false`) configured in `packages/frontend/src/i18n/index.ts`.
    - Source locale (`zh-CN`) is bundled eagerly; additional locales (`en-US`, `zh-meme`, `zh-dragon`) are lazy-loaded via dynamic `import()`.
    - Untranslated keys in a target locale fall back to `zh-CN`. Joke locales (`zh-meme`, `zh-dragon`) may be partial; empty Weblate strings are treated as untranslated.
    - Naive UI `locale` and `dateLocale` stay synchronized in `packages/frontend/src/composables/useLocale.ts`. English uses the Naive UI English pack; `zh-CN`, `zh-meme`, and `zh-dragon` use the Chinese pack.
    - User preference (`'auto' | 'zh-CN' | 'en-US' | 'zh-meme' | 'zh-dragon'`) is persisted in `localStorage` under key `ui_locale` and selectable in **Settings → Appearance → Language**.
    - Browser auto-detection (`preference = auto`) only resolves to `zh-CN` or `en-US`. `zh-meme` (梗体中文) and `zh-dragon` (龙体中文) are manual-only.
    - Auto-typography (`pangu.js`) in `MarkdownViewer.vue` runs only when the effective locale starts with `zh`.
    - Backend responses and workflow task messages resolve through `resolveBackendMessage()` in `packages/frontend/src/utils/request.ts`, preferring `messageKey` / `infoKey` translations and falling back to raw `message` / `info`.

## Weblate Project Setup

The live project is hosted at [https://i18n.luogu.me](https://i18n.luogu.me). Create or keep one Weblate project connected to the GitHub repository:

| Setting                       | Value                                                                                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Source code repository        | `https://github.com/laikit-dev/luogu-saver.git`                                                                                                         |
| Repository branch             | `master`                                                                                                                                                |
| File format                   | `Nested JSON` (`json-nested`)                                                                                                                           |
| File mask                     | `packages/frontend/src/locales/*/<component>.json`                                                                                                      |
| Base file pattern             | `packages/frontend/src/locales/zh-CN/<component>.json`                                                                                                  |
| Monolingual base language     | `zh-CN` (`zh_Hans` mapped to `zh-CN` if needed)                                                                                                         |
| Template for new translations | Empty (Weblate then creates `{}` files; json-nested can start from an empty file)                                                                       |
| Target languages              | `en-US`, `zh-meme` (梗体中文), `zh-dragon` (龙体中文)                                                                                                   |
| Component discovery           | One component per JSON file (11 components: `article`, `backend`, `common`, `home`, `judgement`, `nav`, `paste`, `plaza`, `search`, `settings`, `user`) |
| Repository push / PR workflow | GitHub Pull Request integration (avoid direct commits to `master` so CI parity tests run before merge)                                                  |

Each component uses the same file mask with `<component>` replaced by that module name, for example `packages/frontend/src/locales/*/common.json`. Discovery can register all 11 components from the mask `packages/frontend/src/locales/*/<component>.json`.

### Language Code Mapping

If Weblate normalizes locale codes (for example `zh_Hans` or `en`), configure the **Language Code Style** or per-component alias so output paths match:

- `packages/frontend/src/locales/zh-CN/<component>.json`
- `packages/frontend/src/locales/en-US/<component>.json`
- `packages/frontend/src/locales/zh-meme/<component>.json`
- `packages/frontend/src/locales/zh-dragon/<component>.json`

## Recommended Glossary Terms

Add these entries to the Weblate project glossary to keep terminology consistent across components:

| Source (`zh-CN`) | Target (`en-US`) | Notes                        |
| ---------------- | ---------------- | ---------------------------- |
| 洛谷保存站       | Luogu Saver      | Official site name           |
| 陶片放逐         | Judgement Log    | Luogu moderation log archive |
| 剪贴板           | Paste            | Luogu paste archive          |
| 题解             | Solution         | Problem solution article     |
| 专栏             | Article          | Luogu column article         |

## Maintainer Workflow

1. **New source strings land in Git.** Add the key to `packages/frontend/src/locales/zh-CN/<component>.json` and the matching English string (same `{placeholder}` tokens) to `packages/frontend/src/locales/en-US/<component>.json`. Joke locales may stay partial.
2. **Weblate pulls `master`.** Translators update `en-US`, `zh-meme`, and `zh-dragon` on [https://i18n.luogu.me](https://i18n.luogu.me).
3. **Translations arrive as Weblate PRs.** Review and merge those PRs; do not expect Weblate to commit straight to `master`.
4. **CI checks locale files.** `en-US` must keep exact key and placeholder parity with `zh-CN`. `zh-meme` and `zh-dragon` may omit keys, but must not introduce unknown keys; any translated string must keep the source `{placeholder}` tokens.

## Adding or Updating Strings

### Frontend UI Strings

1. Add the key to the appropriate module under `packages/frontend/src/locales/zh-CN/<module>.json`.
2. Add the matching key (and exact `{placeholder}` tokens) to `packages/frontend/src/locales/en-US/<module>.json` (or let Weblate create the translation PR after merging the source string).
3. Reference the key in components via `const { t } = useI18n()` and `t('<module>.<key>')`.

### Backend Error / Task Messages

1. Add the canonical key and fallback string to `BACKEND_MESSAGES` in `packages/backend/src/shared/message-keys.ts`.
2. Update `packages/frontend/src/locales/zh-CN/backend.json` and `packages/frontend/src/locales/en-US/backend.json` with the matching nested object path and identical `{placeholder}` tokens.
3. Pass `backendMsg('<key>', params)` to `ctx.fail(...)` (or use `resolveBackendMessageKey` reverse lookup where an existing `Error` message matches).

## Excluded Dynamic Content

The following content is intentionally **not** translated:

- User-authored or admin-authored dynamic text (`deleteReason`, announcements, advertisements, notifications).
- Archived Luogu content (article bodies, titles, comments, pastes, judgement records).
- Server-rendered SEO pages (`/seo/render/*`) and generated Open Graph images (`og.luogu.me`).

## CI Parity Tests

Two automated Vitest suites enforce locale key and `{placeholder}` rules across backend and frontend locales:

- `packages/backend/test/message-keys-i18n.test.ts` — verifies `BACKEND_MESSAGES` ↔ `zh-CN/backend.json` ↔ `en-US/backend.json`.
- `packages/frontend/src/i18n/locales.test.ts` — verifies all 11 locale modules (`zh-CN` ↔ `en-US` full parity; `zh-meme` / `zh-dragon` partial subsets) and unit-tests `resolveBackendMessage()`.

Run both with:

```bash
npm test -w @luogu-saver-next/backend
npm test -w @luogu-saver-next/frontend
```
