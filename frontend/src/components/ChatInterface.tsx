import { ChangeEvent, ClipboardEvent, FormEvent, KeyboardEvent, ReactNode, useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import {
  AlertCircle,
  AlertTriangle,
  BookOpenText,
  Calculator,
  Check,
  Code2,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  ImagePlus,
  Lightbulb,
  ListChecks,
  Loader2,
  PenLine,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { apiUrl } from '../services/api';
import { AgentStatusItem, AnswerMode, ChatMessage, DocumentItem, ImageUploadInput, PdfViewerTarget } from '../types';
import { AgentActivityPanel } from './AgentActivityPanel';
import { UploadZone } from './UploadZone';

interface ChatInterfaceProps {
  messages: ChatMessage[];
  allDocuments: DocumentItem[];
  selectedDocuments: DocumentItem[];
  onSelectSingleDocument: (docId: string) => void;
  onToggleDocument: (docId: string) => void;
  maxFileSizeMb: number;
  answerMode: AnswerMode;
  showSourcePassages: boolean;
  isSending: boolean;
  liveAgents: AgentStatusItem[];
  busyAction: string | null;
  errorBanner: string | null;
  onDismissError: () => void;
  onSendMessage: (question: string, overrideMode?: AnswerMode, images?: ImageUploadInput[]) => void;
  onRegenerateLast: () => void;
  onExplainSimpler: (previousUserQuestion: string) => void;
  onExplainPointWise: (previousUserQuestion: string) => void;
  onUploadSuccess: (docs: DocumentItem[]) => void;
  onOpenPdfPage: (target: PdfViewerTarget) => void;
}

const GENERAL_STARTERS = [
  {
    label: 'Coding & Debugging',
    prompt: 'Write a clean Python function to check whether a string is a valid palindrome, ignoring punctuation and case, and explain its time complexity.',
    icon: Code2,
  },
  {
    label: 'Math & Calculations',
    prompt: 'Calculate (125 * 48) + sqrt(144) and solve 2x^2 - 7x + 3 = 0 step by step.',
    icon: Calculator,
  },
  {
    label: 'Live Web Research',
    prompt: 'Who won the 2024 Nobel Prize in Physics and what scientific contributions earned the award?',
    icon: Globe,
  },
  {
    label: 'Writing & Reasoning',
    prompt: 'Break down the key trade-offs between microservices and a modular monolith for a 6-person engineering team.',
    icon: PenLine,
  },
];

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);
const MAX_ATTACHED_IMAGES = 4;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function isSafeHttpUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function resolveAttachmentSrc(rawUrl: string): string {
  if (rawUrl.startsWith('data:image/') || rawUrl.startsWith('blob:')) return rawUrl;
  if (rawUrl.startsWith('/api/')) return apiUrl(rawUrl);
  return rawUrl;
}

function formatSourceTypeLabel(type: string): string {
  switch (type) {
    case 'academic':
      return 'Academic';
    case 'documentation':
      return 'Official Docs';
    case 'educational':
      return 'Educational';
    default:
      return 'Web Source';
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function extractRawCodeText(children: ReactNode): string {
  if (typeof children === 'string') return children;
  if (Array.isArray(children)) return children.map(extractRawCodeText).join('');
  if (children && typeof children === 'object' && 'props' in children) {
    const props = (children as { props?: { children?: ReactNode } }).props;
    return extractRawCodeText(props?.children);
  }
  return '';
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard fallback ignored safely
    }
  };

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-slate-200 bg-slate-950 dark:border-slate-700">
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-3 py-1.5 text-[11px] text-slate-300">
        <span className="font-mono">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopyCode}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white whitespace-nowrap shrink-0"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-emerald-400" />
              Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              Copy code
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 text-xs leading-relaxed text-slate-100">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function ChatInterface({
  messages,
  allDocuments,
  selectedDocuments,
  onSelectSingleDocument,
  onToggleDocument,
  maxFileSizeMb,
  answerMode,
  showSourcePassages,
  isSending,
  liveAgents,
  busyAction,
  errorBanner,
  onDismissError,
  onSendMessage,
  onRegenerateLast,
  onExplainSimpler,
  onExplainPointWise,
  onUploadSuccess,
  onOpenPdfPage,
}: ChatInterfaceProps) {
  const [input, setInput] = useState('');
  const [pendingImages, setPendingImages] = useState<ImageUploadInput[]>([]);
  const [imageError, setImageError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending, busyAction, liveAgents]);

  const appendImageFiles = async (files: FileList | File[]) => {
    setImageError(null);
    const list = Array.from(files);
    if (list.length === 0) return;

    const remainingSlots = MAX_ATTACHED_IMAGES - pendingImages.length;
    if (remainingSlots <= 0) {
      setImageError(`You can attach up to ${MAX_ATTACHED_IMAGES} images per message.`);
      return;
    }

    const accepted: ImageUploadInput[] = [];
    for (const file of list.slice(0, remainingSlots)) {
      const mime = file.type.toLowerCase();
      if (!ALLOWED_IMAGE_MIMES.has(mime)) {
        setImageError('Only PNG, JPEG, and WEBP images are supported.');
        continue;
      }
      if (file.size > MAX_IMAGE_BYTES) {
        setImageError(`"${file.name}" exceeds the 6 MB image attachment limit.`);
        continue;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        accepted.push({
          name: file.name || 'image.png',
          mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime,
          data: dataUrl,
          previewUrl: dataUrl,
        });
      } catch {
        setImageError(`Failed to read image "${file.name}".`);
      }
    }

    if (accepted.length > 0) {
      setPendingImages((prev) => [...prev, ...accepted]);
    }
  };

  const handleImageFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      await appendImageFiles(e.target.files);
      e.target.value = '';
    }
  };

  const handlePaste = async (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = items
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((f): f is File => Boolean(f));

    if (imageFiles.length > 0) {
      e.preventDefault();
      await appendImageFiles(imageFiles);
    }
  };

  const submitCurrentPrompt = () => {
    const trimmed = input.trim();
    if ((!trimmed && pendingImages.length === 0) || isSending || Boolean(busyAction)) return;
    const imagesToSend = pendingImages.length > 0 ? [...pendingImages] : undefined;
    setInput('');
    setPendingImages([]);
    setImageError(null);
    onSendMessage(trimmed, undefined, imagesToSend);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    submitCurrentPrompt();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitCurrentPrompt();
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Clipboard fallback ignored safely
    }
  };

  const suggestedQuestions = selectedDocuments
    .flatMap((doc) => doc.suggestedQuestions || [])
    .slice(0, 4);

  const lastAssistantIndex = [...messages].reverse().findIndex((m) => m.role === 'assistant');
  const actualLastAssistantIdx = lastAssistantIndex === -1 ? -1 : messages.length - 1 - lastAssistantIndex;
  const hasStreamingContent = messages.some((m) => m.id.startsWith('temp-assistant-') && m.content.length > 0);
  const canSubmit = Boolean(input.trim() || pendingImages.length > 0) && !isSending && !busyAction;

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-slate-50 dark:bg-slate-950">
      {/* Main Scrollable Chat & Welcome Viewport */}
      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">
        <div className="mx-auto max-w-4xl">
          {/* Welcome / Empty Conversation State */}
          {messages.length === 0 ? (
            <div className="py-5 sm:py-8">
              <div className="mx-auto max-w-2xl text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-600 dark:border-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-400">
                  <BookOpenText className="h-6 w-6" />
                </div>
                <h1 className="mt-4 font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-slate-100">
                  Multi-Agent AI &amp; PDF Research Assistant
                </h1>
                <p className="mt-2 text-sm text-slate-600 sm:text-base dark:text-slate-400">
                  Ask general knowledge, coding, math, or visual image questions directly—or upload PDFs for cited multi-document research.
                </p>
              </div>

              {/* General AI Starter Capabilities (works even with zero PDFs) */}
              {selectedDocuments.length === 0 && (
                <div className="mx-auto mt-7 max-w-2xl">
                  <div className="mb-2.5 flex items-center justify-between text-xs">
                    <span className="font-display font-semibold text-slate-700 dark:text-slate-300">
                      Try General AI Capabilities
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Attach an image or ask any question below
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {GENERAL_STARTERS.map((starter) => {
                      const Icon = starter.icon;
                      return (
                        <button
                          key={starter.label}
                          type="button"
                          disabled={isSending || Boolean(busyAction)}
                          onClick={() => onSendMessage(starter.prompt)}
                          className="rounded-xl border border-slate-200 bg-white p-3.5 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/40 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/30"
                        >
                          <div className="flex items-center gap-2 font-display text-xs font-semibold text-slate-900 dark:text-slate-100">
                            <Icon className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                            <span>{starter.label}</span>
                          </div>
                          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                            {starter.prompt}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Drag-and-drop PDF Upload Area */}
              <div className="mx-auto mt-7 max-w-2xl">
                <UploadZone maxFileSizeMb={maxFileSizeMb} onUploadSuccess={onUploadSuccess} />
              </div>

              {/* Quick Wished-PDF Selector on Welcome Screen */}
              {allDocuments.length > 0 && (
                <div className="mx-auto mt-7 max-w-2xl">
                  <div className="mb-2.5 flex items-center justify-between text-xs">
                    <span className="font-display font-semibold text-slate-700 dark:text-slate-300">
                      Choose Your PDF to Query
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      Click a card to focus on that PDF, or check multiple
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {allDocuments.map((doc) => {
                      const isSelected = selectedDocuments.some((s) => s.id === doc.id);

                      return (
                        <div
                          key={doc.id}
                          className={`flex items-center gap-2.5 rounded-xl border p-3 transition-colors ${
                            isSelected
                              ? 'border-indigo-500 bg-indigo-50/60 dark:border-indigo-500 dark:bg-indigo-950/40'
                              : 'border-slate-200 bg-white hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-700'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onToggleDocument(doc.id)}
                            aria-pressed={isSelected}
                            aria-label={`Include ${doc.filename}`}
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors ${
                              isSelected
                                ? 'border-indigo-600 bg-indigo-600 text-white'
                                : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800'
                            }`}
                          >
                            {isSelected && <Check className="h-3 w-3" />}
                          </button>

                          <button
                            type="button"
                            onClick={() => onSelectSingleDocument(doc.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {doc.filename}
                            </div>
                            <div className="mt-0.5 text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                              {doc.pageCount} pages
                              {doc.visualPageCount ? ` · ${doc.visualPageCount} visual` : ''}
                              {doc.mathPageCount ? ` · ${doc.mathPageCount} math` : ''}
                              {' · Ready'}
                            </div>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Document-Grounded Suggested Questions */}
              {selectedDocuments.length > 0 && suggestedQuestions.length > 0 && (
                <div className="mx-auto mt-7 max-w-2xl">
                  <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <Lightbulb className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                    <span>Suggested Questions from Your Selected PDF</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {suggestedQuestions.map((q, idx) => (
                      <button
                        key={idx}
                        type="button"
                        disabled={isSending || Boolean(busyAction)}
                        onClick={() => onSendMessage(q)}
                        className="rounded-xl border border-slate-200 bg-white p-3.5 text-left text-xs font-medium leading-relaxed text-slate-700 transition-colors hover:border-indigo-300 hover:bg-indigo-50/50 hover:text-indigo-900 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-indigo-600 dark:hover:bg-indigo-950/30 dark:hover:text-indigo-200"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* Active Conversation Messages */
            <div className="space-y-6">
              {messages.map((msg, idx) => {
                const isUser = msg.role === 'user';
                const isLastAssistant = idx === actualLastAssistantIdx;
                const precedingUserMsg =
                  !isUser
                    ? [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')
                    : undefined;

                if (isUser) {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] sm:max-w-2xl">
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="mb-2 flex flex-wrap justify-end gap-2">
                            {msg.attachments.map((att, aIdx) => (
                              <div
                                key={`${att.url}-${aIdx}`}
                                className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"
                              >
                                <img
                                  src={resolveAttachmentSrc(att.url)}
                                  alt={att.name}
                                  referrerPolicy="no-referrer"
                                  className="h-32 w-auto max-w-[220px] object-cover"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="rounded-2xl rounded-tr-sm bg-indigo-600 px-4 py-3 text-sm leading-relaxed text-white shadow-xs">
                          {msg.content}
                        </div>
                        <div className="mt-1 text-right font-mono text-[11px] tabular-nums text-slate-400">
                          {formatTime(msg.timestamp)}
                        </div>
                      </div>
                    </div>
                  );
                }

                if (!msg.content) return null;

                const validExternalSources = (msg.externalSources || []).filter((s) => isSafeHttpUrl(s.url));
                const hasCaveats =
                  msg.verification &&
                  (msg.verification.contradictions.length > 0 || msg.verification.unverifiedClaims.length > 0);

                return (
                  <div key={msg.id} className="flex justify-start">
                    <div className="w-full max-w-3xl rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                      {/* Multi-Agent Activity Trace */}
                      {msg.agentTrace && msg.agentTrace.length > 0 && (
                        <AgentActivityPanel agents={msg.agentTrace} live={false} />
                      )}

                      {/* Verified Markdown + KaTeX + Code Answer */}
                      <div className="markdown-body text-slate-800 dark:text-slate-200">
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm, remarkMath]}
                          rehypePlugins={[rehypeKatex]}
                          components={{
                            a: ({ href, children }) => {
                              if (!isSafeHttpUrl(href)) {
                                return <span>{children}</span>;
                              }
                              return (
                                <a href={href} target="_blank" rel="noopener noreferrer">
                                  {children}
                                </a>
                              );
                            },
                            pre: ({ children }) => {
                              let lang = 'code';
                              if (
                                children &&
                                typeof children === 'object' &&
                                'props' in children &&
                                typeof (children as { props?: { className?: string } }).props?.className === 'string'
                              ) {
                                const cls = (children as { props: { className: string } }).props.className;
                                const m = cls.match(/language-([a-z0-9_+-]+)/i);
                                if (m) lang = m[1];
                              }
                              const rawCode = extractRawCodeText(children).replace(/\n$/, '');
                              return <CodeBlock language={lang} code={rawCode} />;
                            },
                          }}
                        >
                          {msg.content}
                        </ReactMarkdown>
                      </div>

                      {/* Verification & Uncertainty Notes (shown only when relevant caveats exist) */}
                      {hasCaveats && msg.verification && (
                        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                          <div className="flex items-center gap-1.5 font-display font-semibold">
                            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                            <span>Verification Notes</span>
                          </div>
                          {msg.verification.contradictions.length > 0 && (
                            <ul className="mt-1.5 list-disc space-y-1 pl-4">
                              {msg.verification.contradictions.map((c, i) => (
                                <li key={i}>{c}</li>
                              ))}
                            </ul>
                          )}
                          {msg.verification.unverifiedClaims.length > 0 && (
                            <ul className="mt-1.5 list-disc space-y-1 pl-4">
                              {msg.verification.unverifiedClaims.map((u, i) => (
                                <li key={i}>Unverified / uncertain: {u}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}

                      {/* PDF Page References Section */}
                      {msg.sources && msg.sources.length > 0 && (
                        <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
                          <h4 className="flex items-center gap-1.5 font-display text-xs font-semibold text-slate-700 dark:text-slate-300">
                            <FileText className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                            <span>PDF Page References</span>
                          </h4>
                          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {msg.sources.map((src, sIdx) => (
                              <button
                                key={`${src.documentId}-${src.pageNumber}-${sIdx}`}
                                type="button"
                                onClick={() =>
                                  onOpenPdfPage({
                                    documentId: src.documentId,
                                    filename: src.filename,
                                    pageNumber: src.pageNumber,
                                  })
                                }
                                className="group rounded-lg border border-slate-200 bg-slate-50 p-3 text-left transition-colors hover:border-indigo-300 hover:bg-indigo-50/40 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-indigo-700"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-slate-900 dark:text-slate-100">
                                    <FileText className="h-3.5 w-3.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
                                    <span className="truncate">{src.filename}</span>
                                  </div>
                                  <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] font-medium tabular-nums text-indigo-600 dark:text-indigo-400">
                                    Page {src.pageNumber}
                                    <ExternalLink className="h-3 w-3 opacity-70 group-hover:opacity-100" />
                                  </span>
                                </div>
                                {showSourcePassages && src.passage && (
                                  <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                                    {src.passage}
                                  </p>
                                )}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* External Web Sources & Citations Section */}
                      {validExternalSources.length > 0 && (
                        <div className="mt-4 border-t border-slate-200 pt-4 dark:border-slate-800">
                          <h4 className="flex items-center gap-1.5 font-display text-xs font-semibold text-slate-700 dark:text-slate-300">
                            <Globe className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                            <span>External Sources &amp; Citations</span>
                          </h4>
                          <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {validExternalSources.map((src, sIdx) => (
                              <a
                                key={`${src.url}-${sIdx}`}
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="group block rounded-lg border border-slate-200 bg-slate-50 p-3 text-left transition-colors hover:border-emerald-300 hover:bg-emerald-50/30 dark:border-slate-800 dark:bg-slate-950/60 dark:hover:border-emerald-700"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <span className="line-clamp-1 text-xs font-medium text-slate-900 group-hover:text-emerald-700 dark:text-slate-100 dark:group-hover:text-emerald-300">
                                    {src.title}
                                  </span>
                                  <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-slate-400 group-hover:text-emerald-600 dark:group-hover:text-emerald-400" />
                                </div>
                                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                  <span className="truncate font-mono">{src.domain}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="shrink-0">{formatSourceTypeLabel(src.sourceType)}</span>
                                </div>
                                {showSourcePassages && src.snippet && (
                                  <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                                    {src.snippet}
                                  </p>
                                )}
                              </a>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Message Footer Actions */}
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800/80">
                        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-slate-400">
                          <span>{formatTime(msg.timestamp)}</span>
                          {msg.verification && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                                <ShieldCheck className="h-3 w-3" />
                                {msg.verification.confidence} confidence
                              </span>
                            </>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopy(msg.id, msg.content)}
                            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 whitespace-nowrap shrink-0"
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                Copy Answer
                              </>
                            )}
                          </button>

                          {precedingUserMsg && (
                            <>
                              <button
                                type="button"
                                disabled={isSending || Boolean(busyAction)}
                                onClick={() => onExplainSimpler(precedingUserMsg.content)}
                                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-indigo-950/40 dark:hover:text-indigo-300 whitespace-nowrap shrink-0"
                              >
                                <Sparkles className="h-3.5 w-3.5" />
                                Explain in Simple Words
                              </button>
                              <button
                                type="button"
                                disabled={isSending || Boolean(busyAction)}
                                onClick={() => onExplainPointWise(precedingUserMsg.content)}
                                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-indigo-950/40 dark:hover:text-indigo-300 whitespace-nowrap shrink-0"
                              >
                                <ListChecks className="h-3.5 w-3.5" />
                                In Points
                              </button>
                            </>
                          )}

                          {isLastAssistant && (
                            <button
                              type="button"
                              disabled={isSending || Boolean(busyAction)}
                              onClick={onRegenerateLast}
                              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100 whitespace-nowrap shrink-0"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              Regenerate
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              {/* Live Multi-Agent Orchestrator Status Panel */}
              {isSending && !hasStreamingContent && liveAgents.length > 0 && (
                <div className="flex justify-start">
                  <AgentActivityPanel agents={liveAgents} live={true} />
                </div>
              )}

              {(busyAction || (isSending && !hasStreamingContent && liveAgents.length === 0)) && (
                <div className="flex justify-start">
                  <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4 text-xs font-medium text-slate-600 shadow-xs dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                    <Loader2 className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400" />
                    <span>
                      {busyAction === 'summarize'
                        ? 'Reading PDF pages and generating summary with Gemini...'
                        : busyAction === 'questions'
                        ? 'Generating important study questions from your PDF...'
                        : busyAction === 'keypoints'
                        ? 'Extracting key points from your PDF...'
                        : 'Coordinating adaptive multi-agent analysis...'}
                    </span>
                  </div>
                </div>
              )}

              <div ref={endRef} />
            </div>
          )}
        </div>
      </div>

      {/* Sticky Bottom Chat Input Box */}
      <div className="border-t border-slate-200 bg-white px-4 py-3.5 sm:px-6 dark:border-slate-800 dark:bg-slate-900">
        {errorBanner && (
          <div
            role="alert"
            className="mx-auto mb-3 flex max-w-4xl items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
              <span>{errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={onDismissError}
              className="shrink-0 font-medium text-red-700 hover:underline dark:text-red-300"
            >
              Dismiss
            </button>
          </div>
        )}
        <form onSubmit={handleSubmit} className="mx-auto max-w-4xl">
          {imageError && (
            <div className="mb-2 flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300">
              <span>{imageError}</span>
              <button
                type="button"
                onClick={() => setImageError(null)}
                className="ml-3 font-medium hover:underline"
              >
                Dismiss
              </button>
            </div>
          )}

          {pendingImages.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-2">
              {pendingImages.map((img, idx) => (
                <div
                  key={`${img.name}-${idx}`}
                  className="group relative overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-950"
                >
                  <img
                    src={img.previewUrl || img.data}
                    alt={img.name}
                    referrerPolicy="no-referrer"
                    className="h-16 w-16 object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setPendingImages((prev) => prev.filter((_, pIdx) => pIdx !== idx))}
                    aria-label={`Remove ${img.name}`}
                    className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-slate-900/80 text-white transition-colors hover:bg-slate-900"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <input
            ref={imageInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            onChange={handleImageFileChange}
            className="hidden"
          />

          <div className="flex items-end gap-2 rounded-xl border border-slate-300 bg-slate-50 p-2 focus-within:border-indigo-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-950 dark:focus-within:border-indigo-400 dark:focus-within:bg-slate-900">
            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              disabled={isSending || Boolean(busyAction) || pendingImages.length >= MAX_ATTACHED_IMAGES}
              title="Attach image for visual analysis (PNG, JPEG, WEBP — or paste image)"
              aria-label="Attach image"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-40 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
            >
              <ImagePlus className="h-4 w-4" />
            </button>

            <textarea
              rows={1}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              onPaste={handlePaste}
              placeholder={
                pendingImages.length > 0
                  ? 'Ask a question about the attached image(s)...'
                  : selectedDocuments.length === 0
                  ? 'Ask anything—coding, math, reasoning, web research, or paste/attach an image...'
                  : `Ask about ${
                      selectedDocuments.length === 1
                        ? selectedDocuments[0].filename
                        : `${selectedDocuments.length} selected PDFs`
                    }, or any general AI question...`
              }
              className="max-h-36 min-h-[40px] flex-1 resize-none bg-transparent px-1 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500"
            />
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-xs font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <Send className="h-3.5 w-3.5" />
              Send
            </button>
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span>
              Adaptive multi-agent AI: general reasoning, coding, vision, math evaluator, PDFs, and live web verification.
            </span>
            <span className="tabular-nums">
              Mode:{' '}
              {answerMode === 'simple'
                ? 'Simple Words'
                : answerMode === 'key_points'
                ? 'Point-Wise'
                : answerMode === 'exam'
                ? 'Exam Answer'
                : 'Adaptive'}
            </span>
          </div>
        </form>
      </div>
    </div>
  );
}
