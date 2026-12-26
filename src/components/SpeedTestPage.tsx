import React, { useEffect, useRef, useState } from 'react';
import { canStoreAssets } from '../services/sync/assetApi';
import { createServerSession } from '../services/sync/googleImport';
import {
    loadFromGoogle, loadLikeToday, loadThroughServer, waitForPick, type SpeedResult,
} from '../services/sync/googleSpeedTest';
import { useAccount, useSyncStore } from '../states/syncStore';

type Way = 'google' | 'server' | 'today';

const WAYS: { id: Way; title: string }[] = [
    { id: 'google', title: '1. Straight from Google' },
    { id: 'server', title: '2. Small photos through our server' },
    { id: 'today', title: '3. The import of today' },
];

const seconds = (ms: number | null) => (ms === null ? '–' : `${(ms / 1000).toFixed(1)} s`);

const ResultView: React.FC<{ result: SpeedResult }> = ({ result }) => (
    <>
        <div>First photo: <b>{seconds(result.firstMs)}</b></div>
        <div>Half of them: <b>{seconds(result.halfMs)}</b></div>
        <div>All finished: <b>{seconds(result.allMs)}</b></div>
        <div data-testid="speed-loaded">Loaded: {result.loadedCount} of {result.totalCount}</div>
        {result.loadedCount > 0 && <div>About {result.averageKb} KB each. The first is {result.sample}</div>}
        {result.errors.map((error) => <div key={error} style={{ color: '#b00020' }}>Problem: {error}</div>)}
    </>
);

/** Only for the speed test on a deploy preview. It has no link in the app. */
export const SpeedTestPage: React.FC = () => {
    const account = useAccount();
    const access = useSyncStore((state) => state.googlePhotos);
    const [message, setMessage] = useState('');
    const [isRunning, setIsRunning] = useState(false);
    const [results, setResults] = useState<Partial<Record<Way, SpeedResult>>>({});
    const [previews, setPreviews] = useState<string[]>([]);
    const urls = useRef<string[]>([]);

    useEffect(() => {
        if (account) canStoreAssets().catch((error) => setMessage(`The server can't be reached: ${error.message}`));
    }, [account]);
    useEffect(() => () => urls.current.forEach((url) => URL.revokeObjectURL(url)), []);

    const start = async () => {
        // Has to happen before anything asynchronous, or the browser blocks it.
        const picker = window.open('about:blank', 'google-photos-picker', 'popup,width=1280,height=900');
        if (!picker) {
            setMessage('The browser blocked the Google Photos window. Allow pop-ups and try again.');
            return;
        }
        setIsRunning(true);
        setResults({});
        urls.current.forEach((url) => URL.revokeObjectURL(url));
        urls.current = [];
        setPreviews([]);
        try {
            const session = await createServerSession();
            if (!session.id || !session.pickerUri) throw new Error('Google gave no picker');
            picker.location.href = `${session.pickerUri}/autoclose`;
            setMessage('Pick about 20 photos in Google Photos, then come back here.');
            const picked = await waitForPick(session.id);

            const show = (photo: Blob) => {
                urls.current = [...urls.current, URL.createObjectURL(photo)];
                setPreviews(urls.current);
            };
            const run = async (way: Way, load: () => Promise<SpeedResult>) => {
                setMessage(`Running test ${WAYS.findIndex(({ id }) => id === way) + 1} of 3. Keep this page open.`);
                const result = await load();
                setResults((current) => ({ ...current, [way]: result }));
            };
            // One after the other, so that they don't share the connection. The import comes last,
            // because it ends the picker session.
            await run('google', () => loadFromGoogle(picked, show));
            await run('server', () => loadThroughServer(picked, () => { }));
            await run('today', () => loadLikeToday(session.id!, picked, () => { }));
            setMessage('Done. Please send a screenshot of this page.');
        } catch (error) {
            picker.close();
            setMessage(`It stopped: ${error instanceof Error ? error.message : error}`);
        } finally {
            setIsRunning(false);
        }
    };

    const isReady = access === 'connected';
    const hint = !account ? 'Please sign in first: open the app, sign in, then come back to this page.'
        : access === null ? 'Checking the access to Google Photos…'
        : !isReady ? 'Google Photos is not connected for this account. Connect it on the test site first, then reload this page.'
        : 'Pick photos that you have not imported on the test site before, or test 3 looks faster than it is.';

    return (
        <main style={{ position: 'fixed', inset: 0, overflowY: 'auto', padding: 16, background: '#fff', color: '#222', lineHeight: 1.5 }}>
            <h1 style={{ fontSize: 22 }}>Google Photos speed test</h1>
            <p>{hint}</p>
            {!account && <p><a href="/">Open the app</a></p>}
            <button
                type="button" onClick={() => void start()} disabled={!isReady || isRunning}
                style={{ padding: '12px 20px', fontSize: 16 }} data-testid="speed-start"
            >
                Pick photos and start
            </button>
            <p role="status" data-testid="speed-message"><b>{message}</b></p>
            {WAYS.map(({ id, title }) => (
                <section key={id} style={{ marginBottom: 16 }} data-testid={`speed-${id}`}>
                    <h2 style={{ fontSize: 17, margin: 0 }}>{title}</h2>
                    {results[id] ? <ResultView result={results[id]} /> : <div>Not run yet</div>}
                </section>
            ))}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {previews.map((url) => <img key={url} src={url} alt="" style={{ width: 72, height: 72, objectFit: 'cover' }} />)}
            </div>
        </main>
    );
};
