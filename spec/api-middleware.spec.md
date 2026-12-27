# API Middleware Specification

## 1. Overview

The API middleware subsystem applies HTTP request preprocessing and postprocessing before route handlers execute.

## 2. Access Logging

For every HTTP request, after authorization middleware has completed, the system SHALL write exactly one info-level log entry.

The client IP address SHALL be resolved by `getClientIp(ctx)`:

1. When `process.env.VERCEL_PROXY_SECRET` is configured as a non-empty trimmed string and the incoming request's trimmed `X-Vercel-Proxy-Secret` header matches it byte-for-byte under constant-time comparison (`crypto.timingSafeEqual`), `getClientIp(ctx)` SHALL extract the first comma-separated token that is a valid IPv4 or IPv6 address (`net.isIP`, normalizing an IPv4-mapped `::ffff:` prefix to its IPv4 form when valid) from `X-Vercel-Forwarded-For`, or if absent/invalid, from `X-Forwarded-For`, falling back to `ctx.ip`.
2. Otherwise (when `VERCEL_PROXY_SECRET` is unset/empty, or `X-Vercel-Proxy-Secret` is missing or mismatched), `getClientIp(ctx)` SHALL ignore `X-Vercel-Forwarded-For` and `X-Forwarded-For` and return `ctx.ip`.

The Koa application SHALL be constructed with `proxy=true` and `proxyIpHeader='CF-Connecting-IP'`. Therefore `ctx.ip` MAY be derived from request header `CF-Connecting-IP` when Koa accepts that header.

The access log entry SHALL include:

1. Client IP address as `ip`.
2. Authenticated user ID as `userId` if authentication succeeded; otherwise `null`.
3. HTTP method as `method`.
4. Request path as `path`.
5. HTTP response status as `status`.

The access log entry SHALL NOT include request body, response body, authorization header, cookie header, or query parameter values.

## 3. API Rate Limiting

If `config.apiRateLimit.enabled` is `true`, every HTTP request except an authorized peer request SHALL be checked by a Redis-backed rate limiter before router execution. An authorized peer request is defined in `peering-system.spec.md` Section 11.1: export is enabled, the path starts with `/peer/v1/`, and the bearer token equals `config.peer.exportToken` under a constant-time comparison. Authorized peer requests SHALL NOT consume rate-limit points. A `/peer/v1/` request without a valid peer token SHALL be rate limited like any other request.

The rate limit key SHALL be the client IP address resolved by the rule set in section 2.

If the request is within the configured limit, request processing SHALL continue.

If the request exceeds the configured limit, the server SHALL return HTTP 200 with response body `{ code: 429, message: 'Too Many Requests', data: null }`.

The rate limiter SHALL NOT read or store the request body.

## 4. Middleware Order

The middleware order SHALL satisfy these constraints:

1. Access log middleware SHALL wrap the HTTP middleware chain and write the log entry after downstream middleware returns or is handled by response helper middleware.
2. Response helper middleware SHALL execute before API rate limiting.
3. Authorization middleware SHALL execute before the access log entry is written.
4. API rate limiting SHALL execute before request body parsing.
5. Route handlers SHALL execute after response helper, authorization, API rate limiting, and request body parsing.

## 5. Response Helper

`ctx.fail(code, message, data?)` SHALL return HTTP 200 with body `{ code, message, data }`, plus optional localization fields `messageKey` and `messageParams` (so the backend needs zero i18n runtime while exposing 100% translatable error keys to clients):

1. `message` accepts either a plain `string` or a `BackendMessageSpec` (`{ key: BackendMessageKey; params?: Record<string, string | number>; message?: string }`) created via `backendMsg(key, params?)`.
2. The returned `message` SHALL collapse consecutive whitespace sequences to a single ASCII space, trim leading and trailing whitespace, and fall back to `Unknown error` when empty. `ctx.fail` SHALL NOT truncate API error messages to 80 characters.
3. When a `BackendMessageSpec` is supplied, OR when a plain `string` matches a canonical entry or known Luogu task message pattern via `resolveBackendMessageKey(normalized)`, the response body SHALL include `messageKey` (and `messageParams` when non-empty).
4. When no canonical key matches (for example, admin-authored custom `deleteReason` text or arbitrary validation messages), `messageKey` and `messageParams` SHALL be omitted.
5. `Workflow` query responses (`GET /workflow/query/:id`) SHALL similarly attach optional `infoKey` and `infoParams` on each task node whose `info` matches `resolveBackendMessageKey(task.info)`, preserving the stored `info` string without requiring a database schema migration.

