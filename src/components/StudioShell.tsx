import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Menu, Plus, Search, X } from 'lucide-react';
import { formatCzk, t } from '../shared/i18n.ts';
import { useNexus } from '../context/NexusContext.tsx';
import { ArtifactDialog } from './ArtifactDialog.tsx';
import { CommandPalette, NAV_ITEMS } from './CommandPalette.tsx';

export function StudioShell({
  children,
  rightPanel,
}: {
  children: React.ReactNode;
  rightPanel?: React.ReactNode;
}) {
  const {
    locale,
    role,
    tasks,
    budget,
    setCommandOpen,
    selectedArtifact,
    setSelectedArtifact,
    apiFetch,
    refreshGlobal,
  } = useNexus();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();

  const currentNav = NAV_ITEMS.find((n) => n.path === location.pathname) ?? NAV_ITEMS[0];
  const currentTitle = locale === 'cs' ? currentNav.labelCs : currentNav.labelEn;

  const handleQuickNewTask = async () => {
    try {
      const created = await apiFetch<{ _id: string }>('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({ goal: 'Nová pracovní úloha', preset: 'balanced' }),
      });
      await refreshGlobal();
      navigate(`/?taskId=${created._id}`);
      setMobileNavOpen(false);
    } catch {
      navigate('/');
    }
  };

  const handleDeleteArtifact = async (id: string) => {
    try {
      await apiFetch(`/api/artifacts/${id}`, { method: 'DELETE' });
      await refreshGlobal();
    } catch {
      // handled gracefully
    }
  };

  const sidebarBody = (
    <div className="flex flex-col h-full bg-[var(--bg-surface)] border-r border-[var(--border-hairline)]">
      <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-[var(--border-hairline)]">
        <Link
          to="/"
          onClick={() => setMobileNavOpen(false)}
          className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
        >
          <img
            src="/src/assets/images/nexus_core_emblem_1796881691857.jpg"
            alt="NEXUS X OS"
            referrerPolicy="no-referrer"
            className="w-7 h-7 rounded-md object-cover border border-[var(--border-hairline)]"
          />
          <span className="font-display text-base font-bold tracking-tight text-[var(--text-primary)]">
            {t(locale, 'brand')}
          </span>
        </Link>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Zavřít navigaci"
          className="lg:hidden p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <nav aria-label="Hlavní moduly" className="p-2 space-y-0.5 border-b border-[var(--border-hairline)]">
        {NAV_ITEMS.map((item) => {
          const active = location.pathname === item.path;
          return (
            <Link
              key={item.path}
              to={item.path}
              onClick={() => setMobileNavOpen(false)}
              className={`block px-3 py-2 rounded-md text-sm font-medium whitespace-nowrap transition-colors ${
                active
                  ? 'bg-[var(--bg-elevated)] text-[var(--accent-lime)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {locale === 'cs' ? item.labelCs : item.labelEn}
            </Link>
          );
        })}
      </nav>

      <div className="flex items-center justify-between px-4 pt-3 pb-2">
        <span className="text-xs font-medium text-[var(--text-muted)]">{t(locale, 'tasksTitle')}</span>
        <button
          type="button"
          onClick={() => void handleQuickNewTask()}
          aria-label={t(locale, 'newTask')}
          className="nexus-btn-secondary px-2 py-1 text-xs inline-flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          {t(locale, 'newTask')}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-1">
        {tasks.length === 0 ? (
          <p className="px-2 py-3 text-xs text-[var(--text-muted)]">{t(locale, 'emptyTasks')}</p>
        ) : (
          tasks.slice(0, 20).map((task) => (
            <Link
              key={task._id}
              to={`/?taskId=${task._id}`}
              onClick={() => setMobileNavOpen(false)}
              className="block px-3 py-2 rounded-md hover:bg-[var(--bg-hover)] transition-colors"
            >
              <div className="text-xs font-medium text-[var(--text-primary)] truncate">{task.title}</div>
              <div className="text-[11px] text-[var(--text-muted)] font-mono-tabular">
                {task.preset} · {task.status}
              </div>
            </Link>
          ))
        )}
      </div>
    </div>
  );

  return (
    <div className="h-screen w-full flex overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 h-full">{sidebarBody}</aside>

      {/* Mobile Sheet Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex" role="dialog" aria-modal="true" aria-label="Mobilní navigace">
          <div className="w-72 max-w-[85vw] h-full">{sidebarBody}</div>
          <button
            type="button"
            aria-label="Zavřít pozadí navigace"
            onClick={() => setMobileNavOpen(false)}
            className="flex-1 bg-black/70"
          />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        {/* Top Bar Contract: 3 clean zones */}
        <header className="h-14 shrink-0 px-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Otevřít navigaci"
              className="lg:hidden min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-md border border-[var(--border-hairline)] text-[var(--text-primary)]"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>
            <h1 className="font-display text-base font-semibold text-[var(--text-primary)] truncate">
              {currentTitle}
            </h1>
          </div>

          <button
            type="button"
            onClick={() => setCommandOpen(true)}
            className="hidden sm:inline-flex items-center gap-2 px-3 py-1.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
          >
            <Search className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{t(locale, 'commandHint')}</span>
          </button>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline text-xs font-mono-tabular text-[var(--text-secondary)] whitespace-nowrap">
              {role} · {formatCzk(budget.spentCzk, locale)} / {formatCzk(budget.limitCzk, locale)}
            </span>
            <Link
              to="/mise"
              className="nexus-btn-primary px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
            >
              Nová mise
            </Link>
          </div>
        </header>

        {/* Body + Optional Right Inspector */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          <main className="flex-1 min-w-0 overflow-y-auto overflow-x-hidden p-4 md:p-6">{children}</main>
          {rightPanel}
        </div>
      </div>

      <CommandPalette />
      <ArtifactDialog
        artifact={selectedArtifact}
        onClose={() => setSelectedArtifact(null)}
        onDelete={(id) => void handleDeleteArtifact(id)}
      />
    </div>
  );
}
