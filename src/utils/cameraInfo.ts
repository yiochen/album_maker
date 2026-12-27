/** What cameras write into photos, as text to show. */
export interface CameraInfo {
    camera?: string;
    lens?: string;
    aperture?: string;
    exposure?: string;
    iso?: string;
    focalLength?: string;
    flash?: string;
    /** The camera's own clock, as a local time without a time zone. */
    takenAt?: Date;
}

const round = (value: number) => String(Math.round(value * 10) / 10);
const toText = (value: unknown): string | undefined => (
    typeof value === 'string' ? value.replaceAll('\0', '').trim() || undefined : undefined
);
const toNumber = (value: unknown): number | undefined => (
    typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
);

const formatExposure = (seconds: number): string => (
    seconds < 0.3 ? `1/${Math.round(1 / seconds)} s` : `${round(seconds)} s`
);

/** Turns the values of the file into what is shown. Null if there is nothing to show. */
export function toCameraInfo(tags: Record<string, unknown>): CameraInfo | null {
    const [make, model] = [toText(tags.Make), toText(tags.Model)];
    // "Canon" and "Canon EOS R5", but "SONY" and "ILCE-7M4".
    const camera = make && model && !model.toLowerCase().startsWith(make.split(' ')[0].toLowerCase()) ? `${make} ${model}` : model ?? make;
    const [aperture, exposure, iso] = [toNumber(tags.FNumber), toNumber(tags.ExposureTime), toNumber(tags.ISO)];
    const [focalLength, fullFrame] = [toNumber(tags.FocalLength), toNumber(tags.FocalLengthIn35mmFormat)];
    const takenAt = tags.DateTimeOriginal;
    const lens = toText(tags.LensModel);
    const info: CameraInfo = {
        ...(camera && { camera }),
        ...(lens && { lens }),
        ...(aperture && { aperture: `f/${round(aperture)}` }),
        ...(exposure && { exposure: formatExposure(exposure) }),
        ...(iso && { iso: String(iso) }),
        ...(focalLength && {
            focalLength: `${round(focalLength)} mm${fullFrame && Math.round(fullFrame) !== Math.round(focalLength) ? ` (like ${round(fullFrame)} mm on full frame)` : ''}`,
        }),
        // The lowest bit says whether it fired, the others why.
        ...(typeof tags.Flash === 'number' && { flash: tags.Flash & 1 ? 'Fired' : 'Off' }),
        ...(takenAt instanceof Date && !Number.isNaN(takenAt.getTime()) && { takenAt }),
    };
    return Object.keys(info).length > 0 ? info : null;
}
