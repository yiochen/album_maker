import React, { useEffect, useMemo, useState } from 'react';
import { readCameraInfo, type CameraInfoResult } from '../services/cameraInfo';
import { getAllSources } from '../sources';
import { useAlbumSettings, useAlbumSpreads, useAlbumTags } from '../states/albumStore';
import { useImageVersion } from '../states/syncStore';
import type { PoolImage } from '../types';
import { getPhotoPages } from '../utils/albumPages';
import { assetUrl } from '../utils/assets';
import { photoKey } from '../utils/importedPhotos';
import { getTakenAt } from '../utils/photoDate';
import { getPrintSizes } from '../utils/printSize';

const CAMERA_MESSAGES = {
    none: 'This file has no camera information.',
    arriving: 'Arrives with the full-size photo from Google Photos.',
    unavailable: "Can't be read right now. The full-size photo is not on this device.",
};

const formatTime = (time: number | Date) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(time);

/** Clocks may be that far apart before both are shown. */
const CLOCK_TOLERANCE_MS = 60_000;

interface PhotoDetailsProps {
    image: PoolImage;
    /** Goes to a page that the photo is on. */
    onOpenPage: (pageIndex: number) => void;
}

/** A large view of a photo in the image pool, and all that is known about it. For a dialog or sheet. */
export const PhotoDetails: React.FC<PhotoDetailsProps> = ({ image, onOpenPage }) => {
    const unit = useAlbumSettings()?.unit ?? 'inch';
    const spreads = useAlbumSpreads();
    const ownTags = useAlbumTags();
    const imageVersion = useImageVersion();
    const [camera, setCamera] = useState<CameraInfoResult | null>(null);

    useEffect(() => {
        let isCurrent = true;
        void readCameraInfo(image).then((result) => {
            if (isCurrent) setCamera(result);
        });
        return () => {
            isCurrent = false;
        };
    }, [image]);

    const pageIndexes = useMemo(() => getPhotoPages(spreads).get(photoKey(image)) ?? [], [image, spreads]);

    const { width, height, filename, mimeType, sourceId, tagIds = [], video } = image;
    const takenAt = getTakenAt(image);
    const print = getPrintSizes(image, unit);
    const info = camera?.status === 'found' ? camera.info : null;
    const hasOtherClock = info?.takenAt && (takenAt === undefined || Math.abs(info.takenAt.getTime() - takenAt) > CLOCK_TOLERANCE_MS);
    const tags = ownTags.filter(({ id }) => tagIds.includes(id)).map(({ name }) => name);
    const source = sourceId === 'uploaded' ? 'Uploaded' : getAllSources().find(({ id }) => id === sourceId)?.name;

    const renderRows = (rows: [label: string, value: React.ReactNode][]) => (
        <dl>
            {rows.map(([label, value]) => value && (
                <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                </div>
            ))}
        </dl>
    );

    return (
        <div className="photo-details" data-testid="photo-details">
            <img
                key={imageVersion}
                src={assetUrl(image.assetId, 'preview')}
                alt={filename}
                draggable={false}
                style={width && height ? { aspectRatio: `${width} / ${height}` } : undefined}
            />
            {renderRows([
                ['Taken', takenAt === undefined ? 'Not known' : formatTime(takenAt)],
                ['Camera clock', hasOtherClock && formatTime(info.takenAt!)],
                ['Used on', pageIndexes.length === 0 ? 'No page yet' : (
                    <span className="photo-details-pages">
                        {pageIndexes.map((pageIndex) => (
                            <button key={pageIndex} type="button" onClick={() => onOpenPage(pageIndex)} data-testid="photo-details-page">
                                Page {pageIndex + 1}
                            </button>
                        ))}
                    </span>
                )],
                ['Tags', tags.join(', ')],
            ])}
            <h3>Print size</h3>
            {print ? renderRows([
                ['Sharp up to', print.sharp],
                ['Still fine up to', `${print.acceptable}, seen from arm's length`],
            ]) : <p>The size of this photo is not known.</p>}
            <h3>Camera</h3>
            {info ? renderRows([
                ['Camera', info.camera],
                ['Lens', info.lens],
                ['Aperture', info.aperture],
                ['Exposure', info.exposure],
                ['ISO', info.iso],
                ['Focal length', info.focalLength],
                ['Flash', info.flash],
            ]) : (
                <p role="status">
                    {video ? 'Videos have no camera information here.' : camera && camera.status !== 'found' ? CAMERA_MESSAGES[camera.status] : 'Reading…'}
                </p>
            )}
            <h3>File</h3>
            {renderRows([
                ['Name', filename],
                ['Type', video ? 'Video' : mimeType.replace('image/', '').toUpperCase()],
                ['Pixels', width && height && `${width} × ${height}`],
                ['From', source],
            ])}
        </div>
    );
};
