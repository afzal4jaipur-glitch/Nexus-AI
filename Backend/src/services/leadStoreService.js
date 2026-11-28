import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resumeCompanyWorkflowHumanReview } from '../workflows/companyResearchGraph.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_FALLBACK_FILE = path.resolve(__dirname, '../../data/saved_leads.json');

const PRIORITY_RANK = {
  High: 3,
  Medium: 2,
  Low: 1
};

const VALID_REVIEW_DECISIONS = new Set(['pending', 'approved', 'rejected']);

export class LeadStoreError extends Error {
  constructor(code, message, statusCode = 400) {
    super(message);
    this.name = 'LeadStoreError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

function isPlaceholderOrEmptyMongoUri(uri) {
  if (!uri || typeof uri !== 'string') return true;
  const trimmed = uri.trim();
  if (!trimmed) return true;
  if (
    trimmed.includes('your_mongodb_uri_here') ||
    trimmed.includes('<username>') ||
    trimmed.includes('<password>')
  ) {
    return true;
  }
  return false;
}

export function getStorageStatus(env = process.env) {
  const rawUri = env.MONGODB_URI;
  const mongoConfigured = !isPlaceholderOrEmptyMongoUri(rawUri);
  const isProduction = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';

  if (isProduction && !mongoConfigured) {
    return {
      isProduction: true,
      productionReady: false,
      mongoConfigured: false,
      activeStorage: 'unconfigured_production_error',
      fallbackPath: null,
      statusLabel: 'Production Error: MONGODB_URI is required when NODE_ENV=production'
    };
  }

  return {
    isProduction,
    productionReady: true,
    mongoConfigured,
    activeStorage: mongoConfigured ? 'mongodb' : 'local_json_fallback',
    fallbackPath: 'Backend/data/saved_leads.json',
    statusLabel: mongoConfigured
      ? 'MongoDB Configured (MONGODB_URI)'
      : 'Local JSON Fallback Active (Backend/data/saved_leads.json)'
  };
}

/**
 * Sorts saved leads by Priority (High -> Medium -> Low), then by totalScore descending,
 * then by updatedAt descending.
 */
export function sortLeadsByPriorityAndScore(leads = []) {
  return [...leads].sort((a, b) => {
    const rankA = PRIORITY_RANK[a.leadScore?.priority] || 0;
    const rankB = PRIORITY_RANK[b.leadScore?.priority] || 0;
    if (rankB !== rankA) {
      return rankB - rankA;
    }

    const scoreA = typeof a.leadScore?.totalScore === 'number' ? a.leadScore.totalScore : -1;
    const scoreB = typeof b.leadScore?.totalScore === 'number' ? b.leadScore.totalScore : -1;
    if (scoreB !== scoreA) {
      return scoreB - scoreA;
    }

    const timeA = Date.parse(a.updatedAt || a.createdAt || 0) || 0;
    const timeB = Date.parse(b.updatedAt || b.createdAt || 0) || 0;
    return timeB - timeA;
  });
}

// ============================================================================
// Local JSON Fallback Storage Helpers
// ============================================================================
async function readFallbackLeads(filePath = DEFAULT_FALLBACK_FILE) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    if (err.code === 'ENOENT') {
      return [];
    }
    throw new LeadStoreError(
      'STORAGE_READ_ERROR',
      `Failed to read local leads storage: ${err.message}`,
      500
    );
  }
}

async function writeFallbackLeads(leads, filePath = DEFAULT_FALLBACK_FILE) {
  try {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(leads, null, 2), 'utf8');
  } catch (err) {
    throw new LeadStoreError(
      'STORAGE_WRITE_ERROR',
      `Failed to write local leads storage: ${err.message}`,
      500
    );
  }
}

// ============================================================================
// Optional MongoDB Adapter (with automatic graceful fallback)
// ============================================================================
let cachedMongoClient = null;
let cachedMongoCollection = null;
let cachedMongoUri = null;

