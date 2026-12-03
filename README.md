# AI-Powered PDF Question Answering System (`PDF AI Assistant`)

An academic, full-stack Retrieval-Augmented Generation (RAG) web application that lets students and researchers upload PDF textbooks, lecture notes, and research papers, ask natural-language questions, and receive accurate, page-cited answers powered by Google Gemini and vector embeddings.

---

## 1. Abstract

Students frequently study from lengthy PDF textbooks, syllabus documents, and lecture slides where finding specific explanations or comparing concepts across chapters is slow. The **AI-Powered PDF Question Answering System** solves this by indexing uploaded PDF documents page-by-page into semantic vector embeddings stored locally in SQLite. When a student asks a question, the system retrieves the most relevant passages using cosine similarity and prompts the Gemini API to generate a strictly document-grounded answer with clickable page references.

## 2. Problem Statement

- Searching large PDFs with `Ctrl+F` only matches exact keywords and misses conceptual questions.
- General-purpose chatbots often hallucinate facts or rely on external memory rather than the exact textbook or notes prescribed for an exam.
- Students need fast summaries, exam-style answers, key takeaways, and verifiable page numbers so every statement can be checked directly against the source document.

## 3. Objectives

1. Extract text accurately from uploaded PDF documents while preserving 1-indexed page numbers (with Gemini multimodal OCR fallback for scanned PDFs).
2. Implement a real Retrieval-Augmented Generation (RAG) pipeline using overlapping text chunks, Gemini embeddings (`gemini-embedding-2`), and cosine similarity vector search.
3. Enforce strict factual grounding so the assistant answers solely from retrieved PDF passages and clearly states when information is missing.
4. Provide clickable source citations that open the exact referenced PDF page in an interactive browser viewer.
5. Persist documents, vector chunks, and conversation history automatically in SQLite.

## 4. Key Features

- **Real Multi-PDF Upload & Validation**: Drag-and-drop or browse multiple `.pdf` files with magic-byte validation, file-size enforcement, live upload progress, and deletion.
- **Page-Wise Text Extraction & Scanned PDF OCR**: Extracts page-numbered text via `pdfjs-dist` and automatically falls back to Gemini multimodal OCR when a PDF is scanned/image-only.
- **Semantic Vector Search (RAG)**: Splits pages into overlapping chunks, computes embeddings using `gemini-embedding-2`, and retrieves the most relevant passages across one or multiple selected PDFs.
- **Context-Aware Follow-Up Questions**: Rewrites follow-up queries using recent conversation history so multi-turn Q&A works naturally.
- **Adaptive Answer Formatting**:
  - Direct concise answers for factual questions
  - Markdown comparison tables for comparison questions
  - Numbered steps for procedures
  - **Simple Words** mode & **Exam Answer** mode
- **Presentation & Study Tools**:
  - **Summarize Document** (real Gemini synthesis across document pages)
  - **Generate Important Questions** (short-answer, long-answer, and revision checkpoints)
  - **Find Key Points**
  - **Document-Grounded Suggested Questions** generated automatically upon upload
- **Clickable Interactive PDF Page Viewer**: Click any source citation (`filename.pdf · Page 4`) to inspect that exact page inside the built-in PDF viewer.
- **Persistent Chat Workspace**: New chat, rename chat, delete chat, clear conversation, copy answer, regenerate answer, and light/dark theme toggle.

## 5. Technology Stack

- **Frontend**: React 19, TypeScript, Tailwind CSS v4, Lucide Icons, `react-markdown` + `remark-gfm`, `pdfjs-dist` (client canvas page viewer)
- **Backend**: Node.js, Express, TypeScript (`tsx`), Multer (multipart PDF uploads)
- **AI & Embeddings**: `@google/genai` SDK (`gemini-4-hydrogen` for grounded Q&A, OCR, summarization, and study questions; `gemini-embedding-2` for vector embeddings)
- **PDF Processing**: `pdfjs-dist` (server-side page-wise extraction) + Gemini multimodal PDF OCR
- **Database**: SQLite (`better-sqlite3`) with automatic schema initialization

## 6. System Architecture

