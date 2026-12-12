import { useEffect, useRef, useState } from 'react';
import { BookOpen, Check, ChevronDown, FileText, HelpCircle, ListChecks, Sparkles } from 'lucide-react';
import { AnswerMode, DocumentItem } from '../types';

interface DocumentPanelProps {
  allDocuments: DocumentItem[];
  selectedDocuments: DocumentItem[];
  onToggleDocument: (docId: string) => void;
  onSelectSingleDocument: (docId: string) => void;
  onSelectAllDocuments: () => void;
  answerMode: AnswerMode;
  onChangeMode: (mode: AnswerMode) => void;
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
  answerMode,
  onChangeMode,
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
    <div className="border-b border-slate-200 bg-white px-4 py-3 sm:px-6 dark:border-slate-800 dark:bg-slate-900">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
        {/* Interactive PDF Selector Dropdown */}
        <div className="relative flex min-w-0 items-center gap-2.5" ref={dropdownRef}>
          <button
            type="button"
            onClick={() => setDropdownOpen((v) => !v)}
            aria-expanded={dropdownOpen}
            className={`inline-flex max-w-xs items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors sm:max-w-sm ${
              selectedDocuments.length === 0
                ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                : 'border-slate-200 bg-slate-50 text-slate-900 hover:border-indigo-300 hover:bg-indigo-50/50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:border-indigo-500'
            }`}
          >
            <FileText className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <span className="truncate">
              {selectedDocuments.length === 0
                ? 'Select a PDF to query'
                : selectedDocuments.length === 1
                ? selectedDocuments[0].filename
                : `${selectedDocuments.length} PDFs selected`}
            </span>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          </button>

          {selectedDocuments.length > 0 && (
            <div className="hidden items-center gap-2 text-xs text-slate-500 sm:flex dark:text-slate-400">
              <span className="tabular-nums">{totalPages} pages</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-emerald-700 dark:text-emerald-400">
                Ready to Ask Questions
              </span>
            </div>
          )}

          {dropdownOpen && (
            <div className="absolute left-0 top-full z-30 mt-1.5 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg dark:border-slate-700 dark:bg-slate-900">
              <div className="flex items-center justify-between border-b border-slate-200 px-3.5 py-2.5 dark:border-slate-800">
                <span className="font-display text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Choose PDF(s) to Query
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onSelectAllDocuments();
                  }}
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
                          {doc.pageCount} pages · Click name for only this PDF
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>

        {/* Study & Presentation Actions + Answer Mode */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={onSummarize}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/40 whitespace-nowrap shrink-0"
          >
            <BookOpen className="h-3.5 w-3.5" />
            {busyAction === 'summarize' ? 'Summarizing...' : 'Summarize Document'}
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={onGenerateQuestions}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/40 whitespace-nowrap shrink-0"
          >
            <HelpCircle className="h-3.5 w-3.5" />
            {busyAction === 'questions' ? 'Generating...' : 'Important Questions'}
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={onFindKeyPoints}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/40 whitespace-nowrap shrink-0"
          >
            <ListChecks className="h-3.5 w-3.5" />
            {busyAction === 'keypoints' ? 'Extracting...' : 'Find Key Points'}
          </button>

          {/* Segmented Answer Style Selector */}
          <div className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => onChangeMode('standard')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                answerMode === 'standard'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Standard
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('simple')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                answerMode === 'simple'
                  ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-700 dark:text-indigo-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Sparkles className="h-3 w-3" />
              Simple Words
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('key_points')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                answerMode === 'key_points'
                  ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-700 dark:text-indigo-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Point-Wise
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('exam')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                answerMode === 'exam'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              Exam Answer
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
