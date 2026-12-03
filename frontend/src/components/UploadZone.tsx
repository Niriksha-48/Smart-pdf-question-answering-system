import { ChangeEvent, DragEvent, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, FileUp, Loader2, UploadCloud } from 'lucide-react';
import { uploadPdfs } from '../services/api';
import { DocumentItem } from '../types';

interface UploadZoneProps {
  maxFileSizeMb: number;
  onUploadSuccess: (documents: DocumentItem[]) => void;
  compact?: boolean;
}

export function UploadZone({ maxFileSizeMb, onUploadSuccess, compact = false }: UploadZoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState<'uploading' | 'processing'>('uploading');
  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [partialWarnings, setPartialWarnings] = useState<Array<{ filename: string; error: string }>>([]);
  const [successCount, setSuccessCount] = useState<number>(0);

  const validateAndUpload = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setErrorMessage(null);
    setPartialWarnings([]);
    setSuccessCount(0);

    const maxBytes = maxFileSizeMb * 1024 * 1024;
    const validFiles: File[] = [];
    const localErrors: string[] = [];

    for (const file of files) {
      const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
      if (!isPdf) {
        localErrors.push(`"${file.name}" is not a PDF file.`);
        continue;
      }
      if (file.size === 0) {
        localErrors.push(`"${file.name}" is empty (0 bytes).`);
        continue;
      }
      if (file.size > maxBytes) {
        localErrors.push(`"${file.name}" exceeds the ${maxFileSizeMb} MB limit.`);
        continue;
      }
      validFiles.push(file);
    }

    if (validFiles.length === 0) {
      setErrorMessage(localErrors.join(' '));
      return;
    }

    if (localErrors.length > 0) {
      setPartialWarnings(localErrors.map((msg) => ({ filename: 'Validation', error: msg })));
    }

    setSelectedNames(validFiles.map((f) => f.name));
    setIsUploading(true);
    setProgress(0);
    setStage('uploading');

    try {
      const result = await uploadPdfs(validFiles, (pct, currentStage) => {
        setProgress(pct);
        setStage(currentStage);
      });

      if (result.errors && result.errors.length > 0) {
        setPartialWarnings((prev) => [...prev, ...result.errors]);
      }

      if (result.documents.length > 0) {
        setSuccessCount(result.documents.length);
        onUploadSuccess(result.documents);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'PDF upload and processing failed.');
    } finally {
      setIsUploading(false);
      if (inputRef.current) {
        inputRef.current.value = '';
      }
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!isUploading) setIsDragging(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (!isUploading && e.dataTransfer.files.length > 0) {
      validateAndUpload(e.dataTransfer.files);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      validateAndUpload(e.target.files);
    }
  };

  return (
    <div className="w-full">
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,application/pdf"
        multiple
        onChange={handleFileChange}
        className="hidden"
        aria-label="Select PDF files to upload"
      />

      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`relative rounded-xl border-2 border-dashed transition-colors ${
          compact ? 'p-5' : 'p-8'
        } ${
          isDragging
            ? 'border-indigo-500 bg-indigo-50/70 dark:border-indigo-400 dark:bg-indigo-950/30'
            : 'border-slate-300 bg-white hover:border-indigo-400/80 dark:border-slate-700 dark:bg-slate-900 dark:hover:border-indigo-500/70'
        }`}
      >
        {isUploading ? (
          <div className="flex flex-col items-center py-2 text-center">
            <Loader2 className="h-8 w-8 animate-spin text-indigo-600 dark:text-indigo-400" />
            <p className="mt-3 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              {stage === 'uploading'
                ? `Uploading ${selectedNames.length === 1 ? selectedNames[0] : `${selectedNames.length} PDFs`}...`
                : 'Extracting pages, chunking text, and indexing embeddings...'}
            </p>
            <div className="mt-3 h-2 w-full max-w-sm overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full bg-indigo-600 transition-all duration-200 dark:bg-indigo-500"
                style={{ width: `${stage === 'processing' ? 100 : progress}%` }}
              />
            </div>
            <p className="mt-2 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {stage === 'uploading' ? `${progress}% uploaded` : 'Processing PDF content with Gemini embeddings'}
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-indigo-600 dark:border-slate-800 dark:bg-slate-800 dark:text-indigo-400">
              <UploadCloud className="h-5 w-5" />
            </div>

            <h3 className="mt-3 font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Drop a PDF here, or browse to upload
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Upload a single PDF or multiple PDFs (up to <span className="font-mono tabular-nums">{maxFileSizeMb} MB</span> each), including scanned PDFs.
            </p>

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              <FileUp className="h-3.5 w-3.5" />
              Upload PDF
            </button>
          </div>
        )}
      </div>

      {successCount > 0 && !isUploading && (
        <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span>
            {successCount === 1
              ? 'PDF processed successfully. Ready to Ask Questions.'
              : `${successCount} PDFs processed successfully. Ready to Ask Questions.`}
          </span>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
          <span>{errorMessage}</span>
        </div>
      )}

      {partialWarnings.length > 0 && (
        <div
          role="alert"
          className="mt-2.5 space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300"
        >
          {partialWarnings.map((w, i) => (
            <div key={i} className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>
                <strong>{w.filename}:</strong> {w.error}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
