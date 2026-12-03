# Utility System Specification

## 1. Scope

This specification defines small shared backend utility functions and shared enums that do not own a larger subsystem.

## 2. Numeric Clamp Helper

`clampInt(value, fallback, min, max)` SHALL:

1. Convert `value` with `Number(value)`.
2. Use the converted value when it is finite; otherwise use `fallback`.
3. Apply `Math.floor` to the finite value.
4. Clamp the floored value to the inclusive range `[min, max]`.
5. Return the clamped integer.

The helper does not reorder `min` and `max` when `min > max`.

## 3. UTF-8 Truncation Helper

`truncateUtf8(str, maxLength)` SHALL:

1. Iterate JavaScript UTF-16 code units from left to right.
2. Add byte length according to the code unit value: 1 byte for `<= 0x7f`, 2 bytes for `<= 0x7ff`, 3 bytes for `<= 0xffff`, and 4 bytes otherwise.
3. Stop before including the first code unit that would make the accumulated byte length greater than `maxLength`.
4. Return `str.slice(0, endIndex)`.

The helper approximates UTF-8 byte length by code unit and does not combine surrogate pairs before calculating length.

## 4. Code-Point Slice & Random String Helpers

`sliceCodePoints(text, maxCodePoints, ellipsis = '')` SHALL:

1. Return `''` when `text` is empty or `maxCodePoints <= 0`.
2. Walk Unicode code points via `codePointAt` without allocating intermediate character arrays.
3. Return `${text.slice(0, index)}${ellipsis}` as soon as `count >= maxCodePoints` while unread code units remain.
4. Return `text` unchanged when total code points are at most `maxCodePoints`.

`getRandomString(length)` SHALL:

1. Use the alphabet `ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789`.
2. Generate exactly `length` characters.
3. Use `Math.random()` for each character selection.

The helper is not cryptographically secure.

## 5. HTTP Error Helper

`httpError(status, message)` SHALL construct an `Error` instance with `message` and numeric `status`.

## 6. Redis Distributed Lock Helper

`acquireRedisLock(key, ttlMs, token?)` SHALL execute `SET key token PX ttlMs NX` via `redisClient` and return the non-empty lock token on `'OK'` or `null` when the key is already held.

`extendRedisLock(key, token, ttlMs)` SHALL atomically execute a Lua `EVAL` script that calls `PEXPIRE key ttlMs` if and only if `GET key == token`, returning `true` when refreshed and `false` otherwise.

`releaseRedisLock(key, token)` SHALL atomically execute a Lua `EVAL` script that calls `DEL key` if and only if `GET key == token`.

## 7. Timeout Helper

`withTimeout(run, timeoutMs, message)` SHALL:

1. Execute `run(controller.signal)` with a fresh `AbortController`.
2. Race `run` against a timer of `timeoutMs` milliseconds (`timer.unref?.()` so it does not block process exit).
3. Abort `controller` and reject with `new Error(message)` if the timer expires first.
4. Always clear the timer in `finally`.

## 8. Tracking Event Enum

`TrackingEvent` SHALL define:

| Name           | Value          |
| -------------- | -------------- |
| `VIEW_ARTICLE` | `article_view` |

The tracking middleware SHALL only record recommendation behavior for `TrackingEvent.VIEW_ARTICLE`.

## 9. Workflow Data Source Enum

`WorkflowDataSource` SHALL define:

| Name      | Value     |
| --------- | --------- |
| `ARTICLE` | `article` |
| `PASTE`   | `paste`   |

The enum is a shared constant and has no runtime side effect.

## 10. File Locations

- Number helper: `packages/backend/src/utils/number.ts`
- String helpers: `packages/backend/src/utils/string.ts`
- HTTP error helper: `packages/backend/src/utils/http-error.ts`
- Redis lock helper: `packages/backend/src/utils/redis-lock.ts`
- Timeout helper: `packages/backend/src/utils/timeout.ts`
- Tracking event enum: `packages/backend/src/shared/event.ts`
- Workflow data source enum: `packages/backend/src/shared/workflow.ts`