async function getMongoCollectionIfAvailable(env = process.env) {
  const status = getStorageStatus(env);
  if (status.isProduction && !status.mongoConfigured) {
    throw new LeadStoreError(
      'PRODUCTION_MONGODB_REQUIRED',
      'MongoDB (MONGODB_URI) is required when running in production (NODE_ENV=production). Local JSON fallback is disabled in production.',
      503
    );
  }
  if (!status.mongoConfigured) {
    return null;
  }

  const uri = env.MONGODB_URI.trim();
  if (cachedMongoCollection && cachedMongoUri === uri) {
    return cachedMongoCollection;
  }

  try {
    const mongodbModule = await import('mongodb');
    const MongoClient = mongodbModule.MongoClient || mongodbModule.default?.MongoClient;
    if (!MongoClient) {
      throw new Error('MongoDB driver MongoClient export is unavailable.');
    }

    cachedMongoClient = new MongoClient(uri, {
      serverSelectionTimeoutMS: 4000
    });
    await cachedMongoClient.connect();
    const dbName = env.MONGODB_DB_NAME || 'nexus_ai';
    const db = cachedMongoClient.db(dbName);
    cachedMongoCollection = db.collection('saved_leads');
    cachedMongoUri = uri;
    return cachedMongoCollection;
  } catch (err) {
    if (status.isProduction) {
      throw new LeadStoreError(
        'PRODUCTION_MONGODB_CONNECTION_ERROR',
        `Failed to connect to MongoDB in production: ${err.message}`,
        503
      );
    }
    // In development, if connection fails, fall back cleanly to local JSON
    return null;
  }
}

// ============================================================================
// Public Lead Persistence & Human Review Operations
// ============================================================================

/**
 * Lists all saved leads sorted by Priority (High -> Medium -> Low) and Score (descending).
 */
export async function listSavedLeads(options = {}) {
  const env = options.env || process.env;
  const storageFilePath = options.storageFilePath || DEFAULT_FALLBACK_FILE;

  const mongoCol = await getMongoCollectionIfAvailable(env);
  if (mongoCol) {
    const docs = await mongoCol.find({}, { projection: { _id: 0 } }).toArray();
    return {
      storageBackend: 'mongodb',
      leads: sortLeadsByPriorityAndScore(docs)
    };
  }

  const leads = await readFallbackLeads(storageFilePath);
  return {
    storageBackend: 'local_json_fallback',
    leads: sortLeadsByPriorityAndScore(leads)
  };
}

/**
 * Retrieves a single saved lead by ID.
 */
export async function getSavedLeadById(id, options = {}) {
  if (!id || typeof id !== 'string') {
    throw new LeadStoreError('INVALID_LEAD_ID', 'A valid lead ID is required.', 400);
  }

  const env = options.env || process.env;
  const storageFilePath = options.storageFilePath || DEFAULT_FALLBACK_FILE;

  const mongoCol = await getMongoCollectionIfAvailable(env);
  if (mongoCol) {
    const doc = await mongoCol.findOne({ id }, { projection: { _id: 0 } });
    if (!doc) {
      throw new LeadStoreError('LEAD_NOT_FOUND', `Saved lead "${id}" was not found.`, 404);
    }
    return { storageBackend: 'mongodb', lead: doc };
  }

  const leads = await readFallbackLeads(storageFilePath);
  const found = leads.find((item) => item.id === id);
  if (!found) {
    throw new LeadStoreError('LEAD_NOT_FOUND', `Saved lead "${id}" was not found.`, 404);
  }
  return { storageBackend: 'local_json_fallback', lead: found };
}

/**
 * Saves a researched company with its brief, deterministic lead score, outreach draft,
 * and initial human review state.
 */
