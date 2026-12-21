import React, { useCallback, useEffect, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeftIcon } from '../../components/icons/ArrowLeftIcon';
import { useAlbumSettings, useAlbumSpreads } from '../../states/albumStore';
import { useSelectedPageSide, useSetCurrentSpreadIndex, useSetSelectedPageSide } from '../../states/uiStore';
import { HistoryButtons } from '../components/HistoryButtons';
import { WholeSpreadIcon } from '../components/icons';
import { SpreadStrip } from './SpreadStrip';
import type { PagePosition } from './viewLayout';

/** Edits one page at a time. The spread is in the URL, so Back returns to the storyboard. */
export const SpreadPage: React.FC = () => {
    const { spreadId } = useParams();
    const navigate = useNavigate();
    const spreads = useAlbumSpreads();
    const settings = useAlbumSettings();
    const side = useSelectedPageSide();
    const setSide = useSetSelectedPageSide();
    const setCurrentSpreadIndex = useSetCurrentSpreadIndex();
    const [isWholeSpread, setIsWholeSpread] = useState(false);

    const spreadIndex = spreads.findIndex((spread) => spread.id === spreadId);

    useEffect(() => {
        if (spreadIndex >= 0) setCurrentSpreadIndex(spreadIndex);
    }, [spreadIndex, setCurrentSpreadIndex]);

    const handlePositionChange = useCallback((next: PagePosition) => {
        setSide(next.side);
        const nextId = spreads[next.spreadIndex]?.id;
        if (nextId && nextId !== spreadId) navigate(`/m/spread/${nextId}`, { replace: true });
    }, [navigate, setSide, spreadId, spreads]);

    // Undo can remove the spread being shown, for example after duplicating it.
    if (spreadIndex === -1 || !settings) return <Navigate to="/m" replace />;

    const pageNumber = spreadIndex * 2 + (side === 'left' ? 1 : 2);

    return (
        <div className="m-screen" data-testid="mobile-spread-view">
            <header className="m-header">
                <button
                    type="button"
                    className="m-icon-button"
                    onClick={() => navigate('/m')}
                    aria-label="Back to all spreads"
                    data-testid="mobile-back"
                >
                    <ArrowLeftIcon width="22" height="22" />
                </button>
                <div className="m-header-title">
                    <strong data-testid="mobile-spread-title">Spread {spreadIndex + 1} of {spreads.length}</strong>
                    <span data-testid="mobile-page-title">
                        {isWholeSpread
                            ? `Pages ${spreadIndex * 2 + 1}–${spreadIndex * 2 + 2}`
                            : `${side === 'left' ? 'Left' : 'Right'} page · p${pageNumber}`}
                    </span>
                </div>
                <HistoryButtons />
                <button
                    type="button"
                    className={`m-icon-button${isWholeSpread ? ' active' : ''}`}
                    onClick={() => setIsWholeSpread(!isWholeSpread)}
                    aria-label="Show whole spread"
                    aria-pressed={isWholeSpread}
                    data-testid="mobile-whole-spread"
                >
                    <WholeSpreadIcon />
                </button>
            </header>
            <SpreadStrip
                spreads={spreads}
                settings={settings}
                position={{ spreadIndex, side }}
                isWholeSpread={isWholeSpread}
                onPositionChange={handlePositionChange}
            />
        </div>
    );
};
