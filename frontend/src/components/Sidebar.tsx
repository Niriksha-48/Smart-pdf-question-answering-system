import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  FileText,
  FileUp,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Settings,
  Sparkles,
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
  onOpenUploadModal: () => void;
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
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function Sidebar({
  documents,
  selectedDocumentIds,
  onToggleDocument,
  onSelectSingleDocument,
  onSelectAllDocuments,
  onDeleteDocument,
  onPreviewDocument,
  onOpenUploadModal,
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
  const [chatSearch, setChatSearch] = useState('');
  const [docsExpanded, setDocsExpanded] = useState(documents.length > 0);

  const filteredChats = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    if (!q) return chats;
    return chats.filter((c) => c.title.toLowerCase().includes(q));
  }, [chats, chatSearch]);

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

  const sidebarContent = (
    <aside className="flex h-full w-72 shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* Brand Header */}
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5 dark:border-slate-800">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <Sparkles className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate font-display text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Multi-Agent AI
            </div>
            <div className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              Research &amp; PDF Assistant
            </div>
          </div>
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

      {/* Primary New Chat + Search */}
      <div className="space-y-2.5 p-3">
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

        {chats.length > 2 && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
              placeholder="Search conversations..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100 dark:focus:border-indigo-400"
            />
          </div>
        )}
      </div>

      {/* Scrollable Conversations (Primary) + Optional PDF Library */}
      <div className="flex-1 space-y-5 overflow-y-auto px-3 pb-4">
        {/* Recent Conversations */}
        <section>
          <div className="mb-2 flex items-center justify-between px-1">
            <h2 className="font-display text-xs font-semibold text-slate-700 dark:text-slate-300">
              Conversations
            </h2>
            <span className="font-mono text-[11px] tabular-nums text-slate-400">{chats.length}</span>
          </div>

          {filteredChats.length === 0 ? (
            <p className="px-1 text-xs text-slate-500 dark:text-slate-400">
              {chats.length === 0 ? 'Start a new conversation below.' : 'No matching conversations.'}
            </p>
          ) : (
            <ul className="space-y-1">
              {filteredChats.map((chat) => {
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

        {/* Optional Knowledge PDFs Section */}
        <section className="border-t border-slate-200 pt-4 dark:border-slate-800">
          <div className="mb-2 flex items-center justify-between px-1">
            <button
              type="button"
              onClick={() => setDocsExpanded((v) => !v)}
              className="flex items-center gap-1.5 font-display text-xs font-semibold text-slate-700 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100"
            >
              {docsExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
              <span>PDF Library</span>
              <span className="font-mono text-[11px] font-normal tabular-nums text-slate-400">
                ({documents.length})
              </span>
            </button>

            <div className="flex items-center gap-2">
              {documents.length > 0 && docsExpanded && (
                <button
                  type="button"
                  onClick={onSelectAllDocuments}
                  className="text-[11px] font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400"
                >
                  {selectedDocumentIds.length === documents.length ? 'Clear' : 'All'}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onOpenUploadModal();
                  onCloseMobile();
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:text-indigo-700 dark:text-indigo-400"
                title="Upload PDF"
              >
                <FileUp className="h-3 w-3" />
                Add
              </button>
            </div>
          </div>

          {docsExpanded && (
            <>
              {documents.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 px-3 py-3 text-center text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  Optional: attach PDFs anytime for page-cited document analysis.
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {documents.map((doc) => {
                    const isSelected = selectedDocumentIds.includes(doc.id);
                    return (
                      <li
                        key={doc.id}
                        className={`group rounded-lg border p-2 transition-colors ${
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
                            aria-label={`Select ${doc.filename}`}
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
                                  <Eye className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeleteDocument(doc.id)}
                                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                                  title="Delete PDF"
                                  aria-label={`Delete ${doc.filename}`}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            </div>

                            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                              <FileText className="h-3 w-3 shrink-0" />
                              <span>{doc.pageCount}p</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatFileSize(doc.fileSize)}</span>
                            </div>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </section>
      </div>

      {/* Footer Actions */}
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