```
+-------------------+        REST API (/api/*)        +---------------------------+
|   React + TS UI   | <-----------------------------> |   Express Backend Server  |
| - UploadZone      |                                 | - Multer PDF Validation   |
| - Sidebar / Chats |                                 | - pdfjs-dist Page Parser  |
| - ChatInterface   |                                 | - Chunking + RAG Search   |
| - PDF Page Viewer |                                 +-------------+-------------+
+-------------------+                                               |
                                                  +-----------------+-----------------+
                                                  |                                   |
                                        +---------v---------+               +---------v---------+
                                        |  SQLite Database  |               |   Google Gemini   |
                                        | - documents       |               | - gemini-embedding-2
                                        | - document_chunks |               | - gemini-4-hydrogen
                                        | - chats/messages  |               +-------------------+
                                        +-------------------+
```

## 7. How the RAG Workflow Works

1. **Upload & Validation**: The user uploads one or more PDFs. The backend validates the file extension, size limit, and `%PDF-` header.
2. **Page-Wise Extraction**: Each page is parsed in order, preserving its exact page number (`1..N`). If negligible text exists (scanned PDF), Gemini multimodal OCR extracts page-by-page text.
3. **Overlapping Chunking**: Each page's text is split into ~950-character chunks with ~180-character overlap at sentence boundaries so ideas aren't cut off mid-sentence.
4. **Vector Embedding**: Each chunk is embedded via `gemini-embedding-2` and stored alongside its page number in SQLite (`document_chunks`).
5. **Semantic Retrieval**: When a question is asked, follow-up references are resolved, the query is embedded, and cosine similarity ranks chunks across the selected PDFs.
6. **Grounded Generation**: Top passages and conversation history are sent to `gemini-4-hydrogen` with strict grounding rules. If evidence is insufficient, the model responds: `"I couldn't find sufficient information to answer this question in the uploaded PDF."`
7. **Citation & Verification**: The UI displays the answer alongside clickable source cards (`Document Name`, `Page X`, and passage snippet).

## 8. Folder Structure

```
.
├── backend/                           # Backend (Node.js + Express + SQLite + RAG + Gemini)
│   ├── .env.example                   # Backend environment template
│   ├── server.ts                      # Express API server entry point (Port 3000)
│   ├── config/
│   │   └── env.ts                     # Loads root .env / backend/.env & resolves PROJECT_ROOT
│   ├── database/
│   │   └── db.ts                      # SQLite initialization & schema
│   ├── routes/
│   │   └── api.ts                     # REST & SSE endpoints (/api/upload, /api/chat/stream, etc.)
│   └── services/
│       ├── gemini.ts                  # Server-side @google/genai client & prompts
│       ├── pdfProcessor.ts            # PDF validation, page extraction, OCR, chunking
│       └── rag.ts                     # Cosine similarity + lexical hybrid RAG retrieval
├── frontend/                          # Frontend (React + TypeScript + Tailwind CSS + Vite)
│   ├── .env.example                   # Frontend environment template
│   ├── index.html                     # HTML entry point
│   └── src/
│       ├── components/
│       │   ├── ChatInterface.tsx      # Chat stream, markdown, citations, input bar
│       │   ├── DocumentPanel.tsx      # Study tools & answer style selector
│       │   ├── PdfViewerModal.tsx     # Interactive browser PDF page viewer
│       │   ├── SettingsModal.tsx      # Preferences & light/dark mode
│       │   ├── Sidebar.tsx            # Document selector & chat history CRUD
│       │   └── UploadZone.tsx         # Drag-and-drop multi-PDF uploader
│       ├── services/
│       │   └── api.ts                 # Typed frontend REST & SSE client
│       ├── types/
│       │   └── index.ts               # Shared TypeScript interfaces
│       ├── App.tsx                    # Main workspace state & orchestration
│       ├── index.css                  # Tailwind v4 & markdown typography styles
│       └── main.tsx                   # React root mount
├── .env.example                       # Root environment template
├── .gitignore
├── package.json
├── tsconfig.json
├── vite.config.ts
└── README.md
```

## 9. Installation & Running on Your Laptop

### Prerequisites
- **Node.js** v20 or v22+
- A **Google Gemini API Key** (from Google AI Studio)

