# Nexus AI — Stage 0 to Stage 3: One-Company Research

Nexus AI is an AI-powered business research and intelligence platform designed for a **Business Development Manager at a software services company** who wants to evaluate potential B2B customers.

This repository currently implements **Stage 0 through Stage 3** (researching a single company on demand).

---

## Stage 0 — Project Definition (One-Company Research)

### 1. What the User Provides to Start a Research Task
- **Required Input:** A single **Company Name** (e.g., `GreenLeaf Regional Logistics`) or **Website Address** (e.g., `https://greenleaflogistics.example.com`).
- **Optional Context:** A short description of the user's **Software Services Focus** (defaults to *"Custom software development, web modernization, and workflow automation"*) so the system knows what types of opportunities are relevant.

### 2. What the First Version Returns
A concise, evidence-grounded **One-Company Research Brief** containing:
1. **Apparent Business Profile:** What the company appears to do, who its target customers are, its core offerings, and an evidence confidence note.
2. **Relevant Observations (Fact-Based):** Specific, verifiable observations gathered from the company's website and public web sources (e.g., *"Quote requests require downloading and emailing a PDF form"*).
3. **Potential Opportunities (Labelled as Hypotheses):** Possible software service opportunities explicitly framed as **unconfirmed hypotheses to validate**—never as confirmed internal business problems unless directly supported by evidence. Each hypothesis includes:
   - Hypothesis statement
   - Evidence basis (why we think this)
   - What to verify in discovery conversations
4. **Missing or Uncertain Information:** Important context that could not be verified from public sources (e.g., internal ERP/CRM stack, IT budget, or unreachable pages).
5. **Supporting Sources:** The exact URLs, titles, source types, and text snippets linked to each observation and hypothesis.

---

## Stage 1 — First Version Design

### User Journey & Screens
The v1 application uses a clean two-part single-page flow:
1. **Research Input Panel (Top):**
   - Displays backend connection and API credential readiness (`Live APIs Ready` vs. `Demo Ready`).
   - Provides a text input for one company name or website URL, an optional service context input, and a **Research Mode toggle** (`Live Research` vs. `Demo Mode`).
   - Offers one-click sample company chips (`GreenLeaf Regional Logistics`, `BrightSmile Dental Group`, `NorthStar Precision Manufacturing`) to explore the flow immediately in Demo Mode.
2. **Research Brief View (Results Area):**
   - Clearly badges whether the brief came from **Live Web Research** or **Demo Mode Sample Data**.
   - Displays five structured cards: *Apparent Business*, *Relevant Observations*, *Potential Opportunities (Hypotheses to Validate)*, *Missing or Uncertain Information*, and *Supporting Sources* with clickable citation anchors (`[Source: src-1]`).

### Out of Scope for Stage 3 (Deferred to Later Stages)
- Bulk company discovery / multi-company queues
- Lead scoring and ranking rules
- Outreach email drafting or sending
- Database persistence (MongoDB / Pinecone), user authentication, and cloud deployment

---

## Stage 2 & 3 — Project Structure

```text
Nexus-AI/
├── .env.example                 # Template for required environment variables
├── package.json                 # Root helper scripts for Backend, Frontend, and tests
├── Backend/                     # Node.js + Express backend (Port 3001)
│   ├── .env.example
│   ├── package.json
│   ├── src/
│   │   ├── index.js             # Server entry point
│   │   ├── app.js               # Express routes (/api/health, /api/research/company)
│   │   ├── validators/
│   │   │   └── researchInput.js # Validates & normalizes company name vs. website URL
│   │   ├── workflows/
│   │   │   ├── langgraphRuntime.js     # Stage 7 StateGraph, Annotation & LocalJsonCheckpointer
│   │   │   └── companyResearchGraph.js # Stage 7 One-Company StateGraph & human_review gate
│   │   └── services/
│   │       ├── researchService.js      # Live website fetch + Tavily search + Gemini synthesis
│   │       ├── leadScoringService.js   # Deterministic 100-pt evidence-based lead scoring
│   │       ├── outreachDraftService.js # Stage 5 review-ready personalized outreach drafting
│   │       ├── leadStoreService.js     # Stage 6 MongoDB & Local JSON Fallback persistence
│   │       └── demoData.js             # Clearly labelled sample briefs for Demo Mode
│   └── test/
│       ├── research.test.js            # Automated unit & integration tests (node --test)
│       ├── leadScoring.test.js         # Deterministic lead scoring rubric tests
│       ├── outreachDraft.test.js       # Stage 5 outreach draft & evidence guardrail tests
│       ├── leadStore.test.js           # Stage 6 saving, sorting, review decisions & fallback tests
│       └── companyWorkflowGraph.test.js # Stage 7 LangGraph routing, skip-draft & interrupt/resume tests
└── Frontend/                    # React + Vite frontend (Port 5173)
    ├── index.html
    ├── package.json
    ├── vite.config.js           # Proxies /api requests to http://localhost:3001
    └── src/
        ├── main.jsx
        ├── App.jsx              # One-company research UI
        └── App.css
```

