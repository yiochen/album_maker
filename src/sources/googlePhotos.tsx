import React from 'react';
import { SourceUserError } from './types';
import type { SourceImage, FetchImagesResult, FetchImagesOptions, InitializableSource, PickerSource } from './types';
import type { PoolImage } from '../types';
import { GooglePhotosIcon } from '../components/icons/GooglePhotosIcon';
import {
    connectServer, createServerSession, getImportPlace, importOnServer, isServerConnected, loadImportPlace,
} from '../services/sync/googleImport';
import type { PickerSession } from '../types/server';
import { THUMBNAIL_MAX_DIMENSION } from '../utils/assetSizes';
import { parseDurationMs } from '../utils/duration';
import type {
    GooglePhotosImportItem,
    GooglePhotosImportedAsset,
    GooglePhotosImportWorkerRequest,
    GooglePhotosImportWorkerResponse,
} from '../workers/googlePhotosImportTypes';

const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() ?? '';
const SCOPES = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
const GSI_SCRIPT_ID = 'google-gsi-script';
const GSI_INIT_TIMEOUT_MS = 5000;
const PICKER_API_BASE = 'https://photospicker.googleapis.com/v1';
const PICKER_POLL_TIMEOUT_MS = 2 * 60 * 1000;
const DEFAULT_POLL_INTERVAL_MS = 2000;
const MAX_MEDIA_ITEMS = 50;
const DEFAULT_TOKEN_LIFETIME_S = 3600;
/** Sign in again this long before the token runs out, so it lasts while photos are picked. */
const TOKEN_EXPIRY_MARGIN_MS = 5 * 60 * 1000;

declare const google: {
    accounts: {
        oauth2: {
            initCodeClient: (config: {
                client_id: string;
                scope: string;
                ux_mode: 'popup';
                callback: (response: CodeResponse) => void;
                error_callback: (error: PopupError) => void;
            }) => CodeClient;
            revoke: (token: string, callback: () => void) => void;
        };
    };
};

interface CodeResponse {
    code?: string;
    error?: string;
}

/** The sign-in window did not open, or was closed before finishing. */
interface PopupError {
    type: string;
}

interface CodeClient {
    callback: (response: CodeResponse) => void;
    requestCode: () => void;
}

interface TokenExchangeResponse {
    access_token?: string;
    /** Seconds. */
    expires_in?: number;
    error?: string;
    error_description?: string;
}

interface PickedMediaItem {
    id?: string;
    /** When it was taken. */
    createTime?: string;
    mediaFile?: {
        baseUrl?: string;
        filename?: string;
        mimeType?: string;
        mediaFileMetadata?: {
            width?: string;
            height?: string;
        };
    };
}

let accessToken: string | null = null;
let accessTokenExpiresAt = 0;
let onSignInPopupError: ((error: PopupError) => void) | null = null;
let codeClient: CodeClient | null = null;
/** `isOnServer`: the server imports what is picked. Otherwise this device does. */
let pendingPickerSession: { session: PickerSession; isOnServer: boolean } | null = null;

const wait = (ms: number): Promise<void> => new Promise(resolve => window.setTimeout(resolve, ms));

class GooglePhotosSource implements InitializableSource, PickerSource {
    readonly id = 'google-photos';
    readonly name = 'Google Photos';
    readonly icon = <GooglePhotosIcon width="20" height="20" />;
    readonly requiresAuth = true;

    private initialized = false;

    private buildSourceImage(asset: GooglePhotosImportedAsset): SourceImage {
        return {
            id: asset.sourceImageId,
            sourceId: this.id,
            filename: asset.filename,
            mimeType: asset.mimeType,
            width: asset.width,
            height: asset.height,
            createdAt: asset.createdAt,
            assetId: asset.assetId,
        };
    }

    private buildPoolImage(asset: GooglePhotosImportedAsset): PoolImage {
        return {
            id: crypto.randomUUID(),
            sourceId: this.id,
            sourceImageId: asset.sourceImageId,
            assetId: asset.assetId,
            filename: asset.filename,
            mimeType: asset.mimeType,
            width: asset.width,
            height: asset.height,
            thumbnailWidth: asset.thumbnailWidth,
            thumbnailHeight: asset.thumbnailHeight,
            createdAt: asset.createdAt,
        };
    }

