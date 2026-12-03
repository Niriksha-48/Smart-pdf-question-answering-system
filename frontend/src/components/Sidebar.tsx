import { useState } from 'react';
import {
  BookOpenText,
  Check,
  CheckCircle2,
  Eye,
  FileText,
  MessageSquare,
  Pencil,
  Plus,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { ChatSummary, DocumentItem } from '../types';

interface SidebarProps {
  documents: DocumentItem[];
  selectedDocumentIds: string[];
  onToggleDocument: (docId: string) => void;
  onSelectSingleDocument: (docId: string) => void;
  onSelectAllDocuments: () => void;
  onDeleteDocument: (docId: string) => void;
  onPreviewDocument: (doc: DocumentItem) => void;
  chats: ChatSummary[];
  activeChatId: string | null;
  onNewChat: () => void;
  onSelectChat: (chatId: string) => void;
  onRenameChat: (chatId: string, title: string) => void;
  onDeleteChat: (chatId: string) => void;
  onClearAllHistory: () => void;
  onOpenSettings: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

export function Sidebar({
  documents,
  selectedDocumentIds,
  onToggleDocument,
  onSelectSingleDocument,
  onSelectAllDocuments,
  onDeleteDocument,
  onPreviewDocument,
  chats,
  activeChatId,
  onNewChat,
  onSelectChat,
  onRenameChat,
  onDeleteChat,
  onClearAllHistory,
  onOpenSettings,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const [editingChatId, setEditingChatId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const startRename = (chat: ChatSummary) => {
    setEditingChatId(chat.id);
    setEditTitle(chat.title);
  };

  const commitRename = (chatId: string) => {
    const trimmed = editTitle.trim();
    if (trimmed) {
      onRenameChat(chatId, trimmed);
    }
    setEditingChatId(null);
  };

  const totalPages = documents.reduce((sum, d) => sum + (d.pageCount || 0), 0);

  const sidebarContent = (
    <aside className="flex h-full w-72 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* Application Logo & Title */}
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-4 dark:border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <BookOpenText className="h-4 w-4" />
          </div>
          <span className="truncate font-display text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
            PDF AI Assistant
          </span>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="rounded-lg p-1 text-slate-500 hover:bg-slate-100 lg:hidden dark:text-slate-400 dark:hover:bg-slate-800"
          aria-label="Close sidebar"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* New Chat Action */}
      <div className="p-3">
        <button
          type="button"
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2.5 text-xs font-medium text-white transition-colors hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        >
          <Plus className="h-4 w-4" />
          New Chat
        </button>
      </div>

      {/* Scrollable Sections */}
      <div className="flex-1 space-y-5 overflow-y-auto px-3 pb-4">
        {/* Uploaded Documents Section */}
        <section>
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="font-display text-xs font-semibold text-slate-700 dark:text-slate-300">
              Uploaded Documents
            </h2>
            {documents.length > 0 && (
              <button
                type="button"
                onClick={onSelectAllDocuments}
                className="text-xs font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400 dark:hover:text-indigo-300"
              >
                {selectedDocumentIds.length === documents.length ? 'Clear' : 'Select all'}
              </button>
            )}
          </div>

          {documents.length > 0 && (
            <p className="mb-2 px-1 text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {documents.length} PDF{documents.length === 1 ? '' : 's'} · {totalPages} pages
            </p>
          )}

          {documents.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 px-3 py-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
              No PDFs uploaded yet. Upload a PDF in the main workspace to begin.
            </div>
          ) : (
            <ul className="space-y-1.5">
              {documents.map((doc) => {
                const isSelected = selectedDocumentIds.includes(doc.id);
                return (
                  <li
                    key={doc.id}
                    className={`group rounded-lg border p-2.5 transition-colors ${
                      isSelected
                        ? 'border-indigo-300 bg-indigo-50/50 dark:border-indigo-700 dark:bg-indigo-950/30'
                        : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleDocument(doc.id)}
                        aria-pressed={isSelected}
                        aria-label={`Select ${doc.filename} for questions`}
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                          isSelected
                            ? 'border-indigo-600 bg-indigo-600 text-white'
                            : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800'
                        }`}
                      >
                        {isSelected && <Check className="h-3 w-3" />}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectSingleDocument(doc.id);
                              onCloseMobile();
                            }}
                            className="truncate text-left text-xs font-medium text-slate-900 hover:text-indigo-600 dark:text-slate-100 dark:hover:text-indigo-400"
                            title={`${doc.filename} — Click to query only this PDF`}
                          >
                            {doc.filename}
                          </button>
                          <div className="flex shrink-0 items-center gap-0.5 opacity-80 group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={() => onPreviewDocument(doc)}
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-indigo-600 dark:hover:bg-slate-800 dark:hover:text-indigo-400"
                              title="Open PDF preview"
                              aria-label={`Preview ${doc.filename}`}
                            >
                              <Eye className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteDocument(doc.id)}
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                              title="Delete PDF"
                              aria-label={`Delete ${doc.filename}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          <span>{doc.pageCount}p</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatFileSize(doc.fileSize)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatShortDate(doc.uploadDate)}</span>
                        </div>

                        <div className="mt-1 flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3 w-3 shrink-0" />
                          <span className="truncate">
                            {doc.isScanned ? 'OCR Ready to Ask' : 'Ready to Ask Questions'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Recent Chats Section */}
        <section className="border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="font-display text-xs font-semibold text-slate-700 dark:text-slate-300">
              Recent Chats
            </h2>
            <span className="font-mono text-[11px] tabular-nums text-slate-400">{chats.length}</span>
          </div>

          {chats.length === 0 ? (
            <p className="px-1 text-xs text-slate-500 dark:text-slate-400">
              Your conversations will appear here.
            </p>
          ) : (
            <ul className="space-y-1">
              {chats.map((chat) => {
                const isActive = chat.id === activeChatId;
                const isEditing = editingChatId === chat.id;

                return (
                  <li key={chat.id} className="group relative">
                    {isEditing ? (
                      <div className="flex items-center gap-1 rounded-lg border border-indigo-500 bg-white px-2 py-1.5 dark:bg-slate-800">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(chat.id);
                            if (e.key === 'Escape') setEditingChatId(null);
                          }}
                          autoFocus
                          className="min-w-0 flex-1 bg-transparent text-xs text-slate-900 outline-none dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => commitRename(chat.id)}
                          className="rounded p-1 text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400"
                          aria-label="Save chat title"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div
                        className={`flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                          isActive
                            ? 'bg-slate-100 font-medium text-slate-900 dark:bg-slate-800 dark:text-slate-100'
                            : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/50 dark:hover:text-slate-200'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onSelectChat(chat.id);
                            onCloseMobile();
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left"
                        >
                          <MessageSquare className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="truncate">{chat.title}</span>
                        </button>

                        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                          <button
                            type="button"
                            onClick={() => startRename(chat)}
                            className="rounded p-1 text-slate-400 hover:bg-white hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                            title="Rename chat"
                            aria-label={`Rename ${chat.title}`}
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteChat(chat.id)}
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                            title="Delete chat"
                            aria-label={`Delete ${chat.title}`}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Footer Actions: Settings & Clear Chat History */}
      <div className="border-t border-slate-200 p-3 dark:border-slate-800">
        {confirmClearAll ? (
          <div className="mb-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs dark:border-red-900/50 dark:bg-red-950/30">
            <p className="font-medium text-red-800 dark:text-red-300">Clear all chat history?</p>
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onClearAllHistory();
                  setConfirmClearAll(false);
                }}
                className="rounded bg-red-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-700"
              >
                Delete All
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="rounded px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-white dark:text-slate-300"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onOpenSettings}
            className="flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <Settings className="h-4 w-4" />
            Settings
          </button>

          {chats.length > 0 && !confirmClearAll && (
            <button
              type="button"
              onClick={() => setConfirmClearAll(true)}
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-500 transition-colors hover:bg-red-50 hover:text-red-600 dark:text-slate-400 dark:hover:bg-red-950/30 dark:hover:text-red-400"
            >
              <FileText className="hidden" />
              <Trash2 className="h-3.5 w-3.5" />
              Clear History
            </button>
          )}
        </div>
      </div>
    </aside>
  );

  return (
    <>
      <div className="hidden h-full lg:block">{sidebarContent}</div>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-950/50" onClick={onCloseMobile} />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
