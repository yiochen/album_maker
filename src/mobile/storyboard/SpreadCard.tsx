import React from 'react';
import { useImageVersion } from '../../states/syncStore';
import type { Spread } from '../../types';
import { MoreIcon } from '../components/icons';
import { useLongPress } from '../gestures/useLongPress';

interface SpreadCardProps {
    albumId: string;
    spread: Spread;
    index: number;
    /** Width / height of the whole spread. */
    aspectRatio: number;
    onOpen: () => void;
    onShowActions: () => void;
}

export const SpreadCard: React.FC<SpreadCardProps> = ({ albumId, spread, index, aspectRatio, onOpen, onShowActions }) => {
    const imageVersion = useImageVersion();
    const pressHandlers = useLongPress(onOpen, onShowActions);

    return (
        <li className="m-card" data-testid="mobile-spread-card" data-spread-id={spread.id}>
            <button
                type="button"
                className="m-card-thumbnail"
                style={{ aspectRatio }}
                aria-label={`Open spread ${index + 1}`}
                data-testid="mobile-spread-open"
                {...pressHandlers}
            >
                <img
                    key={imageVersion}
                    src={`/__local__/spreadThumbnails/${albumId}/${spread.id}/${spread.versionId}`}
                    alt=""
                    loading="lazy"
                    draggable={false}
                />
            </button>
            <div className="m-card-label">
                <span>Spread {index + 1}<small>p{index * 2 + 1}–{index * 2 + 2}</small></span>
                <button
                    type="button"
                    className="m-icon-button"
                    onClick={onShowActions}
                    aria-label={`Actions for spread ${index + 1}`}
                    data-testid="mobile-spread-actions"
                >
                    <MoreIcon />
                </button>
            </div>
        </li>
    );
};
