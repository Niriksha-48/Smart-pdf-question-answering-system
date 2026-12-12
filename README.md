# General-Purpose Multi-Agent AI & Smart PDF Research Assistant

An advanced, general-purpose Multi-Agent AI Assistant (inspired by ChatGPT) combined with full multi-PDF question answering and research capabilities, powered by Google Gemini and **10 selectively routed AI agents**. It works natively with or without PDF uploads across general knowledge, beginner-friendly teaching, advanced mathematics & calculus, coding & debugging, vision analysis, live internet research, image generation, and cited PDF analysis.

---

## 1. Adaptive 10-Agent System Architecture

The backend coordinates **10 specialized agents** through a **Main Orchestrator Agent** (`backend/services/orchestrator.ts`), dynamically selecting **only the agents required** for each request:

1. **Agent 1 — Main Orchestrator Agent (`backend/services/orchestrator.ts`)**: Classifies intent, builds a `QuestionPlan`, routes selectively, and runs independent specialists concurrently.
2. **Agent 2 — PDF Understanding Agent (`backend/agents/pdfUnderstandingAgent.ts`)**: Extracts structured PDF text, tables, per-page visual/math flags, and OCR for scanned PDFs with hybrid semantic + lexical RAG.
3. **Agent 3 — Teaching & Simplification Agent (`backend/agents/teachingAgent.ts`)**: Breaks down difficult academic or PDF topics into intuitive, beginner-friendly explanations, analogies, and exam-ready takeaways.
4. **Agent 4 — Mathematics & Equation Agent (`backend/agents/mathEquationAgent.ts` + `backend/services/mathEngine.ts`)**: Uses `mathjs` + `nerdamer` for deterministic and symbolic computation (arithmetic, algebra, calculus derivatives/integrals/limits, matrices/eigenvalues, statistics, combinatorics, unit conversions) alongside LaTeX formatting and attached image/PDF math recognition.
5. **Agent 5 — Vision Agent (`backend/agents/imageVisionAgent.ts`)**: Analyzes directly uploaded/pasted chat images (screenshots, diagrams, charts, handwritten notes) AND visual PDF pages sliced via `pdf-lib`.
6. **Agent 6 — Live Internet Research Agent (`backend/agents/internetResearchAgent.ts`)**: Runs genuine live web search (Tavily Search API, Gemini Google Search Grounding, and Wikipedia + OpenAlex scholarly fallback) with URL validation.
7. **Agent 7 — Coding Agent (`backend/agents/codingAgent.ts`)**: Generates complete runnable multi-language code, diagnoses bugs/stack traces, recommends project structures, and explains complexity.
8. **Agent 8 — Reasoning & Planning Agent (`backend/agents/reasoningAnalysisAgent.ts`)**: Synthesizes outputs from all active specialists into a natural conversational response matching requested depth and style.
9. **Agent 9 — Verification Agent (`backend/agents/verificationAgent.ts`)**: Cross-checks numerical/symbolic math, code accuracy, PDF/web grounding, and enforces a strict URL firewall.
10. **Agent 10 — Image Generation Agent (`backend/agents/imageGenerationAgent.ts`)**: Generates original images when explicitly requested using Gemini image models (`gemini-3.1-flash-lite-image` / `gemini-nano-banana-3`) and serves saved assets securely.

---

## 2. Key Features

- **General-Purpose ChatGPT-Style Interface**: General knowledge, coding, calculus, teaching, live research, and image generation take center stage with zero PDF requirement—while PDFs attach seamlessly whenever needed.
- **Deterministic & Symbolic Math Engine**: Uses `mathjs` and `nerdamer` (never `eval` or guessing) for derivatives, integrals, limits, equations, linear algebra, matrices, eigenvalues, statistics, and unit conversions rendered with `remark-math` + `rehype-katex`.
- **Direct Chat Image Upload, Paste & Generation**: Attach or paste PNG/JPEG/WEBP images for multimodal Vision/Math Q&A, or prompt image creation directly inside chat.
- **Multi-PDF Upload, Scanned OCR & Study Tools**: Drag-and-drop multiple `.pdf` files with interactive page citations (`PdfViewerModal`), summaries, important exam questions, and key points.
- **Persistent SQLite Storage**: Stores documents, page metadata, vector chunks, chat sessions, messages, agent traces, external citations, generated image metadata, and verification notes.

---

## 3. Folder Structure

```
.
├── backend/                           # Backend (Node.js + Express + SQLite + 10-Agent AI)
│   ├── .env.example                   # Backend environment template
│   ├── server.ts                      # Express API server entry point (Port 3000)
│   ├── agents/
│   │   ├── types.ts                   # Shared 10-agent & orchestrator interfaces
│   │   ├── pdfUnderstandingAgent.ts   # Agent 2: PDF retrieval & page coverage
│   │   ├── teachingAgent.ts           # Agent 3: Simplification, analogies & exam prep
│   │   ├── mathEquationAgent.ts       # Agent 4: Symbolic/numeric math & LaTeX solver
│   │   ├── imageVisionAgent.ts        # Agent 5: Multimodal image & PDF diagram vision
│   │   ├── internetResearchAgent.ts   # Agent 6: Live Tavily / Google Search / OpenAlex
│   │   ├── codingAgent.ts             # Agent 7: Multi-language code & debugging
│   │   ├── reasoningAnalysisAgent.ts  # Agent 8: Multi-source conversational synthesis
│   │   ├── verificationAgent.ts       # Agent 9: Fact, math, code & URL verification
│   │   └── imageGenerationAgent.ts    # Agent 10: Native Gemini image generation
│   ├── config/
│   │   └── env.ts                     # Loads .env / backend/.env & resolves PROJECT_ROOT
│   ├── database/
│   │   └── db.ts                      # SQLite schema & migrations
│   ├── routes/
│   │   └── api.ts                     # REST & SSE endpoints (/api/chat/stream, /api/images/generate, etc.)
│   └── services/
│       ├── gemini.ts                  # Server-side @google/genai client & OCR/summary helpers
│       ├── mathEngine.ts              # Deterministic & symbolic math computation (mathjs + nerdamer)
│       ├── orchestrator.ts            # Agent 1: Selective 10-agent coordinator
│       ├── pdfProcessor.ts            # pdfjs-dist extraction, visual/math scan, pdf-lib slicing
│       └── rag.ts                     # Hybrid semantic + lexical retrieval cache
├── frontend/                          # Frontend (React + TypeScript + Tailwind CSS + Vite)
│   ├── .env.example                   # Frontend environment template
│   ├── index.html                     # HTML entry point
│   └── src/
│       ├── components/
│       │   ├── AgentActivityPanel.tsx # Real-time & collapsible 10-agent trace panel
│       │   ├── ChatInterface.tsx      # ChatGPT-style thread, KaTeX, code copy, generated images
│       │   ├── DocumentPanel.tsx      # Optional PDF context selector & study actions
│       │   ├── PdfViewerModal.tsx     # Interactive browser PDF page viewer
│       │   ├── SettingsModal.tsx      # Preferences & light/dark mode
│       │   ├── Sidebar.tsx            # Conversation search, history CRUD & PDF library
│       │   └── UploadZone.tsx         # Drag-and-drop multi-PDF uploader
│       ├── services/
│       │   └── api.ts                 # Typed REST & SSE client
│       ├── types/
│       │   └── index.ts               # Shared frontend interfaces
│       ├── App.tsx                    # Workspace state, theme toggle, retry & SSE wiring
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
