/**
 * Keeps the open album from being replaced by another device's version while something on screen
 * depends on it that is not saved yet, such as text being typed.
 */
const holds = new Set<symbol>();
const releaseListeners = new Set<() => void>();

export const isAlbumHeld = (): boolean => holds.size > 0;

/** Returns a function that ends the hold. */
export function holdAlbum(): () => void {
    const hold = Symbol('hold');
    holds.add(hold);
    return () => {
        if (holds.delete(hold) && holds.size === 0) releaseListeners.forEach((listener) => listener());
    };
}

export function onHoldReleased(listener: () => void): () => void {
    releaseListeners.add(listener);
    return () => releaseListeners.delete(listener);
}

/** Waits until nothing on screen depends on the open album any more. */
export function waitForRelease(): Promise<void> {
    if (!isAlbumHeld()) return Promise.resolve();
    return new Promise((resolve) => {
        const stop = onHoldReleased(() => {
            stop();
            resolve();
        });
    });
}
