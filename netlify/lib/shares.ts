import type { AlbumSettings, PageElement, Spread } from '../../src/types'

/** Made by `new_share_code` in the database. */
const SHARE_CODE = /^[\w-]{24}$/

export const isShareCode = (value: unknown): value is string => typeof value === 'string' && SHARE_CODE.test(value)

/** Leaves out empty frames, and what the pages don't show: where photos come from, and hidden dates. */
export const toSharedSpreads = (spreads: Spread[], { showPhotoDates }: AlbumSettings): Spread[] => (
  spreads.map((spread) => ({
    ...spread,
    elements: spread.elements.flatMap((element): PageElement[] => {
      if (element.type !== 'image') return [element]
      if (element.content.isPlaceholder) return []
      const { takenOn, ...content } = element.content
      return [{
        ...element,
        content: { ...content, sourceId: '', sourceImageId: '', ...(showPhotoDates && takenOn && { takenOn }) },
      }]
    }),
  }))
)
