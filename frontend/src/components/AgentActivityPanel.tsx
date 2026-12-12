import { useState } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Code2,
  Cpu,
  Eye,
  FileSearch,
  Globe,
  GraduationCap,
  ImagePlus,
  Loader2,
  MinusCircle,
  ShieldCheck,
  Sigma,
} from 'lucide-react';
import { AgentId, AgentLifecycleStatus, AgentStatusItem } from '../types';

interface AgentActivityPanelProps {
  agents: AgentStatusItem[];
  live?: boolean;
}

function getAgentIcon(id: AgentId) {
  switch (id) {
    case 'orchestrator':
      return Cpu;
    case 'pdf_understanding':
      return FileSearch;
    case 'teaching':
      return GraduationCap;
    case 'math_equation':
      return Sigma;
    case 'image_vision':
      return Eye;
    case 'internet_research':
      return Globe;
    case 'coding':
      return Code2;
    case 'reasoning_planning':
      return Brain;
    case 'verification':
      return ShieldCheck;
    case 'image_generation':
      return ImagePlus;
  }
}

function getStatusLabel(id: AgentId, status: AgentLifecycleStatus): string {
  if (status === 'running') {
    if (id === 'internet_research') return 'Searching';
    if (id === 'image_generation') return 'Generating';
    if (id === 'orchestrator') return 'Routing';
    return 'Processing';
  }
  switch (status) {
    case 'completed':
      return 'Completed';
    case 'skipped':
      return 'Skipped';
    case 'unavailable':
      return 'Unavailable';
    case 'error':
      return 'Error';
    default:
      return 'Pending';
  }
}

function formatDuration(ms?: number): string | null {
  if (typeof ms !== 'number' || ms <= 0) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function AgentActivityPanel({ agents, live = false }: AgentActivityPanelProps) {
  const [expanded, setExpanded] = useState(live);
  const [showSkipped, setShowSkipped] = useState(false);

  if (!agents || agents.length === 0) return null;

  const executedAgents = agents.filter((a) => a.status !== 'skipped' && a.status !== 'pending');
  const completedCount = agents.filter((a) => a.status === 'completed').length;
  const activeAgent = agents.find((a) => a.status === 'running');

  if (!live) {
    const visibleAgents = showSkipped ? agents : executedAgents.length > 0 ? executedAgents : agents;
    const skippedCount = agents.length - executedAgents.length;

    return (
      <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50/80 dark:border-slate-800 dark:bg-slate-950/50">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left text-xs text-slate-600 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
        >
          <span className="flex flex-wrap items-center gap-2 font-medium">
            <Cpu className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            <span className="font-display">Multi-Agent Workflow</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums text-slate-500 dark:text-slate-400">
              {completedCount} active of {agents.length} specialists
            </span>
          </span>
          {expanded ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0" />}
        </button>

        {expanded && (
          <div className="border-t border-slate-200 px-3.5 py-3 dark:border-slate-800">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {visibleAgents.map((agent) => {
                const Icon = getAgentIcon(agent.id);
                const duration = formatDuration(agent.durationMs);
                const statusText = getStatusLabel(agent.id, agent.status);

                return (
                  <div
                    key={agent.id}
                    className="flex items-start justify-between gap-2 rounded-md border border-slate-200/80 bg-white px-2.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                  >
                    <div className="flex min-w-0 items-start gap-2">
                      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                      <div className="min-w-0">
                        <div className="font-display font-medium text-slate-800 dark:text-slate-200">
                          {agent.label}
                        </div>
                        {agent.detail && (
                          <div className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                            {agent.detail}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0 text-right font-mono text-[11px] tabular-nums">
                      <span
                        className={
                          agent.status === 'completed'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : agent.status === 'unavailable' || agent.status === 'error'
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }
                      >
                        {statusText}
                      </span>
                      {duration && <div className="text-[10px] text-slate-400">{duration}</div>}
                    </div>
                  </div>
                );
              })}
            </div>

            {skippedCount > 0 && (
              <button
                type="button"
                onClick={() => setShowSkipped((v) => !v)}
                className="mt-2.5 text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              >
                {showSkipped
                  ? 'Hide skipped agents'
                  : `Show ${skippedCount} skipped specialist${skippedCount === 1 ? '' : 's'}`}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="w-full max-w-3xl rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400" />
          <span className="font-display">
            {activeAgent
              ? `${activeAgent.label}: ${getStatusLabel(activeAgent.id, activeAgent.status)}...`
              : 'Coordinating Multi-Agent Specialists...'}
          </span>
        </div>
        <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
          {completedCount}/{agents.length} completed
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {agents.map((agent) => {
          const Icon = getAgentIcon(agent.id);
          const statusLabel = getStatusLabel(agent.id, agent.status);

          return (
            <div
              key={agent.id}
              className={`rounded-lg border px-3 py-2 text-xs transition-colors ${
                agent.status === 'running'
                  ? 'border-indigo-300 bg-indigo-50/50 dark:border-indigo-700 dark:bg-indigo-950/30'
                  : agent.status === 'completed'
                  ? 'border-emerald-200 bg-emerald-50/30 dark:border-emerald-900/50 dark:bg-emerald-950/20'
                  : 'border-slate-200 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/40'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-display font-medium text-slate-800 dark:text-slate-200">
                  <Icon className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                  <span className="truncate">{agent.label}</span>
                </span>
                {agent.status === 'running' ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-indigo-600 dark:text-indigo-400" />
                ) : agent.status === 'completed' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : agent.status === 'skipped' ? (
                  <MinusCircle className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                ) : agent.status === 'unavailable' || agent.status === 'error' ? (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                ) : (
                  <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                )}
              </div>

              <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                <span
                  className={
                    agent.status === 'running'
                      ? 'font-medium text-indigo-700 dark:text-indigo-300'
                      : agent.status === 'completed'
                      ? 'font-medium text-emerald-700 dark:text-emerald-400'
                      : agent.status === 'unavailable' || agent.status === 'error'
                      ? 'font-medium text-amber-700 dark:text-amber-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }
                >
                  {statusLabel}
                </span>
                {formatDuration(agent.durationMs) && (
                  <span className="font-mono tabular-nums text-slate-400">
                    {formatDuration(agent.durationMs)}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
