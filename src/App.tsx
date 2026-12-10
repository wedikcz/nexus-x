import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { NexusProvider } from './context/NexusContext.tsx';
import { StudioShell } from './components/StudioShell.tsx';
import { WorkspacePage } from './pages/WorkspacePage.tsx';
import { MissionPage } from './pages/MissionPage.tsx';
import { BoardroomPage } from './pages/BoardroomPage.tsx';
import { ResearchPage } from './pages/ResearchPage.tsx';
import { StudioPage } from './pages/StudioPage.tsx';
import { AgentsPage } from './pages/AgentsPage.tsx';
import { LibraryPage } from './pages/LibraryPage.tsx';
import { DocsPage } from './pages/DocsPage.tsx';
import { AiOpsPage } from './pages/AiOpsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';

export default function App() {
  return (
    <BrowserRouter>
      <NexusProvider>
        <StudioShell>
          <Routes>
            <Route path="/" element={<WorkspacePage />} />
            <Route path="/mise" element={<MissionPage />} />
            <Route path="/boardroom" element={<BoardroomPage />} />
            <Route path="/vyzkum" element={<ResearchPage />} />
            <Route path="/studio" element={<StudioPage />} />
            <Route path="/aiops" element={<AiOpsPage />} />
            <Route path="/agenti" element={<AgentsPage />} />
            <Route path="/knihovna" element={<LibraryPage />} />
            <Route path="/dokumentace" element={<DocsPage />} />
            <Route path="/nastaveni" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </StudioShell>
      </NexusProvider>
    </BrowserRouter>
  );
}