### Step 1: Install Dependencies
```bash
npm install
```

### Step 2: Configure Environment Variables
Copy `.env.example` to `.env` (or `backend/.env.example` to `backend/.env`) and add your Gemini API key:
```bash
cp .env.example .env
```
Edit `.env`:
```env
GEMINI_API_KEY="your_actual_gemini_api_key_here"
PORT=3000
MAX_FILE_SIZE_MB=25
```
> Security Note: Never place `GEMINI_API_KEY` inside `frontend/` or prefix it with `VITE_`. It is read strictly inside `backend/`.

### Step 3: Start the Application Locally

**Option A — Single Command (Recommended for Demo)**
```bash
npm run dev
```
Starts the Express REST API backend (`backend/server.ts`) and serves the Vite React frontend (`frontend/`) together on `http://localhost:3000`.

**Option B — Separate Backend & Frontend Terminals**
Terminal 1 (Backend API on `http://localhost:3000`):
```bash
npm run dev:backend
```
Terminal 2 (Frontend Vite UI on `http://localhost:5173`, proxying `/api/*` to `http://localhost:3000`):
```bash
npm run dev:frontend
```

### Step 4: Production Build & Start
```bash
npm run build
NODE_ENV=production npm start
```

## 10. REST API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Checks server, SQLite connection, and Gemini key status |
| `POST` | `/api/upload` | Uploads, validates, extracts, chunks, and embeds PDFs |
| `GET` | `/api/documents` | Lists all uploaded PDFs and metadata |
| `GET` | `/api/documents/:id` | Gets metadata and chunk count for one PDF |
| `GET` | `/api/documents/:id/file` | Streams the stored PDF for page-level preview |
| `DELETE` | `/api/documents/:id` | Deletes a PDF, its chunks, and disk file |
| `POST` | `/api/chat` | Runs RAG retrieval + Gemini grounded Q&A |
| `POST` | `/api/chat/regenerate` | Regenerates the latest assistant answer |
| `POST` | `/api/summarize` | Summarizes selected PDFs using Gemini |
| `POST` | `/api/generate-questions` | Generates exam questions or key points from PDFs |
| `GET` | `/api/chats` | Lists saved conversations |
| `POST` | `/api/chats` | Creates a new chat session |
| `GET` | `/api/chats/:id` | Loads a chat and its persisted messages |
| `PUT` | `/api/chats/:id` | Renames a chat or updates selected documents |
| `DELETE` | `/api/chats/:id` | Deletes a specific chat |
| `DELETE` | `/api/chats/:id/messages` | Clears messages in a chat |
| `DELETE` | `/api/chats` | Clears all chat history |

## 11. Troubleshooting

- **"Gemini API key is missing"**: Ensure `.env` exists in the project root with `GEMINI_API_KEY` set (or configured in Settings > Secrets when hosted), then restart the server.
- **"Only PDF files are supported"**: Upload files with `.pdf` extension and valid PDF headers.
- **"Scanned PDF could not be extracted"**: If a PDF has zero selectable text, the backend attempts Gemini OCR automatically (up to 18 MB). Very blurry or blank scans will return a clear extraction error rather than hallucinating content.
- **Port 3000 already in use**: Set `PORT=3001` in `.env` and restart.

## 12. How to Demonstrate in Your College Viva

1. **Upload a real syllabus or textbook chapter PDF** via drag-and-drop and point out the live extraction, page count, and `"Ready to Ask Questions"` status.
2. **Click a suggested question** generated dynamically from your uploaded PDF.
3. **Ask a specific question & a follow-up** (e.g., *"Explain that in simple words"* or *"Compare X and Y"* to show comparison table formatting).
4. **Click a Source Reference (`Page X`)** below the AI's answer to open the interactive PDF Page Viewer directly to that page—proving the citation is real.
5. **Ask an out-of-scope question** (something NOT in the PDF) to demonstrate strict anti-hallucination behavior (`"I couldn't find sufficient information to answer this question in the uploaded PDF."`).
6. **Click `Summarize Document` or `Important Questions`** to showcase exam-preparation features, and refresh the browser to prove SQLite persistence.
