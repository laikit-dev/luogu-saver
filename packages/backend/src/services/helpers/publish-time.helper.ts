const PUBLISH_TIME_MAX = 4_294_967_295;

/**
 * Narrows a Luogu `time` field to a value that may be stored in a `publish_time` column.
 *
 * @param value The `time` field of a Luogu article or paste payload.
 * @return `value` when it is an integer in `[1, 4294967295]`, the range of the `INT UNSIGNED`
 *     column; `null` for every other input, including `0`, which Luogu uses for no value.
 */
export function normalizePublishTime(value: unknown): number | null {
    return typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 1 &&
        value <= PUBLISH_TIME_MAX
        ? value
        : null;
}
