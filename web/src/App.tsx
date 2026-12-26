import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { ToastProvider } from './components/ui/Toast';
import { CraftDockLogo } from './components/illustrations/CraftDockLogo';
import { AuthPage } from './pages/AuthPage';
import { FleetPage } from './pages/FleetPage';
import { JoinPage } from './pages/JoinPage';
import { ServerWorkspacePage } from './pages/ServerWorkspacePage';
import { SettingsPage } from './pages/SettingsPage';

function LoadingSplash() {
  return (
    <div className="min-h-screen bg-canvas cd-grid-backdrop flex flex-col items-center justify-center gap-6">
      <CraftDockLogo size={52} subtitle="Initializing Command" />
      <div className="h-1.5 w-48 overflow-hidden rounded-full bg-well border border-border/35">
        <div className="h-full w-1/2 rounded-full bg-accent animate-pulse" />
      </div>
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingSplash />;
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <LoadingSplash />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== 'admin') return <Navigate to="/" replace />;
  return <>{children}</>;
}

function PublicOnlyAuthRoute() {
  const { user, loading } = useAuth();
  if (loading) return <LoadingSplash />;
  if (user) return <Navigate to="/" replace />;
  return <AuthPage />;
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            {/* Public zero-login friend join page */}
            <Route path="/join/:id" element={<JoinPage />} />

            {/* Auth gate */}
            <Route path="/login" element={<PublicOnlyAuthRoute />} />

            {/* Protected dashboard routes */}
            <Route
              path="/"
              element={
                <ProtectedRoute>
                  <FleetPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/servers/:id"
              element={
                <ProtectedRoute>
                  <ServerWorkspacePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <AdminRoute>
                  <SettingsPage />
                </AdminRoute>
              }
            />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;
