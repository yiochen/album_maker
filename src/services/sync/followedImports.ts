/**
 * Albums into which this tab puts imported photos by itself, although the server does it as well.
 * That way the open album is not replaced, and the import can be undone.
 */
const followed = new Map<string, number>();

export const isImportFollowed = (albumId: string): boolean => followed.has(albumId);

/** Returns a function that ends it. */
export function followAlbum(albumId: string): () => void {
    followed.set(albumId, (followed.get(albumId) ?? 0) + 1);
    return () => {
        const count = followed.get(albumId)! - 1;
        if (count > 0) followed.set(albumId, count);
        else followed.delete(albumId);
    };
}
