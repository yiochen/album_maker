import { Command } from './Command';
import { Album, AlbumSettings, PageElement, Spread } from '../types';

/** Elements by ID. */
type ElementMap = ReadonlyMap<string, PageElement>;

const replaceElements = (spread: Spread, replacements: ElementMap): Spread => (
    spread.elements.some(({ id }) => replacements.has(id))
        ? { ...spread, elements: spread.elements.map((element) => replacements.get(element.id) ?? element) }
        : spread
);

export class SetAlbumNameCommand implements Command<Album> {
    readonly type = 'SET_NAME';

    constructor(
        public readonly newName: string,
        public readonly oldName: string
    ) { }

    execute(state: Album): Album {
        return {
            ...state,
            name: this.newName,
            updatedAt: Date.now(),
        };
    }

    undo(state: Album): Album {
        return {
            ...state,
            name: this.oldName,
            updatedAt: Date.now(),
        };
    }
}

export class SetSettingsCommand implements Command<Album> {
    readonly type = 'SET_SETTINGS';

    private newSpreadVersionIds: Map<string, string> = new Map();
    private oldSpreadVersionIds: Map<string, string> = new Map();

    constructor(
        public readonly updates: Partial<AlbumSettings>,
        public readonly oldValues: Partial<AlbumSettings>,
        /** Elements that have to change along with the settings, such as text refitted to a new page size. */
        private readonly newElements: ElementMap = new Map(),
        private readonly oldElements: ElementMap = new Map()
    ) { }

    execute(state: Album): Album {
        const needsSpreadRebuild = this.updates.pageWidth !== undefined ||
            this.updates.pageHeight !== undefined ||
            this.updates.isSquare !== undefined ||
            this.updates.showPhotoDates !== undefined ||
            // Undefined is a choice too: the layouts' own colors.
            'colorTheme' in this.updates;

        return {
            ...state,
            settings: { ...state.settings, ...this.updates },
            spreads: state.spreads.map(s => {
                if (needsSpreadRebuild) {
                    if (!this.newSpreadVersionIds.has(s.id)) {
                        this.newSpreadVersionIds.set(s.id, crypto.randomUUID());
                    }
                    if (!this.oldSpreadVersionIds.has(s.id)) {
                        this.oldSpreadVersionIds.set(s.id, s.versionId);
                    }
                    return { ...replaceElements(s, this.newElements), versionId: this.newSpreadVersionIds.get(s.id)! };
                }
                return s;
            }),
            updatedAt: Date.now(),
        };
    }

    undo(state: Album): Album {
        return {
            ...state,
            settings: { ...state.settings, ...this.oldValues },
            spreads: state.spreads.map(s => {
                const oldVersionId = this.oldSpreadVersionIds.get(s.id);
                if (oldVersionId) {
                    return { ...replaceElements(s, this.oldElements), versionId: oldVersionId };
                }
                return s;
            }),
            updatedAt: Date.now(),
        };
    }
}

/** Replaces elements on any number of spreads in one step. Both maps hold the same IDs. */
export class ReplaceElementsCommand implements Command<Album> {
    readonly type = 'REPLACE_ELEMENTS';

    constructor(
        private readonly newElements: ElementMap,
        private readonly oldElements: ElementMap
    ) { }

    execute(state: Album): Album {
        return this.replace(state, this.newElements);
    }

    undo(state: Album): Album {
        return this.replace(state, this.oldElements);
    }

    private replace(state: Album, elements: ElementMap): Album {
        return {
            ...state,
            spreads: state.spreads.map((spread) => {
                const replaced = replaceElements(spread, elements);
                return replaced === spread ? spread : { ...replaced, versionId: crypto.randomUUID() };
            }),
            updatedAt: Date.now(),
        };
    }
}
