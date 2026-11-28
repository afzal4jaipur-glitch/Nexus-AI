import express from 'express';
import cors from 'cors';
import { parseAndValidateInput } from './validators/researchInput.js';
import {
  getCredentialStatus,
  researchOneCompany,
  ResearchError
} from './services/researchService.js';
import { calculateLeadScore } from './services/leadScoringService.js';
import { generateOutreachDraft } from './services/outreachDraftService.js';
import {
  getStorageStatus,
  listSavedLeads,
  getSavedLeadById,
  saveLead,
  updateLeadReview,
  deleteSavedLead,
  LeadStoreError
} from './services/leadStoreService.js';
import {
  createCompanyResearchGraph,
  resumeCompanyWorkflowHumanReview,
  formatWorkflowSummary
} from './workflows/companyResearchGraph.js';

export function getAllowedFrontendOrigins(env = process.env) {
  const raw = env.FRONTEND_ORIGIN || env.CORS_ORIGIN || '';
  const configured = raw
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (configured.length > 0) {
    return configured;
  }

  const isProduction = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
  return isProduction ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173'];
}

export function createApp(options = {}) {
  const app = express();
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const storageFilePath = options.storageFilePath;
  const checkpointFilePath = options.checkpointFilePath;

  const allowedOrigins = getAllowedFrontendOrigins(env);

  // Strict CORS middleware: permits requests only from the configured Frontend origin(s)
  app.use((req, res, next) => {
    const requestOrigin = req.headers.origin ? req.headers.origin.replace(/\/+$/, '') : '';
    if (!requestOrigin) {
      // Non-browser / same-origin / Render health-check probe without Origin header
      return next();
    }

    if (allowedOrigins.includes(requestOrigin)) {
      return cors({
        origin: requestOrigin,
        methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization']
      })(req, res, next);
    }

    return res.status(403).json({
      ok: false,
      error: {
        code: 'CORS_ORIGIN_FORBIDDEN',
        message: `Origin "${requestOrigin}" is not permitted by FRONTEND_ORIGIN configuration.`
      }
    });
  });

  app.use(express.json());

  /**
   * GET /api/health
   * Reports backend readiness, whether live API keys are configured, storage mode, and demo presets.
   */
  app.get('/api/health', (_req, res) => {
    const status = getCredentialStatus(env);
    const storage = getStorageStatus(env);
    const httpStatus = storage.productionReady === false ? 503 : 200;
    res.status(httpStatus).json({
      status: storage.productionReady === false ? 'degraded' : 'ok',
      service: 'nexus-ai-research-api',
      stage: 'Stage 7 — LangGraph.js Agentic Workflow Orchestration',
      ...status,
      storage,
      cors: {
        allowedOrigins
      },
      orchestration: {
        engine: '@langchain/langgraph StateGraph',
        package: '@langchain/langgraph',
        nodes: ['research', 'evidence_check', 'scoring', 'draft_generation', 'human_review'],
        interruptBefore: ['human_review'],
        checkpointer: storage.mongoConfigured
          ? 'MongoDB LangGraph Checkpointer (workflow_checkpoints)'
          : 'LocalJsonCheckpointer (Backend/data/workflow_checkpoints.json)'
      }
    });
  });

  /**
   * POST /api/research/outreach-draft
   * Generates or regenerates a single personalized outreach email draft from a research brief.
   */
  app.post('/api/research/outreach-draft', (req, res) => {
    const { brief, leadScore, serviceFocus } = req.body || {};
    if (!brief || typeof brief !== 'object') {
      return res.status(400).json({
        ok: false,
        error: {
          code: 'MISSING_BRIEF',
          message: 'A valid company research brief is required to generate an outreach draft.'
        }
      });
    }

    const effectiveScore = leadScore || calculateLeadScore(brief);
    const outreachDraft = generateOutreachDraft({
      brief,
      leadScore: effectiveScore,
      serviceFocus
    });

    return res.status(200).json({
      ok: true,
      outreachDraft
    });
  });

  /**
   * POST /api/research/company
   * Validates the single-company input and runs either Live or Demo research.
   */
  app.post('/api/research/company', async (req, res) => {
    const validation = parseAndValidateInput(req.body);
    if (!validation.valid) {
      return res.status(400).json({
        ok: false,
        error: validation.error
      });
    }

    try {
      const result = await researchOneCompany(validation.data, {
        env,
        fetchImpl,
        checkpointFilePath
      });
      return res.status(200).json({
        ok: true,
        ...result
      });
    } catch (err) {
      if (err instanceof ResearchError || err instanceof LeadStoreError) {
        return res.status(err.statusCode || 400).json({
          ok: false,
          error: {
            code: err.code,
            message: err.message,
            details: err.details || null
          }
        });
      }

      return res.status(500).json({
        ok: false,
        error: {
          code: 'INTERNAL_RESEARCH_ERROR',
          message: err.message || 'An unexpected error occurred during company research.'
        }
      });
    }
  });

  // ==========================================================================
  // Stage 6: Saved Leads & Human Review Routes
  // ==========================================================================

  /**
   * GET /api/leads
   * Returns all saved leads sorted by priority (High -> Medium -> Low) and score descending.
   */
  app.get('/api/leads', async (_req, res) => {
    try {
      const result = await listSavedLeads({ env, storageFilePath });
      return res.status(200).json({
        ok: true,
        ...result
      });
    } catch (err) {
      const status = err instanceof LeadStoreError ? err.statusCode : 500;
      return res.status(status).json({
        ok: false,
        error: {
          code: err.code || 'LIST_LEADS_ERROR',
          message: err.message || 'Failed to load saved leads.'
        }
      });
    }
  });

  /**
   * POST /api/leads
   * Saves a researched company with its brief, score, outreach draft, and human review fields.
   */
  app.post('/api/leads', async (req, res) => {
    try {
      const result = await saveLead(req.body || {}, { env, storageFilePath });
      return res.status(201).json({
        ok: true,
        ...result
      });
    } catch (err) {
      const status = err instanceof LeadStoreError ? err.statusCode : 500;
      return res.status(status).json({
        ok: false,
        error: {
          code: err.code || 'SAVE_LEAD_ERROR',
          message: err.message || 'Failed to save lead.'
        }
      });
    }
  });

  /**
   * GET /api/leads/:id
   * Retrieves a single saved lead by ID.
   */
  app.get('/api/leads/:id', async (req, res) => {
    try {
      const result = await getSavedLeadById(req.params.id, { env, storageFilePath });
      return res.status(200).json({
        ok: true,
        ...result
      });
    } catch (err) {
      const status = err instanceof LeadStoreError ? err.statusCode : 500;
      return res.status(status).json({
        ok: false,
        error: {
          code: err.code || 'GET_LEAD_ERROR',
          message: err.message || 'Failed to fetch saved lead.'
        }
      });
    }
  });

  /**
   * PATCH /api/leads/:id/review
   * Updates a saved lead's edited draft subject/body, reviewer notes, and review decision
   * ('pending' | 'approved' | 'rejected'). Recorded review decision only; no email is sent.
   */
  app.patch('/api/leads/:id/review', async (req, res) => {
    try {
      const result = await updateLeadReview(req.params.id, req.body || {}, {
        env,
        storageFilePath,
        checkpointFilePath
      });
      return res.status(200).json({
        ok: true,
        ...result
      });
    } catch (err) {
      const status = err instanceof LeadStoreError ? err.statusCode : 500;
      return res.status(status).json({
        ok: false,
        error: {
          code: err.code || 'UPDATE_REVIEW_ERROR',
          message: err.message || 'Failed to update lead review.'
        }
      });
    }
  });

  /**
   * DELETE /api/leads/:id
   * Removes a saved lead by ID.
   */
  app.delete('/api/leads/:id', async (req, res) => {
    try {
      const result = await deleteSavedLead(req.params.id, { env, storageFilePath });
      return res.status(200).json({
        ok: true,
        ...result
      });
    } catch (err) {
      const status = err instanceof LeadStoreError ? err.statusCode : 500;
      return res.status(status).json({
        ok: false,
        error: {
          code: err.code || 'DELETE_LEAD_ERROR',
          message: err.message || 'Failed to delete saved lead.'
        }
      });
    }
  });

  // ==========================================================================
  // Stage 7: LangGraph.js Workflow Checkpoint & Human-Review Resume Routes
  // ==========================================================================

  /**
   * GET /api/workflow/:threadId
   * Inspects the checkpointed LangGraph state for a given thread_id.
   */
  app.get('/api/workflow/:threadId', async (req, res) => {
    try {
      const graph = createCompanyResearchGraph({ env, fetchImpl, checkpointFilePath });
      const snapshot = await graph.getState({
        configurable: { thread_id: req.params.threadId }
      });

      if (!snapshot || !snapshot.config?.configurable?.checkpoint_id) {
        return res.status(404).json({
          ok: false,
          error: {
            code: 'WORKFLOW_THREAD_NOT_FOUND',
            message: `No workflow checkpoint found for thread "${req.params.threadId}".`
          }
        });
      }

      return res.status(200).json({
        ok: true,
        workflow: formatWorkflowSummary(
          snapshot.values || {},
          snapshot,
          graph.checkpointer?.backendType
        ),
        checkpoint: snapshot
      });
    } catch (err) {
      const status = err instanceof LeadStoreError ? err.statusCode : 500;
      return res.status(status).json({
        ok: false,
        error: {
          code: err.code || 'WORKFLOW_STATE_ERROR',
          message: err.message || 'Failed to inspect workflow checkpoint.'
        }
      });
    }
  });

  /**
   * POST /api/workflow/:threadId/review
   * Resumes a paused workflow thread from the `human_review` interrupt gate.
   * Updates the recorded review decision only; never sends email.
   */
  app.post('/api/workflow/:threadId/review', async (req, res) => {
    try {
      const resumed = await resumeCompanyWorkflowHumanReview(
        req.params.threadId,
        req.body || {},
        { env, fetchImpl, checkpointFilePath }
      );

      if (!resumed) {
        return res.status(404).json({
          ok: false,
          error: {
            code: 'WORKFLOW_THREAD_NOT_FOUND',
            message: `No workflow checkpoint found for thread "${req.params.threadId}".`
          }
        });
      }

      return res.status(200).json({
        ok: true,
        workflow: resumed.workflow,
        humanReview: resumed.state.humanReview
      });
    } catch (err) {
      const status = err instanceof LeadStoreError ? err.statusCode : 500;
      return res.status(status).json({
        ok: false,
        error: {
          code: err.code || 'WORKFLOW_RESUME_ERROR',
          message: err.message || 'Failed to resume workflow at human_review gate.'
        }
      });
    }
  });

  return app;
}
