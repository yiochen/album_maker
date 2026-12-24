import React, { useEffect, useState } from 'react';
import { getStorageUsage } from '../services/sync/serverApi';
import { formatBytes } from '../utils/formatBytes';

/** How much the photos of the account take up on the server. Shows nothing until it is known. */
export const StorageUsage: React.FC = () => {
    const [usage, setUsage] = useState<Awaited<ReturnType<typeof getStorageUsage>> | null>(null);

    useEffect(() => {
        let isStale = false;
        getStorageUsage().then(
            (found) => {
                if (!isStale) setUsage(found);
            },
            (error) => console.warn('The storage usage is not known:', error),
        );
        return () => {
            isStale = true;
        };
    }, []);

    if (!usage) return null;
    return (
        <p className="account-panel-hint" data-testid="storage-usage">
            Storage used on the server: {formatBytes(usage.bytes)} for {usage.photoCount === 1 ? '1 photo' : `${usage.photoCount} photos`}.
            {' '}Photos that no album uses are deleted after a week.
        </p>
    );
};
