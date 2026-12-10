import { useCallback, useEffect, useState } from 'react';
import { AuthProvider } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginPage, RegisterPage } from './components/AuthViews';
import { AdminPortal } from './components/AdminPortal';
import { TeacherPortal } from './components/TeacherPortal';
import { StudentPortal } from './components/StudentPortal';
import { AiTutorPage } from './components/AiTutorPage';
import { DeepResearchPage } from './components/DeepResearchPage';

function resolveInitialRoute(): { pathname: string; search: string } {
  const hash = window.location.hash || '';
  if (hash.startsWith('#/')) {
    const hashUrl = new URL(hash.slice(1), window.location.origin);
    return { pathname: hashUrl.pathname, search: hashUrl.search };
  }
  const params = new URLSearchParams(window.location.search);
  const portalParam = params.get('portal');
  if (portalParam === 'admin' || portalParam === 'admin-portal') {
    return { pathname: '/admin-portal', search: window.location.search };
  }
  if (portalParam === 'teacher') {
    return { pathname: '/teacher', search: window.location.search };
  }
  if (portalParam === 'student') {
    return { pathname: '/student', search: window.location.search };
  }
  if (portalParam === 'register') {
    return { pathname: '/register', search: window.location.search };
  }
  return {
    pathname: window.location.pathname || '/',
    search: window.location.search || '',
  };
}

function AppRouter() {
  const [route, setRoute] = useState<{ pathname: string; search: string }>(resolveInitialRoute);

  useEffect(() => {
    const onPopState = () => {
      setRoute(resolveInitialRoute());
    };
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('hashchange', onPopState);
    };
  }, []);

  const navigate = useCallback((nextPath: string) => {
    const targetUrl = new URL(nextPath, window.location.origin);
    const currentFull = `${window.location.pathname}${window.location.search}`;
    const nextFull = `${targetUrl.pathname}${targetUrl.search}`;
    if (nextFull !== currentFull) {
      window.history.pushState({}, '', nextFull);
      setRoute({ pathname: targetUrl.pathname, search: targetUrl.search });
      window.scrollTo({ top: 0 });
    }
  }, []);

  if (route.pathname === '/register') {
    const roleParam = new URLSearchParams(route.search).get('role');
    return <RegisterPage key={roleParam || 'student'} initialRole={roleParam === 'teacher' ? 'teacher' : 'student'} onNavigate={navigate} />;
  }
  if (route.pathname === '/admin-portal') {
    return <AdminPortal onNavigate={navigate} />;
  }
  if (route.pathname === '/teacher') {
    return <TeacherPortal onNavigate={navigate} />;
  }
  if (route.pathname === '/student') {
    return <StudentPortal onNavigate={navigate} />;
  }
  if (route.pathname === '/ai-tutor') {
    return <AiTutorPage onNavigate={navigate} />;
  }
  if (route.pathname === '/research') {
    return <DeepResearchPage onNavigate={navigate} />;
  }

  return <LoginPage onNavigate={navigate} />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </ErrorBoundary>
  );
}