    isAuthenticated(): boolean {
        const place = getImportPlace();
        if (place === 'unknown') return false;
        if (place === 'server') return isServerConnected();
        return accessToken !== null && Date.now() < accessTokenExpiresAt - TOKEN_EXPIRY_MARGIN_MS;
    }

    async initialize(): Promise<void> {
        if (this.initialized) return;
        if (!CLIENT_ID) {
            throw new Error('Missing VITE_GOOGLE_CLIENT_ID for Google Photos source');
        }

        return new Promise((resolve, reject) => {
            const timeoutIdRef: { current: number | undefined } = { current: undefined };

            const cleanup = (script: HTMLScriptElement, onLoad: () => void, onError: () => void): void => {
                script.removeEventListener('load', onLoad);
                script.removeEventListener('error', onError);
                if (timeoutIdRef.current !== undefined) {
                    window.clearTimeout(timeoutIdRef.current);
                }
            };

            const finishInitialization = (): void => {
                codeClient = google.accounts.oauth2.initCodeClient({
                    client_id: CLIENT_ID,
                    scope: SCOPES,
                    ux_mode: 'popup',
                    callback: () => { },
                    error_callback: (error) => onSignInPopupError?.(error),
                });
                this.initialized = true;
                resolve();
            };

            if (typeof google !== 'undefined' && google.accounts?.oauth2) {
                finishInitialization();
                return;
            }

            let script = document.getElementById(GSI_SCRIPT_ID) as HTMLScriptElement | null;
            if (!script) {
                script = document.createElement('script');
                script.id = GSI_SCRIPT_ID;
                script.src = 'https://accounts.google.com/gsi/client';
                script.async = true;
                script.defer = true;
                document.head.appendChild(script);
            }

            const onLoad = (): void => {
                cleanup(script!, onLoad, onError);
                finishInitialization();
            };

            const onError = (): void => {
                cleanup(script!, onLoad, onError);
                reject(new Error('Failed to load Google Identity Services'));
            };

            script.addEventListener('load', onLoad);
            script.addEventListener('error', onError);

            timeoutIdRef.current = window.setTimeout(() => {
                cleanup(script!, onLoad, onError);
                reject(new Error(`Google Identity Services load timed out after ${GSI_INIT_TIMEOUT_MS}ms`));
            }, GSI_INIT_TIMEOUT_MS);
        });
    }

    async connect(): Promise<void> {
        if (!this.initialized) {
            await this.initialize();
        }

        // Waiting comes only right after the app was opened. The browser may block the window then.
        const place = getImportPlace() === 'unknown' ? await loadImportPlace() : getImportPlace();
        if (place === 'server' && isServerConnected()) return;
        await this.authorize(place === 'server' ? connectServer : (code) => this.exchangeCode(code));
    }

    async openPicker(): Promise<void> {
        // Has to happen before anything asynchronous, or the browser blocks it. The address is
        // filled in once the session exists.
        const pickerWindow = window.open('about:blank', 'google-photos-picker', 'popup,width=1280,height=900');
        if (!pickerWindow) {
            throw new SourceUserError('Your browser blocked the Google Photos window. Allow pop-ups for this site and retry.');
        }

        try {
            const isOnServer = getImportPlace() === 'server';
            const session = isOnServer ? await createServerSession() : await this.createPickerSession();
            if (!session.id || !session.pickerUri) {
                throw new Error('Google Photos picker did not return a valid session');
            }
            pendingPickerSession = { session, isOnServer };
            pickerWindow.location.href = `${session.pickerUri}/autoclose`;
        } catch (error) {
            pickerWindow.close();
            pendingPickerSession = null;
            throw error;
        }
    }

    disconnect(): void {
        if (accessToken) {
            google.accounts.oauth2.revoke(accessToken, () => {
                accessToken = null;
            });
        }
        accessToken = null;
        pendingPickerSession = null;
    }