export async function saveLead(payload = {}, options = {}) {
  const {
    brief,
    leadScore,
    outreachDraft,
    workflow,
    queriedInput,
    serviceFocus,
    mode,
    isDemoData,
    editedSubject,
    editedBody,
    reviewerNotes
  } = payload;

  if (!brief || typeof brief !== 'object' || !brief.companyName) {
    throw new LeadStoreError(
      'INVALID_BRIEF',
      'Cannot save lead: a valid research brief with companyName is required.',
      400
    );
  }

  if (!leadScore || typeof leadScore.totalScore !== 'number' || !leadScore.priority) {
    throw new LeadStoreError(
      'INVALID_SCORE',
      'Cannot save lead: a valid deterministic leadScore object is required.',
      400
    );
  }

  const now = new Date().toISOString();
  const initialSubject =
    typeof editedSubject === 'string'
      ? editedSubject
      : outreachDraft?.subject || '';
  const initialBody =
    typeof editedBody === 'string'
      ? editedBody
      : outreachDraft?.body || '';
  const initialNotes =
    typeof reviewerNotes === 'string' ? reviewerNotes.trim() : '';

  const leadId = crypto.randomUUID();
  const threadId = workflow?.threadId || leadId;

  const leadRecord = {
    id: leadId,
    companyName: brief.companyName,
    websiteUrl: brief.websiteUrl || null,
    industry: brief.industry || 'Not specified',
    queriedInput: queriedInput || brief.companyName,
    serviceFocus:
      serviceFocus || 'Custom software development, web modernization, and workflow automation',
    researchMode: mode === 'live' ? 'live' : 'demo',
    isDemoData: Boolean(isDemoData),
    brief,
    leadScore,
    outreachDraft: outreachDraft || null,
    workflow: workflow
      ? { ...workflow, threadId }
      : {
          threadId,
          status: 'awaiting_human_review',
          interruptedBefore: 'human_review',
          nextNodes: ['human_review'],
          executionPath:
            outreachDraft && outreachDraft.canDraft === false
              ? ['research', 'evidence_check', 'scoring']
              : ['research', 'evidence_check', 'scoring', 'draft_generation'],
          skippedNodes:
            outreachDraft && outreachDraft.canDraft === false ? ['draft_generation'] : [],
          draftSkipped: Boolean(outreachDraft && outreachDraft.canDraft === false),
          draftSkippedReason: outreachDraft?.skippedReason || null,
          checkpointBackend: 'local_json_checkpointer',
          durableResumeSupported: true
        },
    humanReview: {
      decision: 'pending',
      editedSubject: initialSubject,
      editedBody: initialBody,
      reviewerNotes: initialNotes,
      reviewedAt: null,
      deliveryPolicy: 'RECORDED_DECISION_ONLY_NO_EMAIL_SENT'
    },
    createdAt: now,
    updatedAt: now
  };

  const env = options.env || process.env;
  const storageFilePath = options.storageFilePath || DEFAULT_FALLBACK_FILE;

  const mongoCol = await getMongoCollectionIfAvailable(env);
  if (mongoCol) {
    await mongoCol.insertOne({ ...leadRecord });
    return {
      storageBackend: 'mongodb',
      lead: leadRecord
    };
  }

  const leads = await readFallbackLeads(storageFilePath);
  leads.push(leadRecord);
  await writeFallbackLeads(leads, storageFilePath);

  return {
    storageBackend: 'local_json_fallback',
    lead: leadRecord
  };
}

/**
 * Updates a saved lead's outreach draft subject/body, reviewer notes, and/or review decision
 * ('pending' | 'approved' | 'rejected').
 * Approval is strictly a recorded review decision—no email is ever sent.
 */
