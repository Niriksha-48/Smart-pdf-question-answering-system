# Multi-Agent AI-Powered Smart PDF Question Answering & Research Assistant

An academic & general-purpose, full-stack Multi-Agent AI Assistant web application powered by six adaptively routed AI agents and Google Gemini. It supports general knowledge, coding & debugging, logical reasoning, writing/rewriting, direct chat image analysis, deterministic mathematical calculations, multi-PDF Q&A (including scanned OCR, tables, diagrams, and equations), and live internet research.

---

## 1. Adaptive Multi-Agent System Architecture

The backend coordinates **six specialized AI agents** through a **Central Agent Orchestrator** (`backend/services/orchestrator.ts`), dynamically activating **only the agents required** for each task:

1. **Agent 1 — PDF Understanding Agent (`backend/agents/pdfUnderstandingAgent.ts`)**
   - Extracts structured text (headings, paragraphs, table columns) and detects per-page visual/math flags via `pdfjs-dist` + Gemini OCR for scanned PDFs.
   - Retrieves top-matching passages using hybrid vector (`gemini-embedding-2`) + lexical RAG and evaluates PDF evidence coverage.
2. **Agent 2 — Image & Vision Agent (`backend/agents/imageVisionAgent.ts`)**
   - Inspects **directly uploaded/pasted chat images** (screenshots, photos, charts, handwritten notes, diagrams) AND visual PDF pages sliced via `pdf-lib` using Gemini Multimodal Vision.
3. **Agent 3 — Mathematical & Equation Agent (`backend/agents/mathEquationAgent.ts`)**
   - Evaluates numerical arithmetic deterministically with a safe recursive-descent math parser (never guessing calculations), solves equations step-by-step, recognizes symbols from PDFs/images, and formats results in LaTeX (`$...$` / `$$...$$`).
4. **Agent 4 — Live Internet Research Agent (`backend/agents/internetResearchAgent.ts`)**
   - Runs **genuine live web search** (Tavily Search API, Gemini Google Search Grounding, and Wikipedia + OpenAlex scholarly fallback) with URL validation and domain ranking.
5. **Agent 5 — Reasoning & Analysis Agent (`backend/agents/reasoningAnalysisAgent.ts`)**
   - Serves both as a general-purpose AI assistant (coding, debugging, logic, rewriting, multi-turn tutoring) and as the research synthesizer combining PDF, visual, mathematical, and web findings.
6. **Agent 6 — Verification Agent (`backend/agents/verificationAgent.ts`)**
   - Audits claims against retrieved PDF passages, deterministic math computations, visual observations, and live web sources, enforcing a URL firewall against fabricated links.

### Concurrent Orchestration Flow

```
User Question
   │
   ▼
Central Agent Orchestrator (Classifies intent & streams live SSE agent_status)
   ├─► Agent 1: PDF Understanding (RAG + page visual/math metadata)
   │
   ├─► Concurrent Execution (Promise.all):
   │     ├── Agent 2: Image & Vision (when diagrams/figures apply)
   │     ├── Agent 3: Math & Equations (when equations/symbols apply)
   │     └── Agent 4: Live Internet Research (when missing from PDF / hybrid / web query)
   │
   ▼
Agent 5: Reasoning & Analysis (Original structured synthesis)
   │
   ▼
Agent 6: Verification (Factual, math, contradiction & real-URL audit)
   │
   ▼
Verified Answer + LaTeX Math + PDF Page Citations + Clickable External Sources
```

---

## 2. Key Features

- **General-Purpose AI Assistant**: Works naturally with or without uploaded PDFs—supports programming & copyable code blocks, logical reasoning, writing/rewriting, multi-turn follow-ups, and general tutoring.
- **Direct Chat Image Upload & Paste**: Attach or paste PNG/JPEG/WEBP images directly in the chat composer for multimodal visual inspection alongside PDF diagram analysis.
- **Adaptive Agent Selection**: Automatically runs only needed agents per prompt (e.g., Reasoning only for general coding; Math + Reasoning + Verification for calculations; PDF + Web + Verification for deep research).
- **Multi-PDF Upload & Scanned OCR**: Drag-and-drop multiple `.pdf` files with `%PDF-` header validation, per-page raster/vector/math detection, and Gemini OCR fallback for scanned PDFs.
- **Live Agent Activity Panel**: Real-time SSE status tracking (`Pending` / `Processing` / `Searching` / `Completed` / `Skipped` / `Unavailable`) for all six agents.
- **LaTeX Equation Rendering & Deterministic Math**: Safe recursive-descent math computation + `remark-math` + `rehype-katex` rendering in light and dark themes.
- **Genuine Live Web Search & Citations**: Clickable, URL-verified external sources displayed separately from interactive PDF Page References.
- **Study & Exam Tools**: Summarize Document, Important Questions, Find Key Points, Adaptive / Simple Words / Point-Wise / Exam modes, Regenerate, Copy Answer, and interactive PDF Page Viewer modal.
- **Persistent SQLite Storage**: Stores documents, page metadata, vector chunks, chat sessions, messages, agent traces, external citations, and verification notes.

