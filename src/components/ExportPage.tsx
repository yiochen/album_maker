import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import JSZip from 'jszip';
import { saveAs } from 'file-saver';
import { useAlbum } from '../states/albumStore';
import { ArrowLeftIcon } from './icons/ArrowLeftIcon';
import { TokenHighlightInput } from './TokenHighlightInput';
import { ExportSelectionGrid } from './ExportSelectionGrid';
import { APP_CONFIG } from '../config';
import { useIsMobileLayout } from '../hooks/useLayoutMode';
import { useServerExports } from '../hooks/useServerExports';
import { connectGoogleAlbums, loadServerAbilities, startServerExport, useCanExportOnServer } from '../services/sync/serverExport';
import { ORIGINALS_MISSING } from '../services/sync/pendingPhotos';
import { SourceUserError } from '../sources/types';
import { loadGoogleSignIn } from '../services/googleSignIn';
import { useSyncStore } from '../states/syncStore';
import { ServerExportList } from './ServerExportList';
import type { ExportFormat } from '../types/server';
import { findPendingAssetIds } from '../utils/albumAssets';
import { createPdf } from '../utils/pdf';
import { ExportWorkerRequest, ExportWorkerResponse } from '../workers/exportProcessor';

/** Workers on phones. One full spread at print resolution takes tens of MB, and Chrome closes tabs that use too much. */
const MOBILE_WORKER_COUNT = 1;

/** Adds a number to names that come up again, for example if the template has no page number. */
function makeUnique(filenames: string[]): string[] {
    const used = new Set<string>();
    return filenames.map((filename) => {
        const [, base, extension] = /^(.*?)(\.[^.]*)?$/.exec(filename)!;
        let name = filename;
        for (let count = 2; used.has(name.toLowerCase()); count++) name = `${base} (${count})${extension ?? ''}`;
        used.add(name.toLowerCase());
        return name;
    });
}

/** ZIP files made by the server have no folders. */
const toPlainName = (name: string) => name.replace(/[/\\]/g, '-').trim();

/** Puts pages into one PDF file. Each piece goes into a blob at once, which Chrome can keep outside of memory. */
async function createPdfBlob(pages: Blob[], title: string): Promise<Blob> {
    async function* readPages() {
        for (const page of pages) yield new Uint8Array(await page.arrayBuffer());
    }
    const parts: Blob[] = [];
    for await (const chunk of createPdf(readPages(), { title, ppi: APP_CONFIG.PPI })) parts.push(new Blob([chunk]));
    return new Blob(parts, { type: 'application/pdf' });
}

