/** Sizes of the smaller versions of a photo. Shared with the server, so it may not import anything. */

/** Longest edge of a preview. */
export const PREVIEW_MAX_DIMENSION = 1024;

/** Longest edge of a thumbnail made without an album at hand, whose page size decides otherwise. */
export const THUMBNAIL_MAX_DIMENSION = 512;

export const PREVIEW_QUALITY = 0.85;
export const THUMBNAIL_QUALITY = 0.8;

/**
 * Calculate optimal thumbnail dimensions that fit within canvas max bounds
 * while respecting original image dimensions.
 *
 * @param originalWidth - Full resolution width in pixels
 * @param originalHeight - Full resolution height in pixels
 * @param maxWidth - Maximum allowed width (canvas width in screen pixels)
 * @param maxHeight - Maximum allowed height (canvas height in screen pixels)
 * @returns Optimal thumbnail dimensions
 */
export function calculateThumbnailSize(
    originalWidth: number | undefined,
    originalHeight: number | undefined,
    maxWidth: number,
    maxHeight: number
): { width: number; height: number } {
    // If original dimensions unknown, use max dimensions
    if (!originalWidth || !originalHeight) {
        return { width: maxWidth, height: maxHeight };
    }

    // If original fits within max bounds, use original
    if (originalWidth <= maxWidth && originalHeight <= maxHeight) {
        return { width: originalWidth, height: originalHeight };
    }

    // Scale down to fit within max bounds while preserving aspect ratio
    const aspectRatio = originalWidth / originalHeight;
    const maxAspectRatio = maxWidth / maxHeight;

    let width: number;
    let height: number;

    if (aspectRatio > maxAspectRatio) {
        // Image is wider than max bounds - constrain by width
        width = maxWidth;
        height = Math.round(maxWidth / aspectRatio);
    } else {
        // Image is taller than max bounds - constrain by height
        height = maxHeight;
        width = Math.round(maxHeight * aspectRatio);
    }

    return { width, height };
}