---

## Setup & Running Instructions

### 1. Install Dependencies
From the project root (`Nexus-AI/`):
```bash
npm run install:all
```

### 2. Configure Environment Variables (Optional for Demo Mode, Required for Live Mode)
Copy `.env.example` to `.env` in the root folder (or `Backend/.env`):
```bash
cp .env.example Backend/.env
```
Edit `Backend/.env` and add your keys if you want to run **Live Research**:
- `GEMINI_API_KEY`: Your Google Gemini API key.
- `TAVILY_API_KEY`: Your Tavily Search API key.

> **No API keys yet?** Leave `Backend/.env` unconfigured and use **Demo Mode (Sample Data)** in the UI. If you try to run **Live Research** without keys configured, the backend will honestly report `CREDENTIALS_MISSING` rather than faking live results.

### 3. Start the Backend and Frontend
Open two terminals in the `Nexus-AI` folder:

**Terminal 1 — Start the Express Backend (Port 3001):**
```bash
npm run dev:backend
```

**Terminal 2 — Start the React/Vite Frontend (Port 5173):**
```bash
npm run dev:frontend
```
Then open `http://localhost:5173` in your browser.

### 4. Run Automated Tests
```bash
npm test
```

---

## Stage 7 & Production Deployment Configuration (MongoDB Atlas + Render + Netlify)

### 1. Architecture & Persistence Behavior
- **Workflow Engine:** Uses the official `@langchain/langgraph` package (`StateGraph`, `Annotation.Root`, `START`, `END`, and `BaseCheckpointSaver` / `MemorySaver` extended in `Backend/src/workflows/langgraphRuntime.js`).
- **Development Mode (`NODE_ENV !== 'production'`):** Uses `Backend/data/saved_leads.json` and `Backend/data/workflow_checkpoints.json` when `MONGODB_URI` is not set.
- **Production Mode (`NODE_ENV=production`):** Requires `MONGODB_URI` so both saved leads (`saved_leads` collection) and LangGraph checkpoints (`workflow_checkpoints` collection) are durably stored in MongoDB. Local JSON fallback is disabled in production.

### 2. Required Environment Variable Names on Render (`Backend` Web Service)
Configure these environment variable names in your Render dashboard (never commit real values to Git):
- `NODE_ENV` = `production`
- `GEMINI_API_KEY` = *(Your Google Gemini API key)*
- `GEMINI_MODEL` = `gemini-3.8-flash`
- `TAVILY_API_KEY` = *(Your Tavily Search API key)*
- `MONGODB_URI` = *(Your MongoDB Atlas `mongodb+srv://...` connection string)*
- `MONGODB_DB_NAME` = `nexus_ai`
- `FRONTEND_ORIGIN` = *(Your deployed Netlify Frontend URL, e.g. `https://your-site.netlify.app`)*

### 3. Required Environment Variable Names on Netlify (`Frontend` Static Site)
Configure in your Netlify site settings (`Site configuration -> Environment variables`):
- `VITE_API_BASE_URL` = *(Your deployed Render Backend URL, e.g. `https://nexus-ai-backend.onrender.com`)*
