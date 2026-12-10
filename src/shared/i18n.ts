import type { Locale } from './types.ts';

export const DICTIONARY: Record<Locale, Record<string, string>> = {
  cs: {
    brand: 'NEXUS X OS',
    navWorkspace: 'Workspace',
    navMissions: 'Mise',
    navBoardroom: 'Boardroom',
    navResearch: 'OSINT Rešerše',
    navStudio: 'Video Studio',
    navAgents: 'Agenti',
    navLibrary: 'Knihovna',
    navDocs: 'Dokumentace',
    navSettings: 'Nastavení',
    newTask: 'Nová úloha',
    tasksTitle: 'Aktivní úlohy',
    commandHint: 'Hledat modul nebo úlohu (Cmd/Ctrl+K)',
    send: 'Odeslat',
    thinking: 'Zpracovávám...',
    tabOutputs: 'Výstupy',
    tabAgents: 'Agenti',
    tabOps: 'Provoz',
    tabTools: 'Nástroje',
    tabMemory: 'Paměť',
    emptyTasks: 'Zatím žádné úlohy. Spusť první zadání v pracovním prostoru.',
    retry: 'Opakovat',
    downloadMd: 'Stáhnout .md',
    delete: 'Smazat',
    loading: 'Načítání dat...',
    roleLabel: 'Role',
    budgetLabel: 'Rozpočet',
    language: 'Jazyk',
  },
  en: {
    brand: 'NEXUS X OS',
    navWorkspace: 'Workspace',
    navMissions: 'Missions',
    navBoardroom: 'Boardroom',
    navResearch: 'OSINT Research',
    navStudio: 'Video Studio',
    navAgents: 'Agents',
    navLibrary: 'Library',
    navDocs: 'Docs & API',
    navSettings: 'Settings',
    newTask: 'New Task',
    tasksTitle: 'Active Tasks',
    commandHint: 'Search modules or tasks (Cmd/Ctrl+K)',
    send: 'Send',
    thinking: 'Processing...',
    tabOutputs: 'Outputs',
    tabAgents: 'Agents',
    tabOps: 'Telemetry',
    tabTools: 'Tools',
    tabMemory: 'Memory',
    emptyTasks: 'No tasks yet. Submit your first objective in the workspace.',
    retry: 'Retry',
    downloadMd: 'Download .md',
    delete: 'Delete',
    loading: 'Loading data...',
    roleLabel: 'Role',
    budgetLabel: 'Budget',
    language: 'Language',
  },
};

export function t(locale: Locale, key: string): string {
  return DICTIONARY[locale]?.[key] ?? DICTIONARY.cs[key] ?? key;
}

export function formatDateTime(ts: number, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === 'cs' ? 'cs-CZ' : 'en-US', {
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(new Date(ts));
}

export function formatNumber(val: number, locale: Locale, decimals = 2): string {
  return new Intl.NumberFormat(locale === 'cs' ? 'cs-CZ' : 'en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  }).format(val);
}

export function formatCzk(val: number, locale: Locale): string {
  return new Intl.NumberFormat(locale === 'cs' ? 'cs-CZ' : 'en-US', {
    style: 'currency',
    currency: 'CZK',
    minimumFractionDigits: 2,
    maximumFractionDigits: 4,
  }).format(val);
}
