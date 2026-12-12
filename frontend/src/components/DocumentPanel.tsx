import { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, ChevronDown, FileText, HelpCircle, ListChecks } from 'lucide-react';
import { DocumentItem } from '../types';

interface DocumentPanelProps {
  allDocuments: DocumentItem[];
  selectedDocuments: DocumentItem[];
  onToggleDocument: (docId: string) => void;
  onSelectSingleDocument: (docId: string) => void;
  onSelectAllDocuments: () => void;
  onSummarize: () => void;
  onGenerateQuestions: () => void;
  onFindKeyPoints: () => void;
  busyAction: string | null;
}

export function DocumentPanel({
  allDocuments,
  selectedDocuments,
  onToggleDocument,
  onSelectSingleDocument,
  onSelectAllDocuments,
  onSummarize,
  onGenerateQuestions,
  onFindKeyPoints,
  busyAction,
}: DocumentPanelProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [dropdownOpen]);

  if (allDocuments.length === 0) return null;

  const selectedIds = new Set(selectedDocuments.map((d) => d.id));
  const totalPages = selectedDocuments.reduce((sum, doc) => sum + (doc.pageCount || 0), 0);
  const isBusy = Boolean(busyAction) || selectedDocuments.length === 0;

  return (
    <div className="border-b border-slate-200 bg-white/90 px-4 py-2.5 sm:px-6 dark:border-slate-800 dark:bg-slate-900/90">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2.5">
        {/* Interactive PDF Selector Dropdown */}
        <div className="relative flex min-w-0 items-center gap-2.5" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setDropdownOpen((v) => !v)}
            aria-expanded={dropdownOpen}
            className={`inline-flex max-w-xs items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:max-w-sm ${
              selectedDocuments.length === 0
                ? 'border-slate-200 bg-slate-50 text-slate-600 hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                : 'border-indigo-200 bg-indigo-50/70 text-indigo-900 hover:border-indigo-300 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-200'
            }`}
          >
            <FileText className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <span className="truncate">
              {selectedDocuments.length === 0
                ? 'General Mode (no PDF selected)'
                : selectedDocuments.length === 1
                ? selectedDocuments[0].filename
                : `${selectedDocuments.length} PDFs attached`}
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
          </button>

          {selectedDocuments.length > 0 && (
            <span className="hidden text-xs tabular-nums text-slate-500 sm:inline dark:text-slate-400">
              {totalPages} pages active
            </span>
          )}

          {dropdownOpen && (
            <div className="absolute left-0 top-full z-30 mt-1.5 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
                <span className="font-display text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Attach PDF(s) to Context
                </span>
                <button
                  type="button"
                  onClick={onSelectAllDocuments}
                  className="text-xs font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400"
                >
                  {selectedDocuments.length === allDocuments.length ? 'Clear all' : 'Select all'}
                </button>
              </div>

              <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto dark:divide-slate-800">
                {allDocuments.map((doc) => {
                  const active = selectedIds.has(doc.id);
                  return (
                    <li key={doc.id} className="flex items-center gap-2.5 px-3.5 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800/60">
                      <button
                        type="button"
                        onClick={() => onToggleDocument(doc.id)}
                        aria-pressed={active}
                        aria-label={`Toggle ${doc.filename}`}
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                          active
                            ? 'border-indigo-600 bg-indigo-600 text-white'
                            : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800'
                        }`}
                      >
                        {active && <Check className="h-3 w-3" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onSelectSingleDocument(doc.id);
                          setDropdownOpen(false);
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                          {doc.filename}
                        </div>
                        <div className="mt-0.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          {doc.pageCount} pages
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {/* Document Quick Study Actions */}
        {selectedDocuments.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={isBusy}
              onClick={onSummarize}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/40 whitespace-nowrap shrink-0"
            >
              <BookOpen className="h-3.5 w-3.5" />
              {busyAction === 'summarize' ? 'Summarizing...' : 'Summarize PDF'}
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={onGenerateQuestions}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/40 whitespace-nowrap shrink-0"
            >
              <HelpCircle className="h-3.5 w-3.5" />
              {busyAction === 'questions' ? 'Generating...' : 'Exam Questions'}
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={onFindKeyPoints}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/40 whitespace-nowrap shrink-0"
            >
              <ListChecks className="h-3.5 w-3.5" />
              {busyAction === 'keypoints' ? 'Extracting...' : 'Key Points'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