export async function updateLeadReview(id, updates = {}, options = {}) {
  if (!id || typeof id !== 'string') {
    throw new LeadStoreError('INVALID_LEAD_ID', 'A valid lead ID is required.', 400);
  }

  if (updates.decision !== undefined) {
    const normalizedDecision = String(updates.decision).trim().toLowerCase();
    if (!VALID_REVIEW_DECISIONS.has(normalizedDecision)) {
      throw new LeadStoreError(
        'INVALID_REVIEW_DECISION',
        'Review decision must be "pending", "approved", or "rejected".',
        400
      );
    }
  }

  const env = options.env || process.env;
  const storageFilePath = options.storageFilePath || DEFAULT_FALLBACK_FILE;
  const checkpointFilePath = options.checkpointFilePath;
  const now = new Date().toISOString();

  const applyUpdatesToRecord = async (existing) => {
    const currentReview = existing.humanReview || {
      decision: 'pending',
      editedSubject: existing.outreachDraft?.subject || '',
      editedBody: existing.outreachDraft?.body || '',
      reviewerNotes: '',
      reviewedAt: null,
      deliveryPolicy: 'RECORDED_DECISION_ONLY_NO_EMAIL_SENT'
    };

    const nextDecision =
      updates.decision !== undefined
        ? String(updates.decision).trim().toLowerCase()
        : currentReview.decision;

    const nextSubject =
      typeof updates.editedSubject === 'string'
        ? updates.editedSubject
        : currentReview.editedSubject;

    const nextBody =
      typeof updates.editedBody === 'string'
        ? updates.editedBody
        : currentReview.editedBody;

    const nextNotes =
      typeof updates.reviewerNotes === 'string'
        ? updates.reviewerNotes
        : currentReview.reviewerNotes;

    const threadId = existing.workflow?.threadId || existing.id;

    // Resume the LangGraph StateGraph from the `human_review` interrupt gate
    const resumed = await resumeCompanyWorkflowHumanReview(
      threadId,
      {
        decision: nextDecision,
        editedSubject: nextSubject,
        editedBody: nextBody,
        reviewerNotes: nextNotes
      },
      {
        env,
        checkpointFilePath,
        seedFromLead: existing
      }
    );

    return {
      ...existing,
      workflow: resumed?.workflow || existing.workflow,
      humanReview: resumed?.state?.humanReview || {
        decision: nextDecision,
        editedSubject: nextSubject,
        editedBody: nextBody,
        reviewerNotes: nextNotes,
        reviewedAt: now,
        deliveryPolicy: 'RECORDED_DECISION_ONLY_NO_EMAIL_SENT'
      },
      updatedAt: now
    };
  };

  const mongoCol = await getMongoCollectionIfAvailable(env);
  if (mongoCol) {
    const existing = await mongoCol.findOne({ id }, { projection: { _id: 0 } });
    if (!existing) {
      throw new LeadStoreError('LEAD_NOT_FOUND', `Saved lead "${id}" was not found.`, 404);
    }
    const updatedRecord = await applyUpdatesToRecord(existing);
    await mongoCol.replaceOne({ id }, { ...updatedRecord });
    return {
      storageBackend: 'mongodb',
      lead: updatedRecord
    };
  }

  const leads = await readFallbackLeads(storageFilePath);
  const idx = leads.findIndex((item) => item.id === id);
  if (idx === -1) {
    throw new LeadStoreError('LEAD_NOT_FOUND', `Saved lead "${id}" was not found.`, 404);
  }

  const updatedRecord = await applyUpdatesToRecord(leads[idx]);
  leads[idx] = updatedRecord;
  await writeFallbackLeads(leads, storageFilePath);

  return {
    storageBackend: 'local_json_fallback',
    lead: updatedRecord
  };
}

/**
 * Deletes a saved lead by ID.
 */
export async function deleteSavedLead(id, options = {}) {
  if (!id || typeof id !== 'string') {
    throw new LeadStoreError('INVALID_LEAD_ID', 'A valid lead ID is required.', 400);
  }

  const env = options.env || process.env;
  const storageFilePath = options.storageFilePath || DEFAULT_FALLBACK_FILE;

  const mongoCol = await getMongoCollectionIfAvailable(env);
  if (mongoCol) {
    const res = await mongoCol.deleteOne({ id });
    if (res.deletedCount === 0) {
      throw new LeadStoreError('LEAD_NOT_FOUND', `Saved lead "${id}" was not found.`, 404);
    }
    return { storageBackend: 'mongodb', deletedId: id };
  }

  const leads = await readFallbackLeads(storageFilePath);
  const filtered = leads.filter((item) => item.id !== id);
  if (filtered.length === leads.length) {
    throw new LeadStoreError('LEAD_NOT_FOUND', `Saved lead "${id}" was not found.`, 404);
  }
  await writeFallbackLeads(filtered, storageFilePath);
  return { storageBackend: 'local_json_fallback', deletedId: id };
}
