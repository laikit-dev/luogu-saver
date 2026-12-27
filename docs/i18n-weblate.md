# Internationalization (i18n) & Weblate Workflow

This repository uses a **zero-runtime-i18n backend** paired with a **vue-i18n frontend** and **Nested JSON** translation files managed through [Weblate](https://weblate.org/).

## Architecture Overview

1. **Backend (`packages/backend`)**
    - Keeps zero i18n runtime dependencies and never reads `Accept-Language` or emits `Vary: Accept-Language`, preserving shared Vercel Edge Cache hit rates.
    - Emits optional `messageKey` (and optional `messageParams`) on `ctx.fail(...)` JSON error envelopes, and optional `infoKey` (and optional `infoParams`) on workflow task nodes returned by `GET /workflow/query/:id`.
    - Canonical keys and English fallback strings live in `packages/backend/src/shared/message-keys.ts` (`BACKEND_MESSAGES`).
    - API contract is specified in `spec/api-middleware.spec.md` (§5 Response Helper).

2. **Frontend (`packages/frontend`)**
    - Uses `vue-i18n` (`legacy: false`) configured in `packages/frontend/src/i18n/index.ts`.
    - Source locale (`zh-CN`) is bundled eagerly; additional locales (`en-US`) are lazy-loaded via dynamic `import()`.
    - Naive UI `locale` and `dateLocale` stay synchronized in `packages/frontend/src/composables/useLocale.ts`.
    - User preference (`'auto' | 'zh-CN' | 'en-US'`) is persisted in `localStorage` under key `ui_locale` and selectable in **Settings → Appearance → Language**.
    - Auto-typography (`pangu.js`) in `MarkdownViewer.vue` runs only when the effective locale starts with `zh`.
    - Backend responses and workflow task messages resolve through `resolveBackendMessage()` in `packages/frontend/src/utils/request.ts`, preferring `messageKey` / `infoKey` translations and falling back to raw `message` / `info`.

## Weblate Project Setup

Create one Weblate project connected to the GitHub repository:

| Setting                       | Value                                                                                                  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------ |
| Source code repository        | `https://github.com/laikit-dev/luogu-saver.git`                                                        |
| Repository branch             | `master`                                                                                               |
| File format                   | `Nested JSON` (`json-nested`)                                                                          |
| File mask                     | `packages/frontend/src/locales/%LANG%/*.json`                                                          |
| Base file pattern             | `packages/frontend/src/locales/zh-CN/*.json`                                                           |
| Monolingual base language     | `zh-CN` (`zh_Hans` mapped to `zh-CN` if needed)                                                        |
| Target languages              | `en-US` (add more locales as needed)                                                                   |
| Repository push / PR workflow | GitHub Pull Request integration (avoid direct commits to `master` so CI parity tests run before merge) |

> **Tip:** Each JSON module (`common.json`, `nav.json`, `home.json`, `article.json`, `paste.json`, `plaza.json`, `search.json`, `user.json`, `judgement.json`, `settings.json`, `backend.json`) can be configured as a separate Weblate component sharing the same VCS repository URL and branch via `weblate://project/primary-component`.

### Language Code Mapping

If Weblate normalizes locale codes (for example `zh_Hans` or `en`), configure the **Language Code Style** or per-component alias so output paths match:

- `packages/frontend/src/locales/zh-CN/*.json`
- `packages/frontend/src/locales/en-US/*.json`

## Recommended Glossary Terms

Add these entries to the Weblate project glossary to keep terminology consistent across components:

| Source (`zh-CN`) | Target (`en-US`) | Notes                        |
| ---------------- | ---------------- | ---------------------------- |
| 洛谷保存站       | Luogu Saver      | Official site name           |
| 陶片放逐         | Judgement Log    | Luogu moderation log archive |
| 剪贴板           | Paste            | Luogu paste archive          |
| 题解             | Solution         | Problem solution article     |
| 专栏             | Article          | Luogu column article         |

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

Two automated Vitest suites enforce exact key and `{placeholder}` parity across backend and frontend locales:

- `packages/backend/test/message-keys-i18n.test.ts` — verifies `BACKEND_MESSAGES` ↔ `zh-CN/backend.json` ↔ `en-US/backend.json`.
- `packages/frontend/src/i18n/locales.test.ts` — verifies all 11 locale modules (`zh-CN` ↔ `en-US`) and unit-tests `resolveBackendMessage()`.

Run both with:

```bash
npm test -w @luogu-saver-next/backend
npm test -w @luogu-saver-next/frontend
```
