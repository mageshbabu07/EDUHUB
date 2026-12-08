import { useCallback, useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { LoginPage, RegisterPage } from './components/AuthViews';
import { AdminPortal } from './components/AdminPortal';
import { TeacherPortal } from './components/TeacherPortal';
import { StudentPortal } from './components/StudentPortal';
import { AiTutorPage } from './components/AiTutorPage';
import { DeepResearchPage } from './components/DeepResearchPage';

function AppRouter() {
  const { firebaseUser, effectiveRole } = useAuth();
  const [pathname, setPathname] = useState<string>(() => window.location.pathname || '/');

  useEffect(() => {
    const onPopState = () => {
      setPathname(window.location.pathname || '/');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextPath: string) => {
    if (nextPath !== window.location.pathname) {
      window.history.pushState({}, '', nextPath);
      setPathname(nextPath);
      window.scrollTo({ top: 0 });
    }
  }, []);

  const dashboardPath =
    effectiveRole === 'super_admin' || effectiveRole === 'college_admin'
      ? '/admin-portal'
      : effectiveRole === 'teacher'
        ? '/teacher'
        : effectiveRole === 'student'
          ? '/student'
          : '/register';

  if (pathname === '/login') {
    return <LoginPage onNavigate={navigate} />;
  }
  if (pathname === '/register') {
    return <RegisterPage onNavigate={navigate} />;
  }
  if (pathname === '/admin-portal') {
    return <AdminPortal onNavigate={navigate} />;
  }
  if (pathname === '/teacher') {
    return <TeacherPortal onNavigate={navigate} />;
  }
  if (pathname === '/student') {
    return <StudentPortal onNavigate={navigate} />;
  }
  if (pathname === '/ai-tutor') {
    return <AiTutorPage onNavigate={navigate} />;
  }
  if (pathname === '/research') {
    return <DeepResearchPage onNavigate={navigate} />;
  }

  return (
    <LandingPage
      onNavigate={navigate}
      isAuthenticated={Boolean(firebaseUser)}
      dashboardPath={dashboardPath}
    />
  );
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
