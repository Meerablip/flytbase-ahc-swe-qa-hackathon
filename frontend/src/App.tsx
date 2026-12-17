import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { OperatorGate } from './components/OperatorGate';
import { CockpitPage } from './pages/CockpitPage';
import { IncidentPage } from './pages/IncidentPage';
import { JoinPage } from './pages/JoinPage';
import { ReviewListPage } from './pages/ReviewListPage';
import { ReviewPage } from './pages/ReviewPage';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/"
          element={
            <OperatorGate>
              <CockpitPage />
            </OperatorGate>
          }
        />
        <Route path="/join/:inviteToken" element={<JoinPage />} />
        <Route path="/incident/:incidentId" element={<IncidentPage />} />
        <Route
          path="/review"
          element={
            <OperatorGate>
              <ReviewListPage />
            </OperatorGate>
          }
        />
        <Route
          path="/review/:incidentId"
          element={
            <OperatorGate>
              <ReviewPage />
            </OperatorGate>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
