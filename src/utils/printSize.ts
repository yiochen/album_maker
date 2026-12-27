import { APP_CONFIG } from '../config';
import type { Unit } from '../types';

/** Still looks fine at arm's length, though not up close. */
const ACCEPTABLE_PPI = 200;
const CM_PER_INCH = 2.54;

const format = (width: number, height: number, ppi: number, unit: Unit): string => {
    // Rounded down, so that the size is never too large.
    const toLength = (pixels: number) => Math.floor((pixels / ppi) * (unit === 'cm' ? CM_PER_INCH : 1) * 10) / 10;
    return `${toLength(width)} × ${toLength(height)} ${unit === 'cm' ? 'cm' : 'in'}`;
};

/** The largest sizes a whole photo can be printed at. `sharp` has the same limit as the low resolution warnings. */
export function getPrintSizes({ width, height }: { width?: number; height?: number }, unit: Unit): { sharp: string; acceptable: string } | null {
    if (!width || !height) return null;
    return { sharp: format(width, height, APP_CONFIG.PPI, unit), acceptable: format(width, height, ACCEPTABLE_PPI, unit) };
}
