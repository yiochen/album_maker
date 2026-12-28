import { expect, test } from 'playwright/test';
import type { PageElement, Spread } from '../src/types';
import { canRemovePage, countFittedElements, extractPages, insertBlankPage, pairPagesIntoSpreads, removePages } from '../src/utils/albumPages';

const photo = (id: string, x1: number, x2: number) => ({
  id, type: 'image', box: { x1, y1: 0.1, x2, y2: 0.9 }, content: { assetId: id, sourceId: 's', sourceImageId: id },
}) as PageElement;
const spread = (id: string, elements: PageElement[], rest: Partial<Spread> = {}): Spread => ({ id, versionId: id, elements, ...rest });

/** What is on each page, with positions relative to the spread. */
const describePages = (spreads: Spread[]) => extractPages(spreads)
  .map(({ elements }) => elements.map(({ id, box }) => `${id} ${box.x1.toFixed(2)}-${box.x2.toFixed(2)}`).join());

const album = [
  spread('s1', [photo('a', 0.1, 0.4), photo('b', 0.5, 1)]),
  spread('s2', [photo('c', 0, 0.5), photo('d', 0.6, 0.9)]),
];

test('a new page moves all later pages to the other side', () => {
  const result = insertBlankPage(album, 1);
  expect(describePages(result)).toEqual(['a 0.10-0.40', '', 'b 0.00-0.50', 'c 0.50-1.00', 'd 0.10-0.40', '']);
  // Spreads before it stay the same object, with their ID.
  expect(insertBlankPage(album, 2)[0]).toBe(album[0]);
  expect(describePages(insertBlankPage(album, 4))).toEqual([...describePages(album), '', '']);
});

test('a blank last page makes room for a new one', () => {
  const [first, second, third] = [insertBlankPage(album, 1), 0, 0].map((_, i, all) => (
    i === 0 ? all[0] as Spread[] : insertBlankPage(all[0] as Spread[], i === 1 ? 0 : 5)
  ));
  expect(first).toHaveLength(3);
  expect(describePages(second)).toEqual(['', 'a 0.60-0.90', '', 'b 0.50-1.00', 'c 0.00-0.50', 'd 0.60-0.90']);
  // A page before a blank last page would change nothing if that one was dropped.
  expect(third).toHaveLength(4);
});

test('deleting a page is the opposite of adding it', () => {
  expect(describePages(removePages(insertBlankPage(album, 1), new Set([1])))).toEqual(describePages(album));
  expect(describePages(removePages(album, new Set([0])))).toEqual(['b 0.00-0.50', 'c 0.50-1.00', 'd 0.10-0.40', '']);
  expect(describePages(removePages(album, new Set([1, 2])))).toEqual(['a 0.10-0.40', 'd 0.60-0.90']);
  expect(removePages(album, new Set([0, 1, 2, 3]))).toBe(album);
});

test('tells whether a page can be deleted', () => {
  const blank = spread('blank', []);
  expect(canRemovePage([blank], 0)).toBe(false);
  expect(canRemovePage([blank], 1)).toBe(false);
  expect(canRemovePage([blank, blank], 3)).toBe(true);
  const half = spread('half', [photo('a', 0, 0.5)]);
  expect(canRemovePage([half], 0)).toBe(true);
  expect(canRemovePage([half], 1)).toBe(false);
  expect(canRemovePage([half, album[1]], 1)).toBe(true);
});

test('what lies across the fold ends up on one page', () => {
  const text = {
    id: 'text',
    type: 'text',
    box: { x1: 0, y1: 0.4, x2: 1, y2: 0.6 },
    content: {
      runs: [{ text: 'Hi', style: { fontSize: 40 }, x: 10, baselineY: 30 }, { text: ' you' }],
      defaultStyle: { fontSize: 20 },
    },
  } as unknown as PageElement;
  const crossing = [spread('s', [photo('narrow', 0.3, 0.6), photo('wide', 0, 1), text])];
  const result = insertBlankPage(crossing, 1);
  expect(countFittedElements(crossing, result)).toBe(3);
  expect(describePages(result)).toEqual(['narrow 0.20-0.50', '', 'wide 0.00-0.50,text 0.00-0.50', '']);
  const fitted = result[1].elements[1];
  expect(fitted.box.y2 - fitted.box.y1).toBeCloseTo(0.1);
  expect(fitted.content).toMatchObject({
    runs: [{ style: { fontSize: 20 }, x: 5, baselineY: 15 }, { text: ' you' }], defaultStyle: { fontSize: 10 },
  });
  // Nothing changes while both pages stay together.
  expect(countFittedElements(crossing, insertBlankPage(crossing, 2))).toBe(0);
  expect(insertBlankPage(crossing, 2)[0]).toBe(crossing[0]);
});

