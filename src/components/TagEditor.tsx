import React, { useState } from 'react';
import { useAlbumImagePool, useAlbumTags, useUpdateTags } from '../states/albumStore';
import type { PhotoTag } from '../types';
import { addTag, deleteTag, findTagByName, isAutomaticName, renameTag, setTagged, TAG_NAME_MAX_LENGTH } from '../utils/photoTags';
import { TrashIcon } from './icons/TrashIcon';

interface TagEditorProps {
    /** Pool images to tag. With none, tags can only be made, renamed and deleted. */
    imageIds: string[];
    /** After the tags of the photos have changed. */
    onTagged: () => void;
}

/** Makes, renames and deletes tags, and puts them on photos. */
export const TagEditor: React.FC<TagEditorProps> = ({ imageIds, onTagged }) => {
    const tags = useAlbumTags();
    const pool = useAlbumImagePool();
    const updateTags = useUpdateTags();
    const [newName, setNewName] = useState('');
    const [renamed, setRenamed] = useState<PhotoTag | null>(null);
    const [error, setError] = useState<string | null>(null);
    const selected = pool.filter(({ id }) => imageIds.includes(id));

    const tagImages = (id: string, isTagged: boolean) => {
        updateTags((album) => setTagged(album, id, imageIds, isTagged));
        onTagged();
    };

    const handleAdd = (event: React.FormEvent) => {
        event.preventDefault();
        const name = newName.trim();
        if (!name) return;
        const existing = findTagByName(tags, name);
        if (isAutomaticName(name)) {
            setError(`The app sets "${name}" by itself. Choose another name.`);
            return;
        }
        if (existing && selected.length === 0) {
            setError(`There is a tag "${existing.name}" already.`);
            return;
        }
        const tag = existing ?? { id: crypto.randomUUID(), name };
        if (!existing) updateTags((album) => addTag(album, tag));
        if (selected.length > 0) tagImages(tag.id, true);
        setNewName('');
        setError(null);
    };

    const handleRename = (event: React.FormEvent) => {
        event.preventDefault();
        if (!renamed) return;
        const name = renamed.name.trim();
        if (!name) return;
        const other = findTagByName(tags, name);
        if (isAutomaticName(name) || (other && other.id !== renamed.id)) {
            setError(`There is a tag "${name}" already.`);
            return;
        }
        updateTags((album) => renameTag(album, renamed.id, name));
        setRenamed(null);
        setError(null);
    };

    const handleDelete = ({ id, name }: PhotoTag) => {
        if (confirm(`Delete the tag "${name}"? Your photos stay.`)) updateTags((album) => deleteTag(album, id));
    };

    return (
        <div className="tag-editor" data-testid="tag-editor">
            {selected.length === 0 && <p>To tag photos, select them in the list first.</p>}
            <form onSubmit={handleAdd}>
                <input
                    type="text"
                    value={newName}
                    maxLength={TAG_NAME_MAX_LENGTH}
                    placeholder="New tag"
                    aria-label="New tag"
                    enterKeyHint="done"
                    onChange={(event) => setNewName(event.target.value)}
                    data-testid="new-tag-name"
                />
                <button type="submit" className="tag-editor-main" disabled={!newName.trim()} data-testid="add-tag">Add</button>
            </form>
            {error && <p className="tag-editor-error" role="alert">{error}</p>}
            <ul>
                {tags.map((tag) => {
                    if (renamed?.id === tag.id) {
                        return (
                            <li key={tag.id}>
                                <form onSubmit={handleRename}>
                                    <input
                                        type="text"
                                        value={renamed.name}
                                        maxLength={TAG_NAME_MAX_LENGTH}
                                        aria-label={`New name for ${tag.name}`}
                                        enterKeyHint="done"
                                        autoFocus
                                        onChange={(event) => setRenamed({ ...tag, name: event.target.value })}
                                        data-testid="rename-tag-name"
                                    />
                                    <button type="submit" className="tag-editor-main" disabled={!renamed.name.trim()} data-testid="save-tag">Save</button>
                                </form>
                            </li>
                        );
                    }
                    const count = selected.filter(({ tagIds }) => tagIds?.includes(tag.id)).length;
                    const isOnAll = count > 0 && count === selected.length;
                    const total = pool.filter(({ tagIds }) => tagIds?.includes(tag.id)).length;
                    return (
                        <li key={tag.id} data-testid="tag-row">
                            <label>
                                {selected.length > 0 && (
                                    <input
                                        type="checkbox"
                                        checked={isOnAll}
                                        ref={(node) => {
                                            if (node) node.indeterminate = count > 0 && !isOnAll;
                                        }}
                                        onChange={() => tagImages(tag.id, !isOnAll)}
                                    />
                                )}
                                <span>{tag.name}</span>
                                <small>{total}</small>
                            </label>
                            <button type="button" onClick={() => setRenamed(tag)} aria-label={`Rename ${tag.name}`} data-testid="rename-tag">Rename</button>
                            <button type="button" onClick={() => handleDelete(tag)} aria-label={`Delete ${tag.name}`} data-testid="delete-tag"><TrashIcon /></button>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
};