    async fetchImages(options?: FetchImagesOptions): Promise<FetchImagesResult> {
        if (!pendingPickerSession?.session.id) {
            throw new Error('No Google Photos picker session is active');
        }

        const { session, isOnServer } = pendingPickerSession;
        pendingPickerSession = null;
        if (isOnServer) {
            await importOnServer(session);
            // They are in the album already.
            return { images: [], hasMore: false };
        }
        if (!accessToken) {
            throw new Error('Not authenticated');
        }

        try {
            const completedSession = await this.waitForSelection(session);
            const pickedItems = await this.listPickedMediaItems(completedSession.id!);
            const images = await this.importPickedImages(pickedItems, options);

            return {
                images,
                hasMore: false,
            };
        } finally {
            await this.deletePickerSession(session.id);
        }
    }

    /** @param exchange Turns the code from Google's sign-in window into access. */
    private async authorize(exchange: (code: string) => Promise<void>): Promise<void> {
        if (!codeClient) {
            throw new Error('Code client not initialized');
        }

        await new Promise<void>((resolve, reject) => {
            onSignInPopupError = ({ type }) => {
                if (type === 'popup_failed_to_open') {
                    reject(new SourceUserError('Your browser blocked the Google sign-in window. Allow pop-ups for this site and retry.'));
                } else if (type === 'popup_closed') {
                    reject(new SourceUserError('Google sign-in was closed before it finished.'));
                } else {
                    reject(new Error(`Google sign-in failed: ${type}`));
                }
            };
            codeClient!.callback = async (response: CodeResponse) => {
                if (response.error) {
                    reject(new Error(response.error));
                    return;
                }

                const code = response.code?.trim();
                if (!code) {
                    reject(new Error('Missing authorization code'));
                    return;
                }

                try {
                    await exchange(code);
                    resolve();
                } catch (error) {
                    reject(error instanceof Error ? error : new Error('Token exchange failed'));
                }
            };

            codeClient!.requestCode();
        });
    }

