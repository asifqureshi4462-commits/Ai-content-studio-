import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Compass,
  Film,
  Search,
  Send,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { GlobalSearchResponse, NavSection } from '../types.ts';
import { NAV_ITEMS } from './Layout.tsx';

type FilterTab = 'all' | 'projects' | 'topics' | 'tasks' | 'modules';

interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (section: NavSection, projectId?: number) => void;
}

interface UnifiedSearchItem {
  key: string;
  category: 'projects' | 'topics' | 'tasks' | 'competitors' | 'modules';
  title: string;
  meta: string;
  targetSection: NavSection;
  projectId?: number;
  icon: React.ComponentType<{ className?: string }>;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  onClose,
  onNavigate,
}) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterTab>('all');
  const [data, setData] = useState<GlobalSearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);
  const itemRefs = useRef<Array<HTMLDivElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    itemRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch<GlobalSearchResponse>(
          `/search?q=${encodeURIComponent(query.trim())}`,
          { signal: controller.signal }
        );
        setData(res);
      } catch (err) {
        if ((err as Error)?.name !== 'AbortError') {
          setError(err instanceof Error ? err.message : 'Search failed');
        }
      } finally {
        setLoading(false);
      }
    }, query.trim() ? 160 : 0);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [open, query]);

  const moduleMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? NAV_ITEMS.filter(
          (item) =>
            item.label.toLowerCase().includes(q) ||
            item.id.toLowerCase().includes(q)
        )
      : NAV_ITEMS.slice(0, 6);
    return list;
  }, [query]);

  const unifiedItems = useMemo<UnifiedSearchItem[]>(() => {
    const items: UnifiedSearchItem[] = [];

    if (filter === 'all' || filter === 'projects') {
      for (const p of data?.projects || []) {
        items.push({
          key: `proj-${p.id}`,
          category: 'projects',
          title: p.title,
          meta: `Project · ${p.language} · ${p.status.replace('_', ' ')}${p.topic ? ` · ${p.topic}` : ''}`,
          targetSection: 'video-studio',
          projectId: p.id,
          icon: Film,
        });
      }
    }

    if (filter === 'all' || filter === 'topics') {
      for (const t of data?.topics || []) {
        items.push({
          key: `topic-${t.topicKind}-${t.id}`,
          category: 'topics',
          title: t.title,
          meta: `${t.topicKind === 'deep_research' ? 'Deep Research' : 'AI Topic'} · ${t.platform} · ${t.priority} priority`,
          targetSection: 'topics',
          icon: Sparkles,
        });
      }
    }

    if (filter === 'all' || filter === 'tasks') {
      for (const task of data?.tasks || []) {
        const icon =
          task.taskKind === 'calendar_slot'
            ? Calendar
            : task.taskKind === 'problem'
              ? AlertTriangle
              : Send;
        items.push({
          key: `task-${task.id}`,
          category: 'tasks',
          title: task.title,
          meta: `${
            task.taskKind === 'calendar_slot'
              ? 'Scheduled Slot'
              : task.taskKind === 'problem'
                ? 'Diagnostic Task'
                : 'Publishing Job'
          } · ${task.subtitle} · ${task.status.replace('_', ' ')}`,
          targetSection: task.targetSection,
          projectId: task.projectId ?? undefined,
          icon,
        });
      }
    }

    if (filter === 'all') {
      for (const comp of data?.competitors || []) {
        items.push({
          key: `comp-${comp.id}`,
          category: 'competitors',
          title: comp.channel_name,
          meta: `Competitor · ${comp.platform}`,
          targetSection: 'competitors',
          icon: Users,
        });
      }
    }

    if (filter === 'all' || filter === 'modules') {
      for (const m of moduleMatches) {
        items.push({
          key: `mod-${m.id}`,
          category: 'modules',
          title: m.label,
          meta: 'Studio Workspace',
          targetSection: m.id,
          icon: m.icon || Compass,
        });
      }
    }

    return items;
  }, [data, filter, moduleMatches]);

  useEffect(() => {
    setActiveIndex(0);
  }, [unifiedItems.length, filter]);

  const handleSelect = (item: UnifiedSearchItem, overrideSection?: NavSection) => {
    onNavigate(overrideSection || item.targetSection, item.projectId);
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((idx) => (unifiedItems.length === 0 ? 0 : (idx + 1) % unifiedItems.length));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((idx) =>
        unifiedItems.length === 0 ? 0 : (idx - 1 + unifiedItems.length) % unifiedItems.length
      );
      return;
    }
    if (e.key === 'Enter' && e.target === inputRef.current && unifiedItems[activeIndex]) {
      e.preventDefault();
      handleSelect(unifiedItems[activeIndex]);
    }
  };

  if (!open) return null;

  const counts = {
    all:
      (data?.projects.length || 0) +
      (data?.topics.length || 0) +
      (data?.tasks.length || 0) +
      (data?.competitors.length || 0) +
      moduleMatches.length,
    projects: data?.projects.length || 0,
    topics: data?.topics.length || 0,
    tasks: data?.tasks.length || 0,
    modules: moduleMatches.length,
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Global studio search"
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-start justify-center p-3 sm:p-6 pt-6 sm:pt-16"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={handleKeyDown}
    >
      <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden flex flex-col max-h-[84vh]">
        {/* Search Input Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
          <Search className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects, AI topics, scheduled tasks, problems, or modules..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none min-h-[36px]"
          />
          {query && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0 min-h-[36px]"
          >
            Close
          </button>
        </div>

        {/* Interactive Category Filter Bar */}
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto bg-slate-50/60 dark:bg-[#0D1320]">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'projects', label: 'Projects' },
              { id: 'topics', label: 'Topics' },
              { id: 'tasks', label: 'Tasks' },
              { id: 'modules', label: 'Modules' },
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                  active
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                {tab.label} <span className="font-mono tabular-nums opacity-80">({counts[tab.id]})</span>
              </button>
            );
          })}
        </div>

        {/* Results Body */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
          {error && (
            <div className="m-4 rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-600 dark:text-red-300">
              {error}
            </div>
          )}

          {loading && !data ? (
            <div className="p-4 space-y-2.5 animate-pulse">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-12 rounded-lg bg-slate-200 dark:bg-slate-800/60" />
              ))}
            </div>
          ) : unifiedItems.length === 0 ? (
            <div className="py-12 px-6 text-center">
              <Search className="w-7 h-7 mx-auto text-slate-400" />
              <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-200">
                No matching results
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Try another keyword, or jump straight to Video Studio or AI Topics to create new work.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onNavigate('video-studio');
                    onClose();
                  }}
                  className="rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-cyan-500 min-h-[40px]"
                >
                  Open Video Studio
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onNavigate('topics');
                    onClose();
                  }}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
                >
                  Open AI Topics
                </button>
              </div>
            </div>
          ) : (
            unifiedItems.map((item, idx) => {
              const Icon = item.icon;
              const isHighlighted = idx === activeIndex;
              return (
                <div
                  key={item.key}
                  ref={(el) => {
                    itemRefs.current[idx] = el;
                  }}
                  onMouseEnter={() => setActiveIndex(idx)}
                  className={`px-4 py-3 flex items-center justify-between gap-3 transition-colors ${
                    isHighlighted
                      ? 'bg-cyan-500/10'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSelect(item)}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left min-h-[44px]"
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        isHighlighted ? 'text-cyan-600 dark:text-cyan-400' : 'text-slate-400'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {item.title}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 font-mono">
                        {item.meta}
                      </div>
                    </div>
                  </button>

                  {item.category === 'projects' && item.projectId ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleSelect(item, 'seo-studio')}
                        className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-cyan-500 hover:text-cyan-600 dark:hover:text-cyan-400 whitespace-nowrap min-h-[34px]"
                      >
                        SEO
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelect(item, 'thumbnail-studio')}
                        className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-cyan-500 hover:text-cyan-600 dark:hover:text-cyan-400 whitespace-nowrap min-h-[34px]"
                      >
                        Thumb
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleSelect(item)}
                      aria-label={`Open ${item.title}`}
                      className="p-2 text-slate-400 hover:text-cyan-500 shrink-0"
                    >
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Footer Keyboard Hints */}
        <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0D1320] flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <span>{query.trim() ? `Showing matches for "${query.trim()}"` : 'Recent projects, topics & active tasks'}</span>
          <span className="hidden sm:inline font-mono">↑↓ Navigate · Enter Open · Esc Close</span>
        </div>
      </div>
    </div>
  );
};
