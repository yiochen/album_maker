import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { registerServiceWorker } from './registerSW'
import { registerPageFonts } from './utils/fontLoader'
import { isSharePath } from './utils/shareLink'

// People who open a shared album don't need the editor, and it must not start for them: it would
// create an album of their own and store it on their device.
const isShared = isSharePath(window.location.pathname);
const App = lazy(() => import('./App'));
const SharePage = lazy(() => import('./share/SharePage'));

if (!isShared) registerServiceWorker();
registerPageFonts();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>{isShared ? <SharePage /> : <App />}</Suspense>
  </StrictMode>,
)
