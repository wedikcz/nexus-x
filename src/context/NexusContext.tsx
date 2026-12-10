import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AgentRecord, ArtifactItem, Locale, UserRole, WorkspaceTask } from '../shared/types.ts';

interface BudgetState {
  spentCzk: number;
  limitCzk: number;
  remainingCzk: number;
  exceeded: boolean;
}

interface RuntimeCapabilities {
  providerMode: string;
  zeroKeyReady: boolean;
  ollamaOnline: boolean;
  ollamaUrl: string;
  ollamaModels: string[];
  embeddedTextModel: string;
  embeddedEmbedModel: string;
  onnxTextReady: boolean;
  onnxEmbedReady: boolean;
  localImageConfigured: boolean;
  localTtsConfigured: boolean;
  geminiConfigured: boolean;
  defaultModel: string;
}

interface HealthState {
  status: string;
  llmConfigured: boolean;
  zeroKeyReady?: boolean;
  defaultModel: string;
  ffmpegAvailable: boolean;
  pythonRenderOnline: boolean;
  runtime?: RuntimeCapabilities;
}

interface NexusContextValue {
  locale: Locale;
  role: UserRole;
  tasks: WorkspaceTask[];
  agents: AgentRecord[];
  budget: BudgetState;
  health: HealthState | null;
  commandOpen: boolean;
  setCommandOpen: (open: boolean) => void;
  selectedArtifact: ArtifactItem | null;
  setSelectedArtifact: (art: ArtifactItem | null) => void;
  refreshGlobal: () => Promise<void>;
  setLocale: (locale: Locale) => Promise<void>;
  setRole: (role: UserRole) => Promise<void>;
  apiFetch: <T>(url: string, init?: RequestInit) => Promise<T>;
}

const NexusContext = createContext<NexusContextValue | null>(null);

export function NexusProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>('cs');
  const [role, setRoleState] = useState<UserRole>('owner');
  const [tasks, setTasks] = useState<WorkspaceTask[]>([]);
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [budget, setBudget] = useState<BudgetState>({ spentCzk: 0, limitCzk: 500, remainingCzk: 500, exceeded: false });
  const [health, setHealth] = useState<HealthState | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [selectedArtifact, setSelectedArtifact] = useState<ArtifactItem | null>(null);

  const apiFetch = useCallback(async <T,>(url: string, init?: RequestInit): Promise<T> => {
    const res = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        'X-Nexus-Role': role,
        ...(init?.headers ?? {}),
      },
    });
    const text = await res.text();
    let data: unknown = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text };
    }
    if (!res.ok) {
      const errObj = data as { error?: string; traceId?: string; retryAfter?: number };
      const suffix = errObj.traceId ? ` [traceId: ${errObj.traceId}]` : '';
      throw new Error((errObj.error || `HTTP ${res.status}`) + suffix);
    }
    return data as T;
  }, [role]);

  const refreshGlobal = useCallback(async () => {
    try {
      const [h, t, a, s] = await Promise.all([
        fetch('/api/health').then((r) => r.json()),
        fetch('/api/tasks?limit=30').then((r) => r.json()),
        fetch('/api/agents').then((r) => r.json()),
        fetch('/api/settings').then((r) => r.json()),
      ]);
      setHealth(h);
      if (h.budget) setBudget(h.budget);
      if (Array.isArray(t.items)) setTasks(t.items);
      if (Array.isArray(a.items)) setAgents(a.items);
      if (s.settings) {
        setLocaleState(s.settings.locale ?? 'cs');
        setRoleState(s.settings.activeRole ?? 'owner');
      }
    } catch {
      // handled per-view
    }
  }, []);

  useEffect(() => {
    void refreshGlobal();
  }, [refreshGlobal]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const setLocale = async (next: Locale) => {
    setLocaleState(next);
    await apiFetch('/api/settings', { method: 'POST', body: JSON.stringify({ locale: next }) });
  };

  const setRole = async (next: UserRole) => {
    setRoleState(next);
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Nexus-Role': 'owner' },
      body: JSON.stringify({ activeRole: next }),
    });
    await refreshGlobal();
  };

  return (
    <NexusContext.Provider
      value={{
        locale,
        role,
        tasks,
        agents,
        budget,
        health,
        commandOpen,
        setCommandOpen,
        selectedArtifact,
        setSelectedArtifact,
        refreshGlobal,
        setLocale,
        setRole,
        apiFetch,
      }}
    >
      {children}
    </NexusContext.Provider>
  );
}

export function useNexus() {
  const ctx = useContext(NexusContext);
  if (!ctx) throw new Error('useNexus must be used inside NexusProvider');
  return ctx;
}
