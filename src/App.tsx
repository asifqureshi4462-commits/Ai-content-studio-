import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { AuthGate } from './components/AuthGate.tsx';
import { GlobalSearchModal } from './components/GlobalSearchModal.tsx';
import { Layout } from './components/Layout.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { OnboardingFlow } from './components/OnboardingFlow.tsx';
import { SplashScreen } from './components/SplashScreen.tsx';
import { apiFetch, setAuthToken } from './lib/api.ts';
import type { AuthStatus, AuthUser, NavSection, ToastMessage } from './types.ts';
import { AiProvidersView } from './views/AiProvidersView.tsx';
import { AnalyticsView } from './views/AnalyticsView.tsx';
import { CalendarView } from './views/CalendarView.tsx';
import { CompetitorsView } from './views/CompetitorsView.tsx';
import { DashboardView } from './views/DashboardView.tsx';
import { NotificationsView } from './views/NotificationsView.tsx';
import { ProblemsView } from './views/ProblemsView.tsx';
import { PublishingQueueView } from './views/PublishingQueueView.tsx';
import { SeoStudioView } from './views/SeoStudioView.tsx';
import { SettingsView } from './views/SettingsView.tsx';
import { ThumbnailStudioView } from './views/ThumbnailStudioView.tsx';
import { TopicsView } from './views/TopicsView.tsx';
import { VideoStudioView } from './views/VideoStudioView.tsx';

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [showOnboarding, setShowOnboarding] = useState(() => {
    try {
      return localStorage.getItem('studio_onboarding_done') !== '1';
    } catch {
      return false;
    }
  });
  const [darkMode, setDarkMode] = useState(() => {
    try {
      const saved = localStorage.getItem('studio_theme');
      return saved ? saved === 'dark' : true;
    } catch {
      return true;
    }
  });

  const [authLoading, setAuthLoading] = useState(true);
  const [authStatus, setAuthStatus] = useState<AuthStatus>({
    ownerClaimed: false,
    envPasscodeConfigured: false,
    registrationOpen: true,
    twoFactorRequired: false,
  });
  const [user, setUser] = useState<AuthUser | null>(null);

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [selectedProjectId, setSelectedProjectId] = useState<number | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('studio_theme', darkMode ? 'dark' : 'light');
    } catch {}
  }, [darkMode]);

  const notify = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5200);
  }, []);

  const refreshUnreadNotifications = useCallback(async () => {
    try {
      const res = await apiFetch<{ notifications: any[] }>('/notifications');
      const unread = (res.notifications || []).filter((n) => !n.is_read).length;
      setUnreadNotifications(unread);
    } catch {
      // Ignore silent background count failure
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    async function initAuth() {
      try {
        const status = await apiFetch<AuthStatus>('/auth/status');
        if (!mounted) return;
        setAuthStatus(status);

        // Check existing HttpOnly cookie session
        try {
          const me = await apiFetch<{ user: AuthUser }>('/auth/me');
          if (!mounted) return;
          setUser(me.user);
        } catch {
          // Not authenticated yet
        }
      } catch (err) {
        if (mounted) {
          notify('error', err instanceof Error ? err.message : 'Unable to reach studio API');
        }
      } finally {
        if (mounted) setAuthLoading(false);
      }
    }
    void initAuth();
    return () => {
      mounted = false;
    };
  }, [notify]);

  useEffect(() => {
    if (!user) return;
    void refreshUnreadNotifications();

    // Check if returning from OAuth callback (?connected=youtube|instagram|facebook)
    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    if (connected) {
      notify('success', `Connected official ${connected} account.`);
      setActiveSection('settings');
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [user, refreshUnreadNotifications, notify]);

  const handleFinishOnboarding = () => {
    setShowOnboarding(false);
    try {
      localStorage.setItem('studio_onboarding_done', '1');
    } catch {}
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch {}
    setAuthToken(null);
    setUser(null);
    setActiveSection('dashboard');
    try {
      const status = await apiFetch<AuthStatus>('/auth/status');
      setAuthStatus(status);
    } catch {}
  };

  const renderSection = () => {
    if (!user) return null;
    switch (activeSection) {
      case 'dashboard':
        return <DashboardView onNavigate={setActiveSection} onNotify={notify} />;
      case 'analytics':
        return <AnalyticsView onNotify={notify} />;
      case 'problems':
        return <ProblemsView onNotify={notify} />;
      case 'topics':
        return <TopicsView onNotify={notify} />;
      case 'video-studio':
        return (
          <VideoStudioView
            onNotify={notify}
            selectedProjectId={selectedProjectId}
            onSelectProject={setSelectedProjectId}
          />
        );
      case 'seo-studio':
        return (
          <SeoStudioView
            onNotify={notify}
            selectedProjectId={selectedProjectId}
            onSelectProject={setSelectedProjectId}
          />
        );
      case 'thumbnail-studio':
        return (
          <ThumbnailStudioView
            onNotify={notify}
            selectedProjectId={selectedProjectId}
            onSelectProject={setSelectedProjectId}
          />
        );
      case 'calendar':
        return (
          <CalendarView
            onNotify={notify}
            onApproved={() => setActiveSection('publishing')}
          />
        );
      case 'publishing':
        return <PublishingQueueView onNavigate={setActiveSection} onNotify={notify} />;
      case 'competitors':
        return <CompetitorsView onNotify={notify} />;
      case 'notifications':
        return (
          <NotificationsView
            onNotify={notify}
            onUnreadCountChange={setUnreadNotifications}
          />
        );
      case 'ai-providers':
        return <AiProvidersView onNotify={notify} />;
      case 'settings':
        return (
          <SettingsView
            user={user}
            onUserUpdated={setUser}
            onNotify={notify}
          />
        );
      default:
        return <DashboardView onNavigate={setActiveSection} onNotify={notify} />;
    }
  };

  return (
    <>
      {showSplash && <SplashScreen onComplete={() => setShowSplash(false)} />}

      {!showSplash && showOnboarding && !user && (
        <OnboardingFlow onFinish={handleFinishOnboarding} />
      )}

      {!showSplash && !showOnboarding && authLoading && (
        <div className="min-h-screen bg-[#090D16] flex items-center justify-center text-slate-400 text-sm">
          Loading AI Creator Growth Studio...
        </div>
      )}

      {!showSplash && !showOnboarding && !authLoading && !user && (
        <AuthGate
          status={authStatus}
          onAuthenticated={(u) => setUser(u)}
          onShowOnboarding={() => setShowOnboarding(true)}
        />
      )}

      {!showSplash && user && (
        <>
          <Layout
            activeSection={activeSection}
            onSelectSection={setActiveSection}
            user={user}
            darkMode={darkMode}
            onToggleTheme={() => setDarkMode((d) => !d)}
            onLogout={handleLogout}
            onOpenSearch={() => setSearchOpen(true)}
            unreadNotifications={unreadNotifications}
          >
            {renderSection()}
          </Layout>
          <GlobalSearchModal
            open={searchOpen}
            onClose={() => setSearchOpen(false)}
            onNavigate={(section, projectId) => {
              if (projectId) setSelectedProjectId(projectId);
              setActiveSection(section);
            }}
          />
        </>
      )}

      <OfflineIndicator />

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-5 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100%-2rem)] sm:w-auto"
        >
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs shadow-xl backdrop-blur-md ${
                t.type === 'error'
                  ? 'border-red-500/40 bg-red-950/90 text-red-100'
                  : t.type === 'success'
                    ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-100'
                    : 'border-slate-700 bg-slate-900/95 text-slate-100'
              }`}
            >
              {t.type === 'error' ? (
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              ) : t.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
              )}
              <span className="flex-1 leading-relaxed">{t.text}</span>
              <button
                type="button"
                aria-label="Dismiss alert"
                onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
                className="text-slate-400 hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
