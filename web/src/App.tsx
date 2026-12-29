import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { Layout } from './components/Layout';
import { Spinner } from './components/ui';
import { api, setUnauthorizedHandler } from './lib/api';
import { AppProvider, useApp, useCurrentTree } from './lib/context';
import { keys, useMe } from './lib/queries';
import { ArchivePage } from './pages/ArchivePage';
import { FacesPage } from './pages/FacesPage';
import { FileViewerPage } from './pages/FileViewerPage';
import { LoginPage, SetupPage } from './pages/LoginPage';
import { PeoplePage } from './pages/PeoplePage';
import { PersonPage } from './pages/PersonPage';
import { SettingsPage } from './pages/SettingsPage';
import { TreePage } from './pages/TreePage';
import { WelcomePage } from './pages/WelcomePage';

export function App() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const setup = useQuery({
    queryKey: ['setup'],
    queryFn: () => api.get<{ needsSetup: boolean }>('/api/setup'),
    enabled: me.data === null,
  });

  useEffect(() => {
    setUnauthorizedHandler(() => {
      qc.setQueryData(keys.me, null);
    });
  }, [qc]);

  useEffect(() => {
    if (me.data === null && setup.data && !['/login', '/setup'].includes(location.pathname)) {
      navigate(setup.data.needsSetup ? '/setup' : `/login?next=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
    }
  }, [me.data, setup.data, location.pathname, location.search, navigate]);

  if (me.isLoading || (me.data === null && setup.isLoading)) return <Spinner className="h-dvh" />;

  if (!me.data) {
    return (
      <Routes>
        <Route path="/setup" element={<SetupPage />} />
        <Route path="*" element={<LoginPage />} />
      </Routes>
    );
  }

  return (
    <AppProvider me={me.data}>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<HomeRedirect />} />
          <Route path="/t/:treeId" element={<TreePage />} />
          <Route path="/t/:treeId/people" element={<PeoplePage />} />
          <Route path="/t/:treeId/person/:pid" element={<PersonPage />} />
          <Route path="/archive" element={<ArchivePage />} />
          <Route path="/archive/file" element={<FileViewerPage />} />
          <Route path="/faces" element={<FacesPage />} />
          <Route path="/settings/*" element={<SettingsPage />} />
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route path="/setup" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </AppProvider>
  );
}

function HomeRedirect() {
  const { treesLoading } = useApp();
  const tree = useCurrentTree();
  if (treesLoading) return <Spinner className="h-full" />;
  if (!tree) return <WelcomePage />;
  return <Navigate to={`/t/${tree.id}`} replace />;
}
