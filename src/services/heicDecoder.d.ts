/** The package has types, but none for this way to load it. */
declare module 'libheif-js/libheif-wasm/libheif-bundle.mjs' {
    interface HeifImage {
        get_width(): number;
        get_height(): number;
        is_primary(): boolean;
        /** Calls back with null if the image can't be decoded. */
        display(target: ImageData, callback: (result: ImageData | null) => void): void;
    }
    interface LibHeif {
        HeifDecoder: new () => { decode(file: Uint8Array): HeifImage[] };
    }
    export default function load(): LibHeif;
}