    private async exchangeCode(code: string): Promise<void> {
        const response = await fetch('/.netlify/functions/auth', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'XMLHttpRequest',
            },
            body: JSON.stringify({ code }),
        });

        const tokenData = await response.json() as TokenExchangeResponse;
        if (!response.ok) {
            throw new Error(tokenData.error_description ?? tokenData.error ?? `Auth exchange failed: ${response.status}`);
        }
        if (!tokenData.access_token) throw new Error('Token exchange did not return an access token');

        accessToken = tokenData.access_token;
        accessTokenExpiresAt = Date.now() + (tokenData.expires_in ?? DEFAULT_TOKEN_LIFETIME_S) * 1000;
    }

    private async createPickerSession(): Promise<PickerSession> {
        const response = await fetch(`${PICKER_API_BASE}/sessions`, {
            method: 'POST',
            headers: this.getApiHeaders(),
            body: JSON.stringify({}),
        });

        if (response.status === 401) {
            accessToken = null;
            throw new SourceUserError('Your Google sign-in has expired. Retry to sign in again.');
        }
        if (!response.ok) {
            throw new Error(`Failed to create Google Photos picker session: ${response.status}`);
        }

        return await response.json() as PickerSession;
    }

    private async waitForSelection(initialSession: PickerSession): Promise<PickerSession> {
        const timeoutMs = parseDurationMs(initialSession.pollingConfig?.timeoutIn) ?? PICKER_POLL_TIMEOUT_MS;
        const pollIntervalMs = parseDurationMs(initialSession.pollingConfig?.pollInterval) ?? DEFAULT_POLL_INTERVAL_MS;
        const deadline = Date.now() + timeoutMs;
        let session = initialSession;

        while (Date.now() < deadline) {
            if (session.mediaItemsSet) {
                return session;
            }

            await wait(pollIntervalMs);
            session = await this.getPickerSession(initialSession.id!);
        }

        throw new Error('Google Photos picker timed out before any images were selected');
    }

    private async getPickerSession(sessionId: string): Promise<PickerSession> {
        const response = await fetch(`${PICKER_API_BASE}/sessions/${sessionId}`, {
            headers: this.getApiHeaders(),
        });

        if (!response.ok) {
            throw new Error(`Failed to read Google Photos picker session: ${response.status}`);
        }

        return await response.json() as PickerSession;
    }

    private async listPickedMediaItems(sessionId: string): Promise<PickedMediaItem[]> {
        const items: PickedMediaItem[] = [];
        let pageToken: string | undefined;

        do {
            const params = new URLSearchParams({
                sessionId,
                pageSize: String(MAX_MEDIA_ITEMS),
            });
            if (pageToken) {
                params.set('pageToken', pageToken);
            }

            const response = await fetch(`${PICKER_API_BASE}/mediaItems?${params.toString()}`, {
                headers: this.getApiHeaders(),
            });

            if (!response.ok) {
                throw new Error(`Failed to list selected Google Photos items: ${response.status}`);
            }

            const data = await response.json() as {
                mediaItems?: PickedMediaItem[];
                nextPageToken?: string;
            };

            items.push(...(data.mediaItems ?? []));
            pageToken = data.nextPageToken;
        } while (pageToken);

        return items;
    }

    private async importPickedImages(
        items: PickedMediaItem[],
        options?: FetchImagesOptions,
    ): Promise<SourceImage[]> {
        if (!accessToken) {
            throw new Error('Not authenticated');
        }

        const workerItems: GooglePhotosImportItem[] = items.flatMap((item) => {
            const mediaFile = item.mediaFile;
            const baseUrl = mediaFile?.baseUrl;
            if (!item.id || !mediaFile || !baseUrl || !mediaFile.filename || !mediaFile.mimeType) {
                return [];
            }
            const isVideo = mediaFile.mimeType.startsWith('video/');
            if (!isVideo && !mediaFile.mimeType.startsWith('image/')) {
                return [];
            }

            return [{
                sourceImageId: item.id,
                filename: mediaFile.filename,
                mimeType: mediaFile.mimeType,
                baseUrl,
                isVideo,
                width: mediaFile.mediaFileMetadata?.width
                    ? Number.parseInt(mediaFile.mediaFileMetadata.width, 10)
                    : undefined,
                height: mediaFile.mediaFileMetadata?.height
                    ? Number.parseInt(mediaFile.mediaFileMetadata.height, 10)
                    : undefined,
                createdAt: Date.parse(item.createTime ?? '') || undefined,
            } satisfies GooglePhotosImportItem];
        });

        if (workerItems.length === 0) {
            return [];
        }

        const worker = new Worker(new URL('../workers/googlePhotosImportWorker.ts', import.meta.url), {
            type: 'module',
        });

        const request: GooglePhotosImportWorkerRequest = {
            accessToken,
            items: workerItems,
            thumbnailMaxWidth: options?.thumbnailMaxWidth ?? THUMBNAIL_MAX_DIMENSION,
            thumbnailMaxHeight: options?.thumbnailMaxHeight ?? THUMBNAIL_MAX_DIMENSION,
        };

        try {
            const response = await new Promise<GooglePhotosImportWorkerResponse>((resolve, reject) => {
                worker.onmessage = (event: MessageEvent<GooglePhotosImportWorkerResponse>) => {
                    if (event.data.event === 'progress' && event.data.asset) {
                        options?.onProgress?.([this.buildPoolImage(event.data.asset)]);
                        return;
                    }

                    resolve(event.data);
                };
                worker.onerror = () => {
                    reject(new Error('Google Photos import worker failed'));
                };
                worker.postMessage(request);
            });

            if (response.event === 'error' || response.error) {
                throw new Error(response.error);
            }

            return (response.imported ?? []).map((asset) => this.buildSourceImage(asset));
        } finally {
            worker.terminate();
        }
    }

    private async deletePickerSession(sessionId: string | undefined): Promise<void> {
        if (!sessionId) {
            return;
        }

        await fetch(`${PICKER_API_BASE}/sessions/${sessionId}`, {
            method: 'DELETE',
            headers: this.getApiHeaders(),
        }).catch(() => undefined);
    }

    private getApiHeaders(): Record<string, string> {
        if (!accessToken) {
            throw new Error('Not authenticated');
        }

        return {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        };
    }
}

export const googlePhotosSource = new GooglePhotosSource();
