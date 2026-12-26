import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { LoadingScreen } from './components/LoadingScreen';
import { LocalUploadDialog } from './components/LocalUploadDialog';
import { SyncNotice } from './components/SyncNotice';
import { AlbumEditor } from './components/AlbumEditor';
import { ExportPage } from './components/ExportPage';
import { SpeedTestPage } from './components/SpeedTestPage';
import { MobileApp } from './mobile/MobileApp';
import { StoryboardPage } from './mobile/storyboard/StoryboardPage';
import { SpreadPage } from './mobile/spread/SpreadPage';
import { useAppInitialization } from './hooks/useAppInitialization';
import { useAlbumSync } from './hooks/useAlbumSync';
import { useIsMobileLayout } from './hooks/useLayoutMode';
import './index.css';

const App: React.FC = () => {
  const { isLoading } = useAppInitialization();
  const isMobile = useIsMobileLayout();
  useAlbumSync(isLoading);

  if (isLoading) {
    return <LoadingScreen />;
  }

  return (
    <BrowserRouter>
      <Routes>
        {/* Every route needs a matching rewrite in netlify.toml, or reloading it returns a 404. */}
        <Route path="/edit" element={isMobile ? <Navigate to="/m" replace /> : <AlbumEditor />} />
        <Route path="/m" element={isMobile ? <MobileApp /> : <Navigate to="/edit" replace />}>
          <Route index element={<StoryboardPage />} />
          <Route path="spread/:spreadId" element={<SpreadPage />} />
        </Route>
        <Route path="/export" element={<ExportPage />} />
        <Route path="/speed-test" element={<SpeedTestPage />} />
        <Route path="/" element={<Navigate to="/edit" replace />} />
      </Routes>
      <LocalUploadDialog />
      <SyncNotice />
    </BrowserRouter>
  );
};

export default App;
