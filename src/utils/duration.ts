/** Reads a duration as Google writes it, such as "3.5s". Null if it is missing or something else. */
export function parseDurationMs(value: string | undefined): number | null {
    const match = value?.match(/^(\d+(?:\.\d+)?)s$/);
    return match ? Math.round(Number(match[1]) * 1000) : null;
}
