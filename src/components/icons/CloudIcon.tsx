import React from 'react';
import type { AlbumSyncStatus } from '../../states/syncStore';

/** What is drawn inside or over the cloud. */
const MARKS: Record<AlbumSyncStatus, React.ReactNode> = {
    synced: <polyline points="9 14 11.5 16.5 16 12" />,
    syncing: <path d="M12 18v-6m-2.5 2.5L12 12l2.5 2.5" />,
    waiting: <path d="M9 14.5h.01M12.5 14.5h.01M16 14.5h.01" />,
    failed: <path d="M12.5 10.5v3.5m0 2.5h.01" />,
    local: <line x1="3" y1="3" x2="21" y2="21" />,
};

interface CloudIconProps extends React.SVGProps<SVGSVGElement> {
    mark: AlbumSyncStatus;
}

export const CloudIcon: React.FC<CloudIconProps> = ({ mark, ...props }) => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}>
        <path d="M18 19H7a5 5 0 0 1-.9-9.92A6.5 6.5 0 0 1 18.6 10.6 4.2 4.2 0 0 1 18 19z" />
        {MARKS[mark]}
    </svg>
);
