const UNITS = ['KB', 'MB', 'GB'];

/** Size for people, such as "1.2 GB". */
export function formatBytes(bytes: number): string {
    let value = bytes / 1000;
    let unit = 0;
    while (value >= 999.5 && unit < UNITS.length - 1) {
        value /= 1000;
        unit += 1;
    }
    return `${value < 9.95 && unit > 0 ? value.toFixed(1) : Math.ceil(value)} ${UNITS[unit]}`;
}
