import React, { useEffect, useState } from 'react';
import { Activity, Cpu, KeyRound, Plus, RefreshCw, ShieldCheck, Trash2, Zap } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';

interface AiProvidersViewProps {
  onNotify: (type: 'success' | 'error' | 'info', text: string) => void;
}

export const AiProvidersView: React.FC<AiProvidersViewProps> = ({ onNotify }) => {
  const [providers, setProviders] = useState<any[]>([]);
  const [taskRouting, setTaskRouting] = useState<any[]>([]);
  const [usageLogs, setUsageLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [addingSlug, setAddingSlug] = useState<string>('gemini');
  const [keyLabel, setKeyLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [testingSlug, setTestingSlug] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        providers: any[];
        taskRouting: any[];
        usageLogs: any[];
      }>('/ai-providers');
      setProviders(res.providers || []);
      setTaskRouting(res.taskRouting || []);
      setUsageLogs(res.usageLogs || []);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to load AI providers');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleAddKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) return;
    setSavingKey(true);
    try {
      await apiFetch(`/ai-providers/${addingSlug}/keys`, {
        method: 'POST',
        body: JSON.stringify({ label: keyLabel.trim() || 'Studio Key', apiKey: apiKey.trim() }),
      });
      setApiKey('');
      setKeyLabel('');
      onNotify('success', `Encrypted API key saved for ${addingSlug}.`);
      await loadAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to store API key');
    } finally {
      setSavingKey(false);
    }
  };

  const handleDeleteKey = async (slug: string, keyId: number) => {
    try {
      await apiFetch(`/ai-providers/${slug}/keys/${keyId}`, { method: 'DELETE' });
      onNotify('info', 'Key removed from vault.');
      await loadAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to delete key');
    }
  };

  const handleUpdateProvider = async (slug: string, updates: { enabled?: boolean; isPrimary?: boolean; priority?: number }) => {
    try {
      await apiFetch(`/ai-providers/${slug}`, {
        method: 'PUT',
        body: JSON.stringify(updates),
      });
      onNotify('success', `Updated ${slug} settings.`);
      await loadAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to update provider');
    }
  };

  const handleTest = async (slug: string) => {
    setTestingSlug(slug);
    try {
      const res = await apiFetch<{ ok: boolean; providerUsed: string; modelUsed: string; latencyMs: number }>(
        `/ai-providers/${slug}/test`,
        { method: 'POST' }
      );
      onNotify('success', `Connection OK via ${res.providerUsed} (${res.modelUsed}) in ${res.latencyMs}ms.`);
      await loadAll();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Provider connection test failed');
      await loadAll();
    } finally {
      setTestingSlug(null);
    }
  };

  const handleRoutingChange = async (row: any, field: string, value: string) => {
    const next = { ...row, [field]: value };
    setTaskRouting((prev) => prev.map((r) => (r.task_type === row.task_type ? next : r)));
    try {
      await apiFetch(`/ai-providers/routing/${row.task_type}`, {
        method: 'PUT',
        body: JSON.stringify({
          providerSlug: next.provider_slug,
          modelId: next.model_id,
          backupProviderSlug: next.backup_provider_slug,
          backupModelId: next.backup_model_id,
        }),
      });
      onNotify('success', `Saved routing for ${row.task_type}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Failed to save routing');
    }
  };

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-32 rounded-xl bg-slate-200 dark:bg-slate-800/60" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Configure encrypted AI provider keys (AES-256-GCM), primary/backup failover priority, task-level model routing, and inspect latency logs.
        </p>
        <button
          type="button"
          onClick={loadAll}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] px-3.5 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Add Key Form */}
      <form
        onSubmit={handleAddKey}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
      >
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-cyan-500" />
          <span>Add Encrypted Provider API Key</span>
        </h2>
        <div className="grid sm:grid-cols-4 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">Provider</label>
            <select
              value={addingSlug}
              onChange={(e) => setAddingSlug(e.target.value)}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2.5 text-sm min-h-[44px]"
            >
              {providers.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.display_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">Key Label</label>
            <input
              type="text"
              value={keyLabel}
              onChange={(e) => setKeyLabel(e.target.value)}
              placeholder="Backup Key 1"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2.5 text-sm min-h-[44px]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">Secret API Key</label>
            <input
              type="password"
              required
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Paste key (masked after save)"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-3 py-2.5 text-sm min-h-[44px]"
            />
          </div>
          <button
            type="submit"
            disabled={savingKey}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-cyan-500 disabled:opacity-50 min-h-[44px]"
          >
            <Plus className="w-4 h-4" />
            <span>{savingKey ? 'Encrypting...' : 'Save Key'}</span>
          </button>
        </div>
      </form>

      {/* Provider Cards */}
      <div className="grid md:grid-cols-2 gap-4">
        {providers.map((prov) => (
          <div
            key={prov.slug}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-cyan-500" />
                  <h3 className="text-base font-semibold text-slate-900 dark:text-white">{prov.display_name}</h3>
                </div>
                <div className="mt-1 text-xs font-mono text-slate-500 dark:text-slate-400">
                  {prov.is_primary ? 'Primary · ' : `Priority #${prov.priority} · `}
                  {prov.health_status}
                  {prov.last_latency_ms ? ` · ${prov.last_latency_ms}ms` : ''}
                </div>
              </div>

              <div className="flex items-center gap-2">
                {!prov.is_primary && (
                  <button
                    type="button"
                    onClick={() => handleUpdateProvider(prov.slug, { isPrimary: true })}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[36px]"
                  >
                    Set Primary
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleUpdateProvider(prov.slug, { enabled: !prov.enabled })}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium min-h-[36px] ${
                    prov.enabled
                      ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                  }`}
                >
                  {prov.enabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span>Server Environment Key</span>
                <span className="font-mono">
                  {prov.envKeyConfigured ? 'Detected in env' : 'Not set in env'}
                </span>
              </div>

              {(prov.keys || []).length > 0 && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D16] divide-y divide-slate-200 dark:divide-slate-800">
                  {prov.keys.map((k: any) => (
                    <div key={k.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div>
                        <span className="font-medium text-slate-800 dark:text-slate-200">{k.label}</span>
                        <span className="ml-2 font-mono text-slate-500">{k.key_masked}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteKey(prov.slug, k.id)}
                        aria-label="Delete key"
                        className="text-slate-400 hover:text-red-500 p-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {prov.last_error && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-300 break-words">
                Last error: {prov.last_error}
              </div>
            )}

            <button
              type="button"
              disabled={testingSlug === prov.slug}
              onClick={() => handleTest(prov.slug)}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 py-2 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
            >
              <Zap className="w-3.5 h-3.5 text-cyan-500" />
              <span>{testingSlug === prov.slug ? 'Testing...' : 'Test Connection & Failover'}</span>
            </button>
          </div>
        ))}
      </div>

      {/* Task-Based Model Routing */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-cyan-500" />
            <span>Task-Based Model Routing</span>
          </h2>
          <span className="text-xs text-slate-500">Auto-saves per change</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 pr-4">Task</th>
                <th className="py-2 pr-4">Primary Provider</th>
                <th className="py-2 pr-4">Primary Model</th>
                <th className="py-2 pr-4">Backup Provider</th>
                <th className="py-2">Backup Model</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {taskRouting.map((row) => (
                <tr key={row.task_type}>
                  <td className="py-2.5 pr-4 font-mono font-medium text-slate-800 dark:text-slate-200">
                    {row.task_type}
                  </td>
                  <td className="py-2.5 pr-4">
                    <select
                      value={row.provider_slug}
                      onChange={(e) => handleRoutingChange(row, 'provider_slug', e.target.value)}
                      className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-2 py-1.5 text-xs"
                    >
                      {providers.map((p) => (
                        <option key={p.slug} value={p.slug}>
                          {p.slug}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2.5 pr-4">
                    <input
                      type="text"
                      value={row.model_id}
                      onChange={(e) => handleRoutingChange(row, 'model_id', e.target.value)}
                      className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-2.5 py-1.5 text-xs font-mono w-48"
                    />
                  </td>
                  <td className="py-2.5 pr-4">
                    <select
                      value={row.backup_provider_slug || ''}
                      onChange={(e) => handleRoutingChange(row, 'backup_provider_slug', e.target.value)}
                      className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-2 py-1.5 text-xs"
                    >
                      <option value="">None</option>
                      {providers.map((p) => (
                        <option key={p.slug} value={p.slug}>
                          {p.slug}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2.5">
                    <input
                      type="text"
                      value={row.backup_model_id || ''}
                      onChange={(e) => handleRoutingChange(row, 'backup_model_id', e.target.value)}
                      className="rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#090D16] px-2.5 py-1.5 text-xs font-mono w-48"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent Usage & Failover Logs */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
          <Activity className="w-4 h-4 text-blue-500" />
          <span>AI Usage, Latency & Cost Logs</span>
        </h2>

        {usageLogs.length === 0 ? (
          <p className="text-xs text-slate-500">No AI invocations recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 pr-4">Time</th>
                  <th className="py-2 pr-4">Task</th>
                  <th className="py-2 pr-4">Provider / Model</th>
                  <th className="py-2 pr-4">Status</th>
                  <th className="py-2 pr-4">Latency</th>
                  <th className="py-2 pr-4">Tokens</th>
                  <th className="py-2">Est. Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {usageLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-4 text-slate-500 whitespace-nowrap">{log.created_at}</td>
                    <td className="py-2 pr-4">{log.task_type}</td>
                    <td className="py-2 pr-4">
                      {log.provider_slug} · {log.model_id}
                    </td>
                    <td
                      className={`py-2 pr-4 ${
                        log.status === 'success'
                          ? 'text-emerald-500'
                          : log.status === 'failover'
                            ? 'text-amber-500'
                            : 'text-red-500'
                      }`}
                    >
                      {log.status}
                    </td>
                    <td className="py-2 pr-4 tabular-nums">{log.latency_ms}ms</td>
                    <td className="py-2 pr-4 tabular-nums">{log.estimated_tokens}</td>
                    <td className="py-2 tabular-nums">${Number(log.estimated_cost_usd || 0).toFixed(5)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
