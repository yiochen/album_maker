import { Command } from './Command';
import { Album, Spread } from '../types';
import { createNewSpread } from '../services/storage';
import { getPageLimit, getSpreadLimit } from '../utils/pageLimit';
import { extractPages, insertBlankPage, pairPagesIntoSpreads, removePages, type LogicalPage } from '../utils/albumPages';

export class AddSpreadCommand implements Command<Album> {
    readonly type = 'ADD_SPREAD';
    private newSpread: Spread | null = null;
    private actualIndex: number = -1;

    constructor(
        public readonly insertAt?: number
    ) { }

    execute(state: Album): Album {
        if (!this.newSpread) {
            this.newSpread = createNewSpread();
        }

        const newSpreads = [...state.spreads];
        this.actualIndex = this.insertAt !== undefined && this.insertAt >= 0 && this.insertAt <= newSpreads.length
            ? this.insertAt
            : newSpreads.length;

        newSpreads.splice(this.actualIndex, 0, this.newSpread);

        return {
            ...state,
            spreads: newSpreads,
            updatedAt: Date.now(),
        };
    }

    undo(state: Album): Album {
        if (!this.newSpread) return state;
        return {
            ...state,
            spreads: state.spreads.filter(s => s.id !== this.newSpread!.id),
            updatedAt: Date.now(),
        };
    }
}

export class AddSpreadsCommand implements Command<Album> {
    readonly type = 'ADD_SPREADS';
    private newSpreads: Spread[] = [];
    private actualIndex: number = -1;

    constructor(
        public readonly count: number = 2,
        public readonly insertAt?: number
    ) { }

    execute(state: Album): Album {
        if (this.newSpreads.length === 0) {
            const availableSlots = getSpreadLimit(state.settings) - state.spreads.length;

            // Default to 1 spread if count not specified in a spread-centric way
            const spreadsToAdd = Math.min(this.count, availableSlots);

            if (spreadsToAdd > 0) {
                this.newSpreads = Array.from({ length: spreadsToAdd }, () =>
                    createNewSpread()
                );
            }
        }

        if (this.newSpreads.length === 0) return state;

        const newSpreads = [...state.spreads];
        this.actualIndex = this.insertAt !== undefined && this.insertAt >= 0 && this.insertAt <= newSpreads.length
            ? this.insertAt
            : newSpreads.length;

        newSpreads.splice(this.actualIndex, 0, ...this.newSpreads);

        return {
            ...state,
            spreads: newSpreads,
            updatedAt: Date.now(),
        };
    }

    undo(state: Album): Album {
        if (this.newSpreads.length === 0) return state;
        const idsToRemove = new Set(this.newSpreads.map(s => s.id));
        return {
            ...state,
            spreads: state.spreads.filter(s => !idsToRemove.has(s.id)),
            updatedAt: Date.now(),
        };
    }
}

/** Inserts a copy of a spread, with new spread and element IDs, right after the original. */
export class DuplicateSpreadCommand implements Command<Album> {
    readonly type = 'DUPLICATE_SPREAD';
    private copy: Spread | null = null;

    constructor(
        public readonly spreadId: string
    ) { }

    execute(state: Album): Album {
        const index = state.spreads.findIndex(s => s.id === this.spreadId);
        if (index === -1) return state;

        // Kept for redo, so later commands in the history still find the same IDs.
        if (!this.copy) {
            const source = state.spreads[index];
            this.copy = {
                ...source,
                id: crypto.randomUUID(),
                versionId: crypto.randomUUID(),
                // Its pages are new ones, with IDs of their own.
                pageIds: undefined,
                elements: source.elements.map(el => ({ ...el, id: crypto.randomUUID(), box: { ...el.box } })),
            };
        }

        const newSpreads = [...state.spreads];
        newSpreads.splice(index + 1, 0, this.copy);

        return {
            ...state,
            spreads: newSpreads,
            updatedAt: Date.now(),
        };
    }

    undo(state: Album): Album {
        if (!this.copy) return state;
        const copyId = this.copy.id;
        return {
            ...state,
            spreads: state.spreads.filter(s => s.id !== copyId),
            updatedAt: Date.now(),
        };
    }
}

export class DeleteSpreadCommand implements Command<Album> {
    readonly type = 'DELETE_SPREAD';

    constructor(
        public readonly spreadId: string,
        public readonly spread: Spread,
        public readonly index: number
    ) { }

    execute(state: Album): Album {
        if (state.spreads.length <= 1) return state;

        return {
            ...state,
            spreads: state.spreads.filter(s => s.id !== this.spreadId),
            updatedAt: Date.now(),
        };
    }

    undo(state: Album): Album {
        const newSpreads = [...state.spreads];
        newSpreads.splice(this.index, 0, this.spread);

        return {
            ...state,
            spreads: newSpreads,
            updatedAt: Date.now(),
        };
    }
}

export class ReorderSpreadsCommand implements Command<Album> {
    readonly type = 'REORDER_SPREADS';

    constructor(
        public readonly fromIndex: number,
        public readonly toIndex: number
    ) { }

    execute(state: Album): Album {
        const newSpreads = [...state.spreads];
        const [removed] = newSpreads.splice(this.fromIndex, 1);
        newSpreads.splice(this.toIndex, 0, removed);

        return {
            ...state,
            spreads: newSpreads,
            updatedAt: Date.now(),
        };
    }

    undo(state: Album): Album {
        const newSpreads = [...state.spreads];
        const [removed] = newSpreads.splice(this.toIndex, 1);
        newSpreads.splice(this.fromIndex, 0, removed);

        return {
            ...state,
            spreads: newSpreads,
            updatedAt: Date.now(),
        };
    }
}