---

## 3. Folder Structure

```
.
├── backend/                           # Backend (Node.js + Express + SQLite + Multi-Agent AI)
│   ├── .env.example                   # Backend environment template
│   ├── server.ts                      # Express API server entry point (Port 3000)
│   ├── agents/
│   │   ├── types.ts                   # Shared agent & orchestrator interfaces
│   │   ├── pdfUnderstandingAgent.ts   # Agent 1: PDF retrieval & page coverage
│   │   ├── imageVisionAgent.ts        # Agent 2: Targeted page slicing & diagram vision
│   │   ├── mathEquationAgent.ts       # Agent 3: Formula recognition & LaTeX solver
│   │   ├── internetResearchAgent.ts   # Agent 4: Live Tavily / Google Search grounding
│   │   ├── reasoningAnalysisAgent.ts  # Agent 5: Original multi-source synthesis
│   │   └── verificationAgent.ts       # Agent 6: Factual & URL firewall verification
│   ├── config/
│   │   └── env.ts                     # Loads .env / backend/.env & resolves PROJECT_ROOT
│   ├── database/
│   │   └── db.ts                      # SQLite schema & migrations
│   ├── routes/
│   │   └── api.ts                     # REST & SSE endpoints (/api/upload, /api/chat/stream, etc.)
│   └── services/
│       ├── gemini.ts                  # Server-side @google/genai client & OCR/summary helpers
│       ├── orchestrator.ts            # Central 6-agent coordinator
│       ├── pdfProcessor.ts            # pdfjs-dist extraction, visual/math scan, pdf-lib slicing
│       └── rag.ts                     # Hybrid semantic + lexical retrieval cache
├── frontend/                          # Frontend (React + TypeScript + Tailwind CSS + Vite)
│   ├── .env.example                   # Frontend environment template
│   ├── index.html                     # HTML entry point
│   └── src/
│       ├── components/
│       │   ├── AgentActivityPanel.tsx # Real-time & collapsible 6-agent trace panel
│       │   ├── ChatInterface.tsx      # Chat stream, KaTeX math, PDF & Web citations
│       │   ├── DocumentPanel.tsx      # Study tools & answer style selector
│       │   ├── PdfViewerModal.tsx     # Interactive browser PDF page viewer
│       │   ├── SettingsModal.tsx      # Preferences & light/dark mode
│       │   ├── Sidebar.tsx            # Document selector & chat history CRUD
│       │   └── UploadZone.tsx         # Drag-and-drop multi-PDF uploader
│       ├── services/
│       │   └── api.ts                 # Typed REST & SSE client
│       ├── types/
│       │   └── index.ts               # Shared frontend interfaces
│       ├── App.tsx                    # Workspace state & SSE wiring
│       ├── index.css                  # Tailwind v4, markdown, & KaTeX styles
│       └── main.tsx                   # React root mount + KaTeX CSS import
├── .env.example                       # Root environment template
├── package.json
├── tsconfig.json
├── vite.config.ts
└── README.md
```

---

## 4. Installation & Running Locally (`localhost`)

### Prerequisites
- **Node.js** v20 or v22+
- A **Google Gemini API Key** (required in backend `.env`)
- *(Optional)* A **Tavily API Key** (`TAVILY_API_KEY`) — if omitted, Live Internet Research automatically uses built-in Gemini Google Search Grounding.

### Step 1: Install Dependencies
```bash
npm install
```

### Step 2: Configure Environment Variables
```bash
cp .env.example .env
```
Edit `.env`:
```env
GEMINI_API_KEY="your_actual_gemini_api_key_here"
TAVILY_API_KEY=""
PORT=3000
MAX_FILE_SIZE_MB=25
```
> **Security Note:** Never put `GEMINI_API_KEY` or `TAVILY_API_KEY` inside `frontend/` or prefix them with `VITE_`. All secrets remain strictly inside `backend/`.

### Step 3: Start the Application Locally

**Option A — Single Command (Unified Backend + Frontend on `http://localhost:3000`)**
```bash
npm run dev
```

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
