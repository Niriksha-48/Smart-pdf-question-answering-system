import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, FileUp, Menu, Moon, Sun, Trash2, X } from 'lucide-react';
import { ChatInterface } from './components/ChatInterface';
import { DocumentPanel } from './components/DocumentPanel';
import { PdfViewerModal } from './components/PdfViewerModal';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import { UploadZone } from './components/UploadZone';
import {
  ApiError,
  clearAllChats,
  clearChatMessages,
  createChat,
  deleteChat,
  deleteDocument,
  fetchChatDetail,
  fetchChats,
  fetchDocuments,
  fetchHealth,
  generateImage,
  generateStudyContent,
  regenerateAnswer,
  sendChatQuestion,
  streamChatQuestion,
  summarizeDocuments,
  updateChat,
} from './services/api';
import {
  AgentStatusItem,
  AnswerMode,
  AppSettings,
  ChatMessage,
  ChatSummary,
  DocumentItem,
  HealthStatus,
  ImageErrorVisualArtifact,
  ImageUploadInput,
  PdfViewerTarget,
  VisualArtifact,
} from './types';

const SETTINGS_KEY = 'pdf_qa_settings_v1';

function loadInitialSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        defaultMode:
          parsed.defaultMode === 'simple' || parsed.defaultMode === 'exam' || parsed.defaultMode === 'key_points'
            ? parsed.defaultMode
            : 'standard',
        showSourcePassages: parsed.showSourcePassages !== false,
        theme: parsed.theme === 'dark' ? 'dark' : 'light',
      };
    }
  } catch {
    // Fallback to defaults
  }
  return { defaultMode: 'standard', showSourcePassages: true, theme: 'light' };
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);
  const [answerMode, setAnswerMode] = useState<AnswerMode>(() => loadInitialSettings().defaultMode);

  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [selectedDocumentIds, setSelectedDocumentIds] = useState<string[]>([]);

  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [isSending, setIsSending] = useState(false);
  const [liveAgents, setLiveAgents] = useState<AgentStatusItem[]>([]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [lastFailedRequest, setLastFailedRequest] = useState<{
    question: string;
    overrideMode?: AnswerMode;
    images?: ImageUploadInput[];
  } | null>(null);

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showUploadArea, setShowUploadArea] = useState(false);
  const [pdfViewerTarget, setPdfViewerTarget] = useState<PdfViewerTarget | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage error
    }
  }, [settings]);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [healthRes, docsRes, chatsRes] = await Promise.all([
        fetchHealth(),
        fetchDocuments(),
        fetchChats(),
      ]);
      setHealth(healthRes);
      setDocuments(docsRes.documents);
      setChats(chatsRes.chats);

      if (chatsRes.chats.length > 0) {
        const latestChat = chatsRes.chats[0];
        setActiveChatId(latestChat.id);
        const detail = await fetchChatDetail(latestChat.id);
        setMessages(detail.messages);
        const validDocIds = detail.chat.selectedDocumentIds.filter((id) =>
          docsRes.documents.some((d) => d.id === id)
        );
        setSelectedDocumentIds(validDocIds);
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? err.message
          : 'Failed to connect to the backend API. Please verify the server is running.'
      );
    }
  }, []);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  const selectedDocuments = useMemo(
    () => documents.filter((d) => selectedDocumentIds.includes(d.id)),
    [documents, selectedDocumentIds]
  );

  const refreshChatsList = async () => {
    try {
      const { chats: updated } = await fetchChats();
      setChats(updated);
    } catch {
      // Non-fatal
    }
  };

  const handleToggleDocument = async (docId: string) => {
    const next = selectedDocumentIds.includes(docId)
      ? selectedDocumentIds.filter((id) => id !== docId)
      : [...selectedDocumentIds, docId];
    setSelectedDocumentIds(next);

    if (activeChatId) {
      try {
        await updateChat(activeChatId, { selectedDocumentIds: next });
      } catch {
        // Ignore background sync failure
      }
    }
  };

  const handleSelectSingleDocument = async (docId: string) => {
    const next = [docId];
    setSelectedDocumentIds(next);

    if (activeChatId) {
      try {
        await updateChat(activeChatId, { selectedDocumentIds: next });
      } catch {
        // Ignore background sync failure
      }
    }
  };

  const handleSelectAllDocuments = async () => {
    const next =
      selectedDocumentIds.length === documents.length ? [] : documents.map((d) => d.id);
    setSelectedDocumentIds(next);

    if (activeChatId) {
      try {
        await updateChat(activeChatId, { selectedDocumentIds: next });
      } catch {
        // Ignore
      }
    }
  };

  const handleUploadSuccess = async (uploaded: DocumentItem[]) => {
    setErrorBanner(null);
    setDocuments((prev) => {
      const existingIds = new Set(uploaded.map((u) => u.id));
      return [...uploaded, ...prev.filter((d) => !existingIds.has(d.id))];
    });

    const newIds = uploaded.map((d) => d.id);
    setSelectedDocumentIds(newIds);
    setShowUploadArea(false);

    if (activeChatId) {
      try {
        await updateChat(activeChatId, { selectedDocumentIds: newIds });
      } catch {
        // Ignore
      }
    }
  };

  const handleDeleteDocument = async (docId: string) => {
    setErrorBanner(null);
    try {
      await deleteDocument(docId);
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      setSelectedDocumentIds((prev) => prev.filter((id) => id !== docId));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete document.');
    }
  };

  const handleNewChat = async () => {
    setErrorBanner(null);
    setLastFailedRequest(null);
    try {
      const { chat } = await createChat({
        title: 'New Chat',
        selectedDocumentIds,
      });
      setChats((prev) => [chat, ...prev]);
      setActiveChatId(chat.id);
      setMessages([]);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not create a new chat.');
    }
  };

  const handleSelectChat = async (chatId: string) => {
    setErrorBanner(null);
    setLastFailedRequest(null);
    try {
      const detail = await fetchChatDetail(chatId);
      setActiveChatId(detail.chat.id);
      setMessages(detail.messages);
      const validIds = detail.chat.selectedDocumentIds.filter((id) =>
        documents.some((d) => d.id === id)
      );
      setSelectedDocumentIds(validIds);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to load chat conversation.');
    }
  };

  const handleRenameChat = async (chatId: string, title: string) => {
    try {
      const { chat } = await updateChat(chatId, { title });
      setChats((prev) => prev.map((c) => (c.id === chatId ? { ...c, title: chat.title } : c)));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to rename chat.');
    }
  };

  const handleDeleteChat = async (chatId: string) => {
    try {
      await deleteChat(chatId);
      const remaining = chats.filter((c) => c.id !== chatId);
      setChats(remaining);
      if (activeChatId === chatId) {
        if (remaining.length > 0) {
          await handleSelectChat(remaining[0].id);
        } else {
          setActiveChatId(null);
          setMessages([]);
        }
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to delete chat.');
    }
  };

  const handleClearCurrentConversation = async () => {
    if (!activeChatId) return;
    try {
      await clearChatMessages(activeChatId);
      setMessages([]);
      await refreshChatsList();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to clear conversation.');
    }
  };

  const handleClearAllHistory = async () => {
    try {
      await clearAllChats();
      setChats([]);
      setActiveChatId(null);
      setMessages([]);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to clear chat history.');
    }
  };

  const handleSendMessage = async (
    question: string,
    overrideMode?: AnswerMode,
    images?: ImageUploadInput[]
  ) => {
    setErrorBanner(null);
    setLastFailedRequest(null);

    const trimmedQuestion = question.trim();
    const effectiveDisplayQuestion =
      trimmedQuestion || (images && images.length > 0 ? 'Analyze the attached image(s) and explain what they show.' : '');

    const tempUserId = `temp-user-${Date.now()}`;
    const tempAssistantId = `temp-assistant-${Date.now()}`;
    const nowIso = new Date().toISOString();

    const optimisticUser: ChatMessage = {
      id: tempUserId,
      chatId: activeChatId || 'pending',
      role: 'user',
      content: effectiveDisplayQuestion,
      sources: [],
      referencedDocumentIds: selectedDocumentIds,
      timestamp: nowIso,
      attachments: images?.map((img) => ({
        name: img.name,
        mimeType: img.mimeType,
        url: img.previewUrl || img.data,
      })),
    };

    const optimisticAssistant: ChatMessage = {
      id: tempAssistantId,
      chatId: activeChatId || 'pending',
      role: 'assistant',
      content: '',
      sources: [],
      referencedDocumentIds: selectedDocumentIds,
      timestamp: nowIso,
    };

    setMessages((prev) => [...prev, optimisticUser, optimisticAssistant]);
    setLiveAgents([]);
    setIsSending(true);

    let receivedAnyDelta = false;
    let streamCompleted = false;

    try {
      await streamChatQuestion(
        {
          chatId: activeChatId,
          question: trimmedQuestion,
          documentIds: selectedDocumentIds,
          images,
          mode: overrideMode || answerMode,
        },
        {
          onAgentUpdate: (agents) => {
            setLiveAgents(agents);
          },
          onDelta: (delta) => {
            receivedAnyDelta = true;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempAssistantId ? { ...m, content: m.content + delta } : m
              )
            );
          },
          onDone: (result) => {
            streamCompleted = true;
            setActiveChatId(result.chat.id);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === tempUserId
                  ? result.userMessage
                  : m.id === tempAssistantId
                  ? result.assistantMessage
                  : m
              )
            );
          },
        }
      );
      await refreshChatsList();
    } catch (err) {
      const canFallbackToJson =
        !receivedAnyDelta &&
        !streamCompleted &&
        (!(err instanceof ApiError) || err.code === 'INCOMPLETE_STREAM' || err.code === 'NETWORK_ERROR' || err.status === 502);

      if (canFallbackToJson) {
        try {
          const fallbackResult = await sendChatQuestion({
            chatId: activeChatId,
            question: trimmedQuestion,
            documentIds: selectedDocumentIds,
            images,
            mode: overrideMode || answerMode,
          });
          setActiveChatId(fallbackResult.chat.id);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === tempUserId
                ? fallbackResult.userMessage
                : m.id === tempAssistantId
                ? fallbackResult.assistantMessage
                : m
            )
          );
          await refreshChatsList();
          return;
        } catch (fallbackErr) {
          setMessages((prev) => prev.filter((m) => m.id !== tempUserId && m.id !== tempAssistantId));
          setLastFailedRequest({ question: trimmedQuestion, overrideMode, images });
          setErrorBanner(
            fallbackErr instanceof Error ? fallbackErr.message : 'Failed to get an answer from the AI service.'
          );
          return;
        }
      }

      setMessages((prev) => prev.filter((m) => m.id !== tempUserId && m.id !== tempAssistantId));
      setLastFailedRequest({ question: trimmedQuestion, overrideMode, images });
      setErrorBanner(err instanceof Error ? err.message : 'Failed to get an answer from the AI service.');
    } finally {
      setIsSending(false);
      setLiveAgents([]);
    }
  };

  const handleRetryLast = async () => {
    if (!lastFailedRequest) return;
    const req = lastFailedRequest;
    await handleSendMessage(req.question, req.overrideMode, req.images);
  };

  const handleRetryImage = async (messageId: string, prompt: string, artifactId: string) => {
    try {
      const result = await generateImage({
        prompt,
        messageId,
        documentIds: selectedDocumentIds,
      });

      if (result.visuals && result.visuals.length > 0) {
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== messageId) return m;
            const remaining = (m.visuals || []).filter(
              (v) => v.id !== artifactId && v.kind !== 'image_error'
            );
            const newAttachments = result.images.map((img) => ({
              name: `Generated: ${img.prompt.slice(0, 60)}`,
              mimeType: img.mimeType,
              url: img.url,
            }));
            return {
              ...m,
              visuals: [...remaining, ...result.visuals],
              attachments: [...(m.attachments || []), ...newAttachments],
              content: result.explanationHint || m.content,
            };
          })
        );
      }
    } catch (err) {
      const fallbackMsg =
        err instanceof Error ? err.message : 'Image generation is currently unavailable. Please try again.';
      const errVisuals =
        err instanceof ApiError && Array.isArray(err.details?.visuals)
          ? (err.details.visuals as VisualArtifact[])
          : [];
      const updatedErrArtifact = errVisuals.find(
        (v): v is ImageErrorVisualArtifact => v.kind === 'image_error'
      );

      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== messageId || !m.visuals) return m;
          return {
            ...m,
            visuals: m.visuals.map((v) => {
              if (v.id !== artifactId || v.kind !== 'image_error') return v;
              if (updatedErrArtifact) {
                return {
                  ...updatedErrArtifact,
                  id: v.id,
                  hasAlternativeVisual: v.hasAlternativeVisual ?? updatedErrArtifact.hasAlternativeVisual,
                  alternativeFormat: v.alternativeFormat ?? updatedErrArtifact.alternativeFormat,
                };
              }
              return {
                ...v,
                statusCode: err instanceof ApiError && err.status ? err.status : v.statusCode,
                errorMessage: fallbackMsg,
              };
            }),
          };
        })
      );
    }
  };

  const handleExplainSimpler = async (previousUserQuestion: string) => {
    await handleSendMessage(
      `Explain the answer to "${previousUserQuestion}" in simple, beginner-friendly words with an intuitive example.`,
      'simple'
    );
  };

  const handleExplainPointWise = async (previousUserQuestion: string) => {
    await handleSendMessage(
      `Give the answer to "${previousUserQuestion}" clearly point-wise in concise bullet points.`,
      'key_points'
    );
  };

  const handleExplainStepByStep = async (previousUserQuestion: string) => {
    await handleSendMessage(
      `Explain "${previousUserQuestion}" clearly step by step.`,
      'standard'
    );
  };

  const handleRegenerateLast = async () => {
    if (!activeChatId) return;
    setErrorBanner(null);
    setIsSending(true);
    try {
      const { assistantMessage } = await regenerateAnswer({
        chatId: activeChatId,
        documentIds: selectedDocumentIds,
        mode: answerMode,
      });

      setMessages((prev) => {
        const lastUserIdx = [...prev].reverse().findIndex((m) => m.role === 'user');
        if (lastUserIdx === -1) return [...prev, assistantMessage];
        const actualIdx = prev.length - 1 - lastUserIdx;
        return [...prev.slice(0, actualIdx + 1), assistantMessage];
      });
      await refreshChatsList();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to regenerate answer.');
    } finally {
      setIsSending(false);
    }
  };

  const handleSummarize = async () => {
    if (selectedDocumentIds.length === 0) {
      setErrorBanner('Select at least one PDF document to summarize.');
      return;
    }
    setErrorBanner(null);
    setBusyAction('summarize');
    try {
      const result = await summarizeDocuments({
        chatId: activeChatId,
        documentIds: selectedDocumentIds,
        detailLevel: 'detailed',
      });
      setActiveChatId(result.chat.id);
      setMessages((prev) => [...prev, result.userMessage, result.assistantMessage]);
      await refreshChatsList();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to summarize document.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateQuestions = async () => {
    if (selectedDocumentIds.length === 0) {
      setErrorBanner('Select at least one PDF document first.');
      return;
    }
    setErrorBanner(null);
    setBusyAction('questions');
    try {
      const result = await generateStudyContent({
        chatId: activeChatId,
        documentIds: selectedDocumentIds,
        mode: 'exam_questions',
      });
      setActiveChatId(result.chat.id);
      setMessages((prev) => [...prev, result.userMessage, result.assistantMessage]);
      await refreshChatsList();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to generate important questions.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleFindKeyPoints = async () => {
    if (selectedDocumentIds.length === 0) {
      setErrorBanner('Select at least one PDF document first.');
      return;
    }
    setErrorBanner(null);
    setBusyAction('keypoints');
    try {
      const result = await generateStudyContent({
        chatId: activeChatId,
        documentIds: selectedDocumentIds,
        mode: 'key_points',
      });
      setActiveChatId(result.chat.id);
      setMessages((prev) => [...prev, result.userMessage, result.assistantMessage]);
      await refreshChatsList();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to extract key points.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateSettings = (next: AppSettings) => {
    setSettings(next);
    setAnswerMode(next.defaultMode);
  };

  const activeChat = chats.find((c) => c.id === activeChatId) || null;

  return (
    <div className="flex h-screen w-full overflow-hidden bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <Sidebar
        documents={documents}
        selectedDocumentIds={selectedDocumentIds}
        onToggleDocument={handleToggleDocument}
        onSelectSingleDocument={handleSelectSingleDocument}
        onSelectAllDocuments={handleSelectAllDocuments}
        onDeleteDocument={handleDeleteDocument}
        onPreviewDocument={(doc) =>
          setPdfViewerTarget({ documentId: doc.id, filename: doc.filename, pageNumber: 1 })
        }
        onOpenUploadModal={() => setShowUploadArea(true)}
        chats={chats}
        activeChatId={activeChatId}
        onNewChat={handleNewChat}
        onSelectChat={handleSelectChat}
        onRenameChat={handleRenameChat}
        onDeleteChat={handleDeleteChat}
        onClearAllHistory={handleClearAllHistory}
        onOpenSettings={() => setSettingsOpen(true)}
        mobileOpen={mobileSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean 3-Zone Workspace Header */}
        <header className="flex items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 py-3 sm:px-6 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <h2 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {activeChat ? activeChat.title : 'New Conversation'}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {messages.length > 0 && activeChatId && (
              <button
                type="button"
                onClick={handleClearCurrentConversation}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setSettings((prev) => ({
                  ...prev,
                  theme: prev.theme === 'dark' ? 'light' : 'dark',
                }))
              }
              aria-label="Toggle color theme"
              title="Toggle light/dark theme"
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {settings.theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => setShowUploadArea((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-700 whitespace-nowrap shrink-0"
            >
              <FileUp className="h-3.5 w-3.5" />
              Attach PDF
            </button>
          </div>
        </header>

        {/* Server Gemini Configuration Warning */}
        {health && !health.geminiConfigured && (
          <div className="flex items-center gap-2.5 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-800 sm:px-6 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            <span>
              Gemini API key is not set on the server. Configure <code>GEMINI_API_KEY</code> in Settings &gt; Secrets (or <code>.env</code> locally) to enable AI responses.
            </span>
          </div>
        )}

        {/* PDF Context & Study Actions Bar (only visible when PDFs exist) */}
        <DocumentPanel
          allDocuments={documents}
          selectedDocuments={selectedDocuments}
          onToggleDocument={handleToggleDocument}
          onSelectSingleDocument={handleSelectSingleDocument}
          onSelectAllDocuments={handleSelectAllDocuments}
          onSummarize={handleSummarize}
          onGenerateQuestions={handleGenerateQuestions}
          onFindKeyPoints={handleFindKeyPoints}
          busyAction={busyAction}
        />

        {/* Chat Viewport */}
        <ChatInterface
          messages={messages}
          allDocuments={documents}
          selectedDocuments={selectedDocuments}
          onSelectSingleDocument={handleSelectSingleDocument}
          onToggleDocument={handleToggleDocument}
          onOpenUploadModal={() => setShowUploadArea(true)}
          answerMode={answerMode}
          onChangeMode={setAnswerMode}
          showSourcePassages={settings.showSourcePassages}
          isSending={isSending}
          liveAgents={liveAgents}
          busyAction={busyAction}
          errorBanner={errorBanner}
          canRetryLast={Boolean(lastFailedRequest)}
          onDismissError={() => setErrorBanner(null)}
          onRetryLast={handleRetryLast}
          onSendMessage={handleSendMessage}
          onRegenerateLast={handleRegenerateLast}
          onExplainSimpler={handleExplainSimpler}
          onExplainPointWise={handleExplainPointWise}
          onExplainStepByStep={handleExplainStepByStep}
          onOpenPdfPage={setPdfViewerTarget}
          onRetryImage={handleRetryImage}
        />
      </div>

      {/* Centered Upload PDF Modal */}
      {showUploadArea && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Upload PDF"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Upload PDF Document
              </h2>
              <button
                type="button"
                onClick={() => setShowUploadArea(false)}
                className="rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
                aria-label="Close upload dialog"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <UploadZone
              maxFileSizeMb={health?.maxFileSizeMb ?? 25}
              onUploadSuccess={handleUploadSuccess}
            />
          </div>
        </div>
      )}

      {/* Interactive PDF Page Viewer Modal */}
      <PdfViewerModal target={pdfViewerTarget} onClose={() => setPdfViewerTarget(null)} />

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        health={health}
      />
    </div>
  );
}