export const ExportPage: React.FC = () => {
    const navigate = useNavigate();
    const isMobile = useIsMobileLayout();
    const album = useAlbum();

    // Form state
    const [outputName, setOutputName] = useState(album?.name ? album.name.replace(/[^\p{L}\p{N}]/gu, '_') : 'my_album');
    const [exportUnit, setExportUnit] = useState<'page' | 'spread'>('page');
    const [format, setFormat] = useState<ExportFormat>('jpeg');
    const [template, setTemplate] = useState('{page}.jpeg');
    const [isTemplateUserEdited, setIsTemplateUserEdited] = useState(false);
    const [quality, setQuality] = useState(85);
    const isPdf = format === 'pdf';
    const outputType = isPdf ? 'PDF' : 'ZIP';

    // Multi-step state
    const [step, setStep] = useState<'settings' | 'selection'>('settings');
    const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
    const [isGenerating, setIsGenerating] = useState(false);
    const [progress, setProgress] = useState(0);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);

    // Where to export
    const canUseServer = useCanExportOnServer(album?.id);
    const googleAlbums = useSyncStore((state) => state.googleAlbums);
    const canUseGoogle = !!canUseServer && (googleAlbums === 'connected' || googleAlbums === 'disconnected');
    const [isGoogleChosen, setIsGoogleChosen] = useState(false);
    const isForGoogle = canUseGoogle && isGoogleChosen;
    const [googleTitle, setGoogleTitle] = useState(album?.name ?? '');
    const [isDeviceChosen, setIsDeviceChosen] = useState(false);
    const isOnServer = isForGoogle || (!!canUseServer && !isDeviceChosen);
    const [isStartingOnServer, setIsStartingOnServer] = useState(false);
    /** The server refused, so the same export can be made on this device instead. */
    const [hasServerFailed, setHasServerFailed] = useState(false);
    const serverExports = useServerExports(album?.id, !!canUseServer);
    const exportListRef = useRef<HTMLDivElement>(null);
    const [startedId, setStartedId] = useState<string | null>(null);

    // The button was at the bottom, and the progress is at the top.
    useEffect(() => {
        if (startedId) exportListRef.current?.scrollIntoView({ block: 'center' });
    }, [startedId]);

    useEffect(() => {
        if (canUseServer === null) void loadServerAbilities();
    }, [canUseServer]);

    // Has to be there before the tap that opens the sign-in window, or the browser blocks it.
    useEffect(() => {
        if (isForGoogle && googleAlbums === 'disconnected') {
            loadGoogleSignIn().catch((error) => console.warn('The sign-in of Google is not ready:', error));
        }
    }, [googleAlbums, isForGoogle]);

    // Sync template default when unit or format changes, unless user edited it
    useEffect(() => {
        if (!isTemplateUserEdited) {
            const unitKey = exportUnit === 'page' ? '{page}' : '{spread}';
            const extension = format === 'png' ? 'png' : 'jpeg';
            setTemplate(`${unitKey}.${extension}`);
        }
    }, [exportUnit, format, isTemplateUserEdited]);

    const handleBack = () => {
        if (isGenerating || isStartingOnServer) return;
        if (step === 'selection') {
            setStep('settings');
        } else {
            navigate('/edit');
        }
    };

    const handleNext = () => {
        // Initialize selection with all IDs when moving to selection step
        const allIds = new Set<string>();
        album?.spreads.forEach(spread => {
            if (exportUnit === 'page') {
                allIds.add(`${spread.id}:left`);
                allIds.add(`${spread.id}:right`);
            } else {
                allIds.add(spread.id);
            }
        });
        setSelectedIds(allIds);
        setStep('selection');
    };

    /** For a PDF, only the numbers of the pages. */
    const getFilename = (id: string, index: number) => {
        let name = isPdf ? '{page}' : isForGoogle ? `{${exportUnit}}.${format}` : template;
        if (exportUnit === 'page') {
            const side = id.split(':')[1];
            const pageNum = index * 2 + (side === 'left' ? 1 : 2);
            name = name.replace('{page}', pageNum.toString().padStart(3, '0'));
            name = name.replace('{spread}', (index + 1).toString().padStart(3, '0'));
        } else {
            name = name.replace('{spread}', (index + 1).toString().padStart(3, '0'));
            name = name.replace('{page}', `${(index * 2 + 1).toString().padStart(3, '0')}-${(index * 2 + 2).toString().padStart(3, '0')}`);
        }

        // Ensure extension matches format
        if (!isPdf && !name.toLowerCase().endsWith(format)) {
            name = name + '.' + format;
        }
        return name;
    };

    /** What is selected, in the order of the album. */
    const getSelectedFiles = () => (album?.spreads ?? []).flatMap((spread, index) => (
        exportUnit === 'page' ? [`${spread.id}:left`, `${spread.id}:right`] : [spread.id]
    ).filter((id) => selectedIds.has(id)).map((id) => ({
        id,
        spread,
        side: (id.split(':')[1] ?? null) as 'left' | 'right' | null,
        filename: getFilename(id, index),
    })));

    const handleGenerateOnServer = async () => {
        if (!album || selectedIds.size === 0) return;
        setErrorMessage(null);
        setHasServerFailed(false);
        setIsStartingOnServer(true);
        try {
            if (isForGoogle && googleAlbums === 'disconnected') {
                await loadGoogleSignIn();
                await connectGoogleAlbums();
            }
            const files = getSelectedFiles();
            const names = makeUnique(files.map(({ filename }) => toPlainName(filename)));
            const created = await startServerExport(album.id, {
                name: toPlainName(isForGoogle ? googleTitle : outputName) || 'album',
                format,
                quality: isForGoogle ? 1 : quality / 100,
                isForGoogle,
                files: files.map(({ spread, side }, index) => ({ spreadId: spread.id, side, filename: names[index] })),
            });
            serverExports.add(created);
            setStartedId(created.id);
            // The list with the progress is there.
            setStep('settings');
        } catch (error) {
            console.error('The export on the server did not start:', error);
            setErrorMessage(error instanceof SourceUserError ? error.message : 'The server could not start the export.');
            // A file is not what the user wanted then.
            setHasServerFailed(!isForGoogle);
        } finally {
            setIsStartingOnServer(false);
        }
    };

    const handleGenerate = async () => {
        if (!album || selectedIds.size === 0) return;

        setErrorMessage(null);
        setHasServerFailed(false);
        setIsGenerating(true);
        setProgress(0);

        try {
            const files = getSelectedFiles();
            // Only small versions are here, which would look bad in print.
            const pages = { ...album, imagePool: [], spreads: files.map(({ spread }) => spread) };
            if (findPendingAssetIds(pages).length > 0) throw new SourceUserError(ORIGINALS_MISSING);
            const total = files.length;
            const images = new Map<string, Blob>();
            let finishedCount = 0;

            // Use a worker pool based on CPU cores (max 4 to stay safe)
            const workerCount = isMobile
                ? MOBILE_WORKER_COUNT
                : Math.max(1, Math.min(navigator.hardwareConcurrency || 4, 4));
            const failedFiles: string[] = [];
            const queue = [...files];

            const runWorker = (): Promise<void> => {
                return new Promise((resolve) => {
                    const createWorker = () => new Worker(new URL('../workers/exportProcessor.ts', import.meta.url), { type: 'module' });
                    let worker = createWorker();

                    const processNext = () => {
                        const file = queue.shift();
                        if (!file) {
                            worker.terminate();
                            resolve();
                            return;
                        }

                        const { id, spread, side, filename } = file;

                        const finishFile = () => {
                            finishedCount++;
                            setProgress(Math.round((finishedCount / total) * 100));
                            processNext();
                        };

                        // The worker itself broke, for example because it ran out of memory.
                        worker.onerror = (e) => {
                            console.error(`Export worker failed on ${id}:`, e.message);
                            failedFiles.push(filename);
                            worker.terminate();
                            worker = createWorker();
                            finishFile();
                        };

                        worker.onmessage = (e: MessageEvent<ExportWorkerResponse>) => {
                            const { blob, error } = e.data;
                            if (blob) {
                                images.set(id, blob);
                            } else {
                                console.error(`Error exporting ${id}:`, error);
                                failedFiles.push(filename);
                            }
                            finishFile();
                        };

                        worker.postMessage({
                            spread,
                            settings: album.settings,
                            options: {
                                ppi: APP_CONFIG.PPI,
                                format: format === 'png' ? 'png' : 'jpeg',
                                quality: quality / 100,
                                splitPage: side ?? undefined,
                            }
                        } as ExportWorkerRequest);
                    };
                    processNext();
                });
            };

            // Launch workers in parallel
            await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

            if (failedFiles.length === total) throw new Error('No page could be exported');

            setProgress(99); // Finalizing
            const finished = files.filter(({ id }) => images.has(id));
            if (isPdf) {
                saveAs(await createPdfBlob(finished.map(({ id }) => images.get(id)!), album.name), `${outputName}.pdf`);
            } else {
                const zip = new JSZip();
                for (const { id, filename } of finished) zip.file(filename, images.get(id)!);
                saveAs(await zip.generateAsync({ type: 'blob' }), `${outputName}.zip`);
            }
            if (failedFiles.length > 0) {
                setErrorMessage(`The ${outputType} is incomplete. These ${isPdf ? 'pages' : 'files'} could not be created: ${failedFiles.sort().join(', ')}. Check your connection and retry, or export fewer pages at a time.`);
            }

        } catch (err) {
            console.error('Export failed:', err);
            setErrorMessage(err instanceof SourceUserError
                ? err.message
                : 'Export failed. Verify selected pages and image availability, then retry.');
        } finally {
            // Keep status at 100% for 1.5 seconds before resetting
            setTimeout(() => {
                setIsGenerating(false);
                setProgress(0);
            }, 1500);
        }
    };

    if (!album) {
        return (
            <div className="export-page-container">
                <div className="export-content">
                    <p>No album loaded.</p>
                    <button className="btn btn-primary" onClick={handleBack}>Go Back</button>
                </div>
            </div>
        );
    }

    return (
        <div className="export-page-container" data-testid="export-page">
            {/* Stays in view, because the button that fails is below a long list of pages. */}
            <div className="export-top">
                <header className="export-header">
                    <button
                        className="btn btn-ghost btn-icon"
                        onClick={handleBack}
                        disabled={isGenerating || isStartingOnServer}
                        title={step === 'selection' ? 'Back to Settings' : 'Back to Editor'}
                        data-testid="export-back-button"
                    >
                        <ArrowLeftIcon width="20" height="20" />
                    </button>
                    <h1>{step === 'selection' ? 'Select Pages to Export' : 'Export Album'}</h1>
                </header>
                {errorMessage && (
                    <div className="inline-error-banner export-error" role="alert" data-testid="export-error-banner">
                        <span className="inline-error-banner-text">{errorMessage}</span>
                        <div className="export-error-actions">
                            {hasServerFailed && (
                                <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    onClick={() => {
                                        setIsDeviceChosen(true);
                                        void handleGenerate();
                                    }}
                                    data-testid="export-on-device-instead"
                                >
                                    Export on this device
                                </button>
                            )}
                            <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => {
                                    setErrorMessage(null);
                                    if (!isGenerating && !isStartingOnServer && selectedIds.size > 0) {
                                        if (isOnServer) handleGenerateOnServer();
                                        else handleGenerate();
                                    }
                                }}
                            >
                                Retry
                            </button>
                            <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => setErrorMessage(null)}
                            >
                                Dismiss
                            </button>
                        </div>
                    </div>
                )}
            </div>

            <main className="export-main">
                {step === 'settings' ? (
                    <div className="export-card">
                        <div ref={exportListRef}>
                            <ServerExportList exports={serverExports.exports} onDelete={serverExports.remove} />
                        </div>
                        {canUseGoogle && (
                            <section className="export-section" data-testid="export-target">
                                <h2>Save To</h2>
                                <div className="radio-group">
                                    {[
                                        { isGoogle: false, title: 'A file', description: 'To download as ZIP or PDF' },
                                        { isGoogle: true, title: 'Google Photos', description: 'As a new album, for printing services' },
                                    ].map(({ isGoogle, title, description }) => (
                                        <label key={title} className={`radio-card ${isGoogleChosen === isGoogle ? 'active' : ''}`}>
                                            <input
                                                type="radio"
                                                name="exportTarget"
                                                checked={isGoogleChosen === isGoogle}
                                                onChange={() => {
                                                    setIsGoogleChosen(isGoogle);
                                                    // An album has single pictures.
                                                    if (isGoogle && isPdf) setFormat('jpeg');
                                                }}
                                            />
                                            <div className="radio-content">
                                                <span className="radio-title">{title}</span>
                                                <br />
                                                <span className="radio-desc">{description}</span>
                                            </div>
                                        </label>
                                    ))}
                                </div>
                            </section>
                        )}
                        {isForGoogle ? (
                        <section className="export-section">
                            <h2>Album in Google Photos</h2>
                            <div className="form-group">
                                <label htmlFor="googleTitle">Album Name</label>
                                <input
                                    id="googleTitle"
                                    type="text"
                                    value={googleTitle}
                                    maxLength={200}
                                    onChange={(e) => setGoogleTitle(e.target.value)}
                                    placeholder="Enter a name"
                                />
                                <p className="form-help">
                                    Saved in print quality ({APP_CONFIG.PPI} dots per inch). The server does it, so you can close the app.
                                    It uses some of your storage at Google.
                                </p>
                            </div>
                        </section>
                        ) : (
                        <section className="export-section">
                            <h2>Download Package</h2>
                            <div className="form-group">
                                <label htmlFor="outputName">{outputType} Filename</label>
                                <div className="input-with-suffix">
                                    <input
                                        id="outputName"
                                        type="text"
                                        value={outputName}
                                        onChange={(e) => setOutputName(e.target.value)}
                                        placeholder="Enter filename"
                                    />
                                    <span className="input-suffix">.{outputType.toLowerCase()}</span>
                                </div>
                            </div>
                        </section>
                        )}

                        {canUseServer && !isForGoogle && (
                            <section className="export-section" data-testid="export-place">
                                <h2>Where to Export</h2>
                                <div className="radio-group">
                                    {[
                                        { isDevice: false, title: 'On the server', description: 'Goes on when you close the app' },
                                        { isDevice: true, title: 'On this device', description: 'Needs the app to stay open' },
                                    ].map(({ isDevice, title, description }) => (
                                        <label key={title} className={`radio-card ${isDeviceChosen === isDevice ? 'active' : ''}`}>
                                            <input
                                                type="radio"
                                                name="exportPlace"
                                                checked={isDeviceChosen === isDevice}
                                                onChange={() => setIsDeviceChosen(isDevice)}
                                            />
                                            <div className="radio-content">
                                                <span className="radio-title">{title}</span>
                                                <br />
                                                <span className="radio-desc">{description}</span>
                                            </div>
                                        </label>
                                    ))}
                                </div>
                            </section>
                        )}

                        <hr className="divider" />

                        <section className="export-section">
                            <h2>Image Settings</h2>

                            <div className="form-group">
                                <label>Export Unit</label>
                                <div className="radio-group">
                                    <label className={`radio-card ${exportUnit === 'page' ? 'active' : ''}`}>
                                        <input
                                            type="radio"
                                            name="exportUnit"
                                            value="page"
                                            checked={exportUnit === 'page'}
                                            onChange={() => setExportUnit('page')}
                                        />
                                        <div className="radio-content">
                                            <span className="radio-title">Each Page</span>
                                            <br />
                                            <span className="radio-desc">{isPdf ? 'Each page is a page of the PDF' : (isForGoogle ? 'Each page is a picture. Most printing services need this.' : 'Split spreads into two separate files')}</span>
                                        </div>
                                    </label>
                                    <label className={`radio-card ${exportUnit === 'spread' ? 'active' : ''}`}>
                                        <input
                                            type="radio"
                                            name="exportUnit"
                                            value="spread"
                                            checked={exportUnit === 'spread'}
                                            onChange={() => setExportUnit('spread')}
                                        />
                                        <div className="radio-content">
                                            <span className="radio-title">Each Spread</span>
                                            <br />
                                            <span className="radio-desc">{isPdf ? 'Two facing pages are one wide page of the PDF' : 'Export each spread as one single image'}</span>
                                        </div>
                                    </label>
                                </div>
                            </div>

                            <div className="form-group">
                                <label>File Format</label>
                                <div className="segmented-control">
                                    <button
                                        className={`segment ${format === 'jpeg' ? 'active' : ''}`}
                                        onClick={() => setFormat('jpeg')}
                                    >
                                        JPEG
                                    </button>
                                    <button
                                        className={`segment ${format === 'png' ? 'active' : ''}`}
                                        onClick={() => setFormat('png')}
                                    >
                                        PNG
                                    </button>
                                    {!isForGoogle && (
                                        <button
                                            className={`segment ${isPdf ? 'active' : ''}`}
                                            onClick={() => setFormat('pdf')}
                                        >
                                            PDF
                                        </button>
                                    )}
                                </div>
                                {isForGoogle && (
                                    <p className="form-help">
                                        {format === 'png'
                                            ? 'Nothing is lost at all, but files are much larger, and some printing services don’t take them.'
                                            : 'At the highest quality, and the usual format for printing.'}
                                    </p>
                                )}
                                {isPdf && <p className="form-help">One file with all pages at their printed size, for reading, sharing or a print shop.</p>}
                            </div>

                            {format !== 'png' && !isForGoogle && (
                                <div className="form-group slide-fade-in" style={{ marginTop: '1.5rem', padding: '1.25rem', background: 'rgba(255,255,255,0.03)', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.05)' }}>
                                    <label htmlFor="quality" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                                        <span>{isPdf ? 'Image Quality' : 'JPEG Quality'}</span>
                                        <span style={{ color: 'var(--color-accent)', fontWeight: 600 }}>{quality}%</span>
                                    </label>
                                    <input
                                        id="quality"
                                        type="range"
                                        min="10"
                                        max="100"
                                        step="5"
                                        value={quality}
                                        onChange={(e) => setQuality(parseInt(e.target.value))}
                                        style={{ width: '100%', accentColor: 'var(--color-accent)' }}
                                    />
                                    <p className="form-help" style={{ marginTop: '0.5rem', fontSize: '0.8rem', opacity: 0.6 }}>
                                        Higher quality results in larger file sizes. 85% is recommended for best balance.
                                    </p>
                                </div>
                            )}

                            {!isPdf && !isForGoogle && (
                                <div className="form-group">
                                    <label htmlFor="filenameTemplate">Individual Filename Template</label>
                                    <TokenHighlightInput
                                        id="filenameTemplate"
                                        value={template}
                                        onChange={(val) => {
                                            setTemplate(val);
                                            setIsTemplateUserEdited(true);
                                        }}
                                        placeholder="{page}.jpeg"
                                    />
                                    <p className="form-help">
                                        Use <code>{"{spread}"}</code> for spread index and <code>{"{page}"}</code> for page index.
                                    </p>
                                </div>
                            )}
                        </section>

                        <footer className="export-footer">
                            <button className="btn btn-primary btn-lg btn-block" onClick={handleNext}>
                                Next
                            </button>
                        </footer>
                    </div>
                ) : (
                    <div className="export-full-view">
                        <ExportSelectionGrid
                            album={album}
                            exportUnit={exportUnit}
                            selectedIds={selectedIds}
                            onToggle={(id) => {
                                const next = new Set(selectedIds);
                                if (next.has(id)) next.delete(id);
                                else next.add(id);
                                setSelectedIds(next);
                            }}
                            onSelectAll={() => {
                                const allIds = new Set<string>();
                                album.spreads.forEach(spread => {
                                    if (exportUnit === 'page') {
                                        allIds.add(`${spread.id}:left`);
                                        allIds.add(`${spread.id}:right`);
                                    } else {
                                        allIds.add(spread.id);
                                    }
                                });
                                setSelectedIds(allIds);
                            }}
                            onSelectNone={() => setSelectedIds(new Set())}
                        />
                        <footer className="export-footer" style={{ maxWidth: '400px', alignSelf: 'center', width: '100%' }}>
                            <button
                                className="btn btn-primary btn-lg btn-block"
                                disabled={selectedIds.size === 0 || isGenerating || isStartingOnServer}
                                onClick={isOnServer ? handleGenerateOnServer : handleGenerate}
                            >
                                {isStartingOnServer ? (isForGoogle ? 'Starting…' : 'Starting on the server…') : isGenerating ? (
                                    progress >= 100 ? 'Export Complete!' : `Generating... ${progress}%`
                                ) : (
                                    isForGoogle ? `Save to Google Photos (${selectedIds.size})` : `Generate Export (${selectedIds.size})`
                                )}
                            </button>
                            {isGenerating && (
                                <div className="export-progress-bar" style={{ marginTop: '1rem', width: '100%', height: '4px', background: 'var(--color-bg-tertiary)', borderRadius: '2px', overflow: 'hidden' }}>
                                    <div style={{ width: `${progress}%`, height: '100%', background: 'var(--color-accent)', transition: 'width 0.3s ease-out' }} />
                                </div>
                            )}
                        </footer>
                    </div>
                )}
            </main>
        </div>
    );
};