### 5.1 Vercel Edge Cache Control Header

After downstream middleware and error/404 handling complete inside `responseHelper`, if the route handler has not already explicitly set a `Vercel-CDN-Cache-Control` response header (otherwise the existing header SHALL be preserved), the server SHALL set the `Vercel-CDN-Cache-Control` response header:

- If ANY of `ctx.method !== 'GET'`, `Boolean(ctx.get('authorization'))`, `ctx.query?._t !== undefined`, `ctx.status !== 200`, or JSON envelope `code !== 200` holds, the header SHALL be `private, no-store` (so authenticated requests and `_t` cache-busting reloads bypass edge caching without polluting the edge cache).
- Otherwise, `Vercel-CDN-Cache-Control` SHALL be selected by `ctx.path`:
    1. **Long tier (`public, s-maxage=300, stale-while-revalidate=300`)**:
        - Exact paths: `/announcement/current`, `/advertisement/current`, `/notification/current` (anonymous requests only; authenticated requests carry `Authorization` and receive `private, no-store`), `/article/count`, `/paste/count`, `/stats/overview`
        - Path prefixes: `/theme-presets`
    2. **Medium tier (`public, s-maxage=120, stale-while-revalidate=120`)**:
        - Path prefixes: `/article/query/`, `/article/relevant/`, `/article/history/`, `/paste/query/`, `/archive/user/`
        - Regex pattern: `/^\/user\/history\/\d+(?:\/\d+)?$/` (public profile history reads, explicitly excluding `/user/history/:id/settings`)
    3. **Short tier (`public, s-maxage=60, stale-while-revalidate=60`)**:
        - Exact paths: `/article/recent`, `/search/articles`, `/judgement`, `/judgement/stats`, `/judgement/logs`, `/stats/queues`
        - Path prefixes: `/article/comments/`
    4. **Non-allowlisted paths**: `private, no-store` (explicitly including `/user/query/:id`, because stale profile queries dispatch refresh tasks and return transient `profileRefreshTaskId` state).

## 6. Tracking Middleware

The tracking middleware SHALL execute after request body parsing and before router execution.

For each request:

1. The middleware SHALL compute `subject = resolveRecommendationSubject(ctx)` as defined in `recommendation-system.spec.md` section 3.1 (which requires `X-Consent-Tracking: true` and validates `X-Device-Id` against `/^[A-Za-z0-9._-]{1,64}$/`). Authorization middleware has already set `ctx.user` for a valid bearer token.
2. If `subject` is `null`, the middleware SHALL NOT attach `ctx.track`.
3. If `subject` is non-null, the middleware SHALL attach `ctx.track(event, data)`.
4. `ctx.track(TrackingEvent.VIEW_ARTICLE, articleId)` with a non-empty `articleId` SHALL call `RecommendationService.recordBehavior(subject, articleId)`.
5. `ctx.track` SHALL ignore every other event and an empty `articleId`.

Therefore an authenticated request with `X-Consent-Tracking: true` records behavior for the user subject and never writes the `X-Device-Id` device key.

## 7. File Locations

- Entry point: `packages/backend/src/index.ts`
- Client IP helper: `packages/backend/src/middlewares/client-ip.ts`
- Access log middleware: `packages/backend/src/middlewares/access-log.ts`
- API rate limit middleware: `packages/backend/src/middlewares/api-rate-limit.ts`
- Response helper middleware (including `Vercel-CDN-Cache-Control` header assignment): `packages/backend/src/middlewares/response.ts`
- Authorization middleware: `packages/backend/src/middlewares/authorization.ts`
- Tracking middleware: `packages/backend/src/middlewares/tracking.ts`