export class UpdateSpreadCommand implements Command<Album> {
    readonly type = 'UPDATE_SPREAD';

    private newVersionId: string | null = null;

    constructor(
        public readonly spreadId: string,
        public readonly updates: Partial<Spread>,
        public readonly oldValues: Partial<Spread>
    ) { }

    execute(state: Album): Album {
        if (!this.newVersionId) {
            this.newVersionId = crypto.randomUUID();
        }

        return {
            ...state,
            spreads: state.spreads.map(s =>
                s.id === this.spreadId
                    ? { ...s, ...this.updates, versionId: this.newVersionId! }
                    : s
            ),
            updatedAt: Date.now(),
        };
    }

    undo(state: Album): Album {
        return {
            ...state,
            spreads: state.spreads.map(s =>
                s.id === this.spreadId
                    ? { ...s, ...this.oldValues, versionId: this.oldValues.versionId || s.versionId }
                    : s
            ),
            updatedAt: Date.now(),
        };
    }
}

export class DeleteSpreadsCommand implements Command<Album> {
    readonly type = 'DELETE_SPREADS';

    constructor(
        public readonly spreadIds: string[],
        public readonly originalSpreads: { spread: Spread, index: number }[]
    ) { }

    execute(state: Album): Album {
        const idsToRemove = new Set(this.spreadIds);
        const remainingSpreads = state.spreads.filter(s => !idsToRemove.has(s.id));

        if (remainingSpreads.length < 1) return state;

        return {
            ...state,
            spreads: remainingSpreads,
            updatedAt: Date.now(),
        };
    }

    undo(state: Album): Album {
        const newSpreads = [...state.spreads];
        // Insert back in increasing index order to maintain relative positions
        const sortedSpreads = [...this.originalSpreads].sort((a, b) => a.index - b.index);

        for (const item of sortedSpreads) {
            newSpreads.splice(item.index, 0, item.spread);
        }

        return {
            ...state,
            spreads: newSpreads,
            updatedAt: Date.now(),
        };
    }
}

/** Keeps the spreads from before and after, because re-paired spreads get new IDs. */
abstract class RepairSpreadsCommand implements Command<Album> {
    abstract readonly type: string;
    private originalSpreads: Spread[] | null = null;
    private newSpreads: Spread[] | null = null;

    protected abstract change(spreads: Spread[]): Spread[];

    execute(state: Album): Album {
        this.originalSpreads ??= state.spreads;
        this.newSpreads ??= this.change(state.spreads);
        return { ...state, spreads: this.newSpreads, updatedAt: Date.now() };
    }

    undo(state: Album): Album {
        if (!this.originalSpreads) return state;
        return { ...state, spreads: this.originalSpreads, updatedAt: Date.now() };
    }
}

export class DeletePagesCommand extends RepairSpreadsCommand {
    readonly type = 'DELETE_PAGES';

    /** @param pageNumbers 1-based. */
    constructor(public readonly pageNumbers: number[]) {
        super();
    }

    protected change(spreads: Spread[]): Spread[] {
        return removePages(spreads, new Set(this.pageNumbers.map((pageNumber) => pageNumber - 1)));
    }
}

export class InsertBlankPageCommand extends RepairSpreadsCommand {
    readonly type = 'INSERT_BLANK_PAGE';

    /** @param atPageIndex 0-based index that the new page gets. */
    constructor(public readonly atPageIndex: number) {
        super();
    }

    protected change(spreads: Spread[]): Spread[] {
        return insertBlankPage(spreads, this.atPageIndex);
    }
}

/** Any other change to which pages there are and in which order, such as swapping or splitting. */
export class ChangePagesCommand extends RepairSpreadsCommand {
    readonly type = 'CHANGE_PAGES';

    constructor(private readonly changedSpreads: Spread[]) {
        super();
    }

    protected change(): Spread[] {
        return this.changedSpreads;
    }
}

/** Deep-copy logical pages so pasted pages get independent element references. */
function deepCopyPages(pages: LogicalPage[]): LogicalPage[] {
    return pages.map(p => ({
        ...p,
        id: crypto.randomUUID(),
        spread: undefined,
        elements: p.elements.map(el => ({
            ...el,
            id: crypto.randomUUID(),
            box: { ...el.box },
        })),
    }));
}

export class InsertPagesCommand implements Command<Album> {
    readonly type = 'INSERT_PAGES';
    private originalSpreads: Spread[] | null = null;

    /**
     * @param pages Logical pages to insert (will be deep-copied).
     * @param atPageIndex 0-based index in the logical page array to insert before.
     *                    If undefined or past the end, appends.
     */
    constructor(
        public readonly pages: LogicalPage[],
        public readonly atPageIndex?: number
    ) { }

    execute(state: Album): Album {
        if (this.pages.length === 0) return state;

        if (!this.originalSpreads) {
            this.originalSpreads = state.spreads;
        }

        const allPages = extractPages(state.spreads);
        const insertIdx = this.atPageIndex !== undefined && this.atPageIndex >= 0 && this.atPageIndex <= allPages.length
            ? this.atPageIndex
            : allPages.length;

        // Never make room by dropping pages that are there already.
        if (allPages.length + this.pages.length > getPageLimit(state.settings)) return state;
        allPages.splice(insertIdx, 0, ...deepCopyPages(this.pages));

        const newSpreads = pairPagesIntoSpreads(allPages);

        return {
            ...state,
            spreads: newSpreads,
            updatedAt: Date.now(),
        };
    }

    undo(state: Album): Album {
        if (!this.originalSpreads) return state;
        return {
            ...state,
            spreads: this.originalSpreads,
            updatedAt: Date.now(),
        };
    }
}
