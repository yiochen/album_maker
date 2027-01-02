/** Which characters the bundled fonts have. `fonts/build.py` writes the list. */
import coverage from './fontCoverage.json' with { type: 'json' };

/** Pairs of numbers: how many characters to skip since the last range, and how many follow. */
const packed: Record<string, number[]> = coverage;
const unpacked = new Map<string, [first: number, last: number][]>();

function getRanges(font: string): [first: number, last: number][] {
    let ranges = unpacked.get(font);
    if (!ranges) {
        const pairs = packed[font];
        if (!pairs) throw new Error(`The characters of ${font} are not known. Run fonts/build.py.`);
        ranges = [];
        let next = 0;
        for (let index = 0; index < pairs.length; index += 2) {
            const first = next + pairs[index];
            next = first + pairs[index + 1];
            ranges.push([first, next - 1]);
        }
        unpacked.set(font, ranges);
    }
    return ranges;
}

/** @param font Its `filePrefix`. */
export function hasCharacter(font: string, character: string): boolean {
    const code = character.codePointAt(0)!;
    const ranges = getRanges(font);
    let low = 0;
    let high = ranges.length - 1;
    while (low <= high) {
        const middle = (low + high) >> 1;
        const [first, last] = ranges[middle];
        if (code < first) high = middle - 1;
        else if (code > last) low = middle + 1;
        else return true;
    }
    return false;
}

/** CSS `unicode-range` with the characters of a font from `start` on. */
export const toUnicodeRange = (font: string, start: number): string => getRanges(font)
    .filter(([first]) => first >= start)
    .map(([first, last]) => `U+${first.toString(16)}${last > first ? `-${last.toString(16)}` : ''}`)
    .join(', ');