test('pages keep their background when they are paired with others', () => {
  const colored = [spread('x', [photo('a', 0, 0.5), photo('b', 0.5, 1)], { background: '#111111' }), spread('y', [photo('c', 0, 0.5), photo('d', 0.5, 1)])];
  const result = removePages(colored, new Set([0]));
  expect(result[0]).toMatchObject({ background: '#111111', rightBackground: '#ffffff' });
  expect(result[1].background).toBeUndefined();
  expect(result[1].rightBackground).toBeUndefined();
  expect(insertBlankPage(colored, 1)[0]).toMatchObject({ background: '#111111' });
  expect(insertBlankPage(colored, 1)[0].rightBackground).toBeUndefined();
  // Taken apart and paired again, a spread with two backgrounds stays the same.
  expect(pairPagesIntoSpreads(extractPages(result))).toEqual(result);
});

test('pages keep their ID when they are paired with others', () => {
  const idsOf = (spreads: Spread[]) => extractPages(spreads).map(({ id }) => id);
  const pages = [spread('x', [photo('a', 0, 0.5), photo('b', 0.5, 1)]), spread('y', [photo('c', 0, 0.5), photo('d', 0.5, 1)])];
  expect(idsOf(pages)).toEqual(['x:left', 'x:right', 'y:left', 'y:right']);

  const inserted = insertBlankPage(pages, 1);
  const [first, blank, ...rest] = idsOf(inserted);
  expect([first, ...rest.slice(0, 3)]).toEqual(['x:left', 'x:right', 'y:left', 'y:right']);
  expect(new Set(idsOf(inserted)).size).toBe(6);
  expect(idsOf(removePages(inserted, new Set([1]))).slice(0, 4)).toEqual(['x:left', 'x:right', 'y:left', 'y:right']);
  expect(blank).toBeTruthy();
});

test('copies of pages get IDs of their own', async ({ page }) => {
  await page.goto('/');
  // The commands need modules that only the dev server can load.
  const [duplicated, pasted] = await page.evaluate(async (spreads) => {
    const [commandsUrl, pagesUrl] = ['/src/commands/spreadCommands.ts', '/src/utils/albumPages.ts'];
    const { DuplicateSpreadCommand, InsertPagesCommand } = await import(commandsUrl);
    const { extractPages: extract } = await import(pagesUrl);
    const state = { spreads, settings: { maxPages: 40 } };
    return [new DuplicateSpreadCommand(spreads[0].id), new InsertPagesCommand(extract(spreads).slice(0, 1), 2)]
      .map((command) => extract(command.execute(state).spreads).map(({ id }: { id: string }) => id) as string[]);
  }, insertBlankPage(album, 1));
  expect(duplicated).toHaveLength(8);
  expect(new Set(duplicated).size).toBe(8);
  expect(pasted).toHaveLength(8);
  expect(new Set(pasted).size).toBe(8);
});

test('pasting into a full album drops no pages', async ({ page }) => {
  await page.goto('/');
  const [tooMany, enough] = await page.evaluate(async (spreads) => {
    const [commandsUrl, pagesUrl] = ['/src/commands/spreadCommands.ts', '/src/utils/albumPages.ts'];
    const { InsertPagesCommand } = await import(commandsUrl);
    const { extractPages: extract } = await import(pagesUrl);
    const pages = extract(spreads);
    const paste = (maxPages: number) => extract(new InsertPagesCommand(pages.slice(0, 2), 0).execute({ spreads, settings: { maxPages } }).spreads)
      .map(({ id }: { id: string }) => id) as string[];
    return [paste(pages.length), paste(pages.length + 2)];
  }, album);
  expect(tooMany).toEqual(extractPages(album).map(({ id }) => id));
  expect(enough.slice(2)).toEqual(extractPages(album).map(({ id }) => id));
});
