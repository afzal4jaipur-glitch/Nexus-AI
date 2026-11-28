import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { CompiledStateGraph, BaseCheckpointSaver } from '@langchain/langgraph';
import {
  runCompanyResearchWorkflow,
  createCompanyResearchGraph
} from '../src/workflows/companyResearchGraph.js';
import { parseAndValidateInput } from '../src/validators/researchInput.js';
import { saveLead, updateLeadReview } from '../src/services/leadStoreService.js';
import { createApp } from '../src/app.js';

async function createTempWorkflowDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-ai-stage7-test-'));
  return {
    dir,
    storageFilePath: path.join(dir, 'saved_leads.json'),
    checkpointFilePath: path.join(dir, 'workflow_checkpoints.json'),
    cleanup: async () => {
      await fs.rm(dir, { recursive: true, force: true });
    }
  };
}

test('createCompanyResearchGraph returns an official @langchain/langgraph CompiledStateGraph and BaseCheckpointSaver', async () => {
  const temp = await createTempWorkflowDir();
  try {
    const graph = createCompanyResearchGraph({
      checkpointFilePath: temp.checkpointFilePath
    });
    assert.ok(graph instanceof CompiledStateGraph);
    assert.ok(graph.checkpointer instanceof BaseCheckpointSaver);
  } finally {
    await temp.cleanup();
  }
});

test('LangGraph StateGraph executes research -> evidence_check -> scoring -> draft_generation and pauses at human_review gate', async () => {
  const temp = await createTempWorkflowDir();
  try {
    const validated = parseAndValidateInput({
      query: 'https://greenleaflogistics.example.com',
      mode: 'demo'
    }).data;

    const result = await runCompanyResearchWorkflow(validated, {
      env: {},
      checkpointFilePath: temp.checkpointFilePath
    });

    assert.equal(result.brief.companyName, 'GreenLeaf Regional Logistics');
    assert.equal(result.leadScore.totalScore, 100);
    assert.equal(result.outreachDraft.canDraft, true);

    // Verify graph stopped at human_review interrupt gate
    assert.ok(result.workflow.threadId);
    assert.equal(result.workflow.langgraphPackage, '@langchain/langgraph');
    assert.equal(result.workflow.status, 'awaiting_human_review');
    assert.equal(result.workflow.interruptedBefore, 'human_review');
    assert.deepEqual(result.workflow.nextNodes, ['human_review']);
    assert.deepEqual(result.workflow.executionPath, [
      'research',
      'evidence_check',
      'scoring',
      'draft_generation'
    ]);
    assert.deepEqual(result.workflow.skippedNodes, []);
    assert.equal(result.workflow.draftSkipped, false);
  } finally {
    await temp.cleanup();
  }
});

test('LangGraph conditional edge skips draft_generation and returns a clear reason when evidence is insufficient', async () => {
  const temp = await createTempWorkflowDir();
  try {
    const validated = parseAndValidateInput({
      query: 'QuietOak Holdings',
      mode: 'demo'
    }).data;

    const result = await runCompanyResearchWorkflow(validated, {
      env: {},
      checkpointFilePath: temp.checkpointFilePath
    });

    assert.equal(result.leadScore.totalScore, 0);
    assert.equal(result.leadScore.priority, 'Low');

    // Verify conditional edge skipped `draft_generation`
    assert.equal(result.workflow.draftSkipped, true);
    assert.deepEqual(result.workflow.skippedNodes, ['draft_generation']);
    assert.ok(!result.workflow.executionPath.includes('draft_generation'));
    assert.deepEqual(result.workflow.executionPath, ['research', 'evidence_check', 'scoring']);
    assert.ok(
      result.workflow.draftSkippedReason.includes(
        'Outreach draft generation was skipped by conditional routing because public evidence is insufficient'
      )
    );
    assert.equal(result.outreachDraft.canDraft, false);
    assert.equal(result.outreachDraft.skippedByGraphConditionalEdge, true);
    assert.equal(result.workflow.status, 'awaiting_human_review');
    assert.equal(result.workflow.interruptedBefore, 'human_review');
  } finally {
    await temp.cleanup();
  }
});

test('Durable LocalJsonCheckpointer supports interrupt-and-resume across graph instances and integrates with Saved Leads review', async () => {
  const temp = await createTempWorkflowDir();
  try {
    const validated = parseAndValidateInput({
      query: 'BrightSmile Dental Group',
      mode: 'demo'
    }).data;

    // 1. Run initial workflow (pauses before human_review and writes checkpoint to JSON file)
    const initial = await runCompanyResearchWorkflow(validated, {
      env: {},
      checkpointFilePath: temp.checkpointFilePath
    });
    const threadId = initial.workflow.threadId;
    assert.equal(initial.workflow.status, 'awaiting_human_review');

    // 2. Save the lead to Local JSON Fallback storage
    const saved = await saveLead(initial, {
      env: { MONGODB_URI: '' },
      storageFilePath: temp.storageFilePath
    });
    assert.equal(saved.lead.workflow.threadId, threadId);
    assert.equal(saved.lead.humanReview.decision, 'pending');

    // 3. Record human approval via updateLeadReview (which resumes the paused graph thread from disk)
    const updated = await updateLeadReview(
      saved.lead.id,
      {
        decision: 'approved',
        editedSubject: 'Reviewed Subject for BrightSmile Clinics',
        reviewerNotes: 'Approved after checking multi-clinic locations.'
      },
      {
        env: { MONGODB_URI: '' },
        storageFilePath: temp.storageFilePath,
        checkpointFilePath: temp.checkpointFilePath
      }
    );

    assert.equal(updated.lead.humanReview.decision, 'approved');
    assert.equal(
      updated.lead.humanReview.deliveryPolicy,
      'RECORDED_DECISION_ONLY_NO_EMAIL_SENT'
    );
    assert.equal(updated.lead.workflow.status, 'completed');
    assert.deepEqual(updated.lead.workflow.executionPath, [
      'research',
      'evidence_check',
      'scoring',
      'draft_generation',
      'human_review'
    ]);

    // 4. Confirm the durable checkpoint file reflects 'completed' state in a new graph instance
    const freshGraph = createCompanyResearchGraph({
      checkpointFilePath: temp.checkpointFilePath
    });
    const persistedSnapshot = await freshGraph.getState({
      configurable: { thread_id: threadId }
    });
    assert.deepEqual(persistedSnapshot.next, []);
    assert.equal(persistedSnapshot.values.humanReview.decision, 'approved');
  } finally {
    await temp.cleanup();
  }
});

test('Express /api/workflow/:threadId endpoints inspect and resume paused threads', async () => {
  const temp = await createTempWorkflowDir();
  const app = createApp({
    env: { MONGODB_URI: '' },
    storageFilePath: temp.storageFilePath,
    checkpointFilePath: temp.checkpointFilePath
  });
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const resResearch = await fetch(`${baseUrl}/api/research/company`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'https://northstarprecision.example.com', mode: 'demo' })
    });
    const researchData = await resResearch.json();
    const threadId = researchData.workflow.threadId;
    assert.equal(researchData.workflow.status, 'awaiting_human_review');

    // Inspect paused checkpoint via GET /api/workflow/:threadId
    const resGet = await fetch(`${baseUrl}/api/workflow/${threadId}`);
    assert.equal(resGet.status, 200);
    const getData = await resGet.json();
    assert.equal(getData.workflow.interruptedBefore, 'human_review');

    // Resume via POST /api/workflow/:threadId/review
    const resResume = await fetch(`${baseUrl}/api/workflow/${threadId}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'rejected',
        reviewerNotes: 'Hold until ITAR requirements are clarified.'
      })
    });
    assert.equal(resResume.status, 200);
    const resumeData = await resResume.json();
    assert.equal(resumeData.workflow.status, 'completed');
    assert.equal(resumeData.humanReview.decision, 'rejected');
    assert.ok(resumeData.workflow.executionPath.includes('human_review'));
  } finally {
    server.close();
    await temp.cleanup();
  }
});

test('Production deployment config requires MONGODB_URI and enforces FRONTEND_ORIGIN CORS', async () => {
  const temp = await createTempWorkflowDir();
  const prodApp = createApp({
    env: {
      NODE_ENV: 'production',
      FRONTEND_ORIGIN: 'https://nexus-ai-demo.netlify.app',
      MONGODB_URI: ''
    },
    storageFilePath: temp.storageFilePath,
    checkpointFilePath: temp.checkpointFilePath
  });
  const server = prodApp.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health endpoint in production without MONGODB_URI reports 503 degraded
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 503);
    const healthData = await healthRes.json();
    assert.equal(healthData.storage.isProduction, true);
    assert.equal(healthData.storage.productionReady, false);

    // 2. Saving or listing leads in production without MONGODB_URI fails with 503 PRODUCTION_MONGODB_REQUIRED
    const leadsRes = await fetch(`${baseUrl}/api/leads`);
    assert.equal(leadsRes.status, 503);
    const leadsData = await leadsRes.json();
    assert.equal(leadsData.error.code, 'PRODUCTION_MONGODB_REQUIRED');

    // 2b. Running workflow checkpointing in production without MONGODB_URI also fails with 503 PRODUCTION_MONGODB_REQUIRED
    const researchProdRes = await fetch(`${baseUrl}/api/research/company`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'BrightSmile Dental Group', mode: 'demo' })
    });
    assert.equal(researchProdRes.status, 503);
    const researchProdData = await researchProdRes.json();
    assert.equal(researchProdData.error.code, 'PRODUCTION_MONGODB_REQUIRED');

    // 3. Request from allowed FRONTEND_ORIGIN passes CORS check
    const allowedCorsRes = await fetch(`${baseUrl}/api/leads`, {
      headers: { Origin: 'https://nexus-ai-demo.netlify.app' }
    });
    assert.equal(
      allowedCorsRes.headers.get('access-control-allow-origin'),
      'https://nexus-ai-demo.netlify.app'
    );

    // 4. Request from unauthorized Origin is blocked with 403 CORS_ORIGIN_FORBIDDEN
    const blockedCorsRes = await fetch(`${baseUrl}/api/leads`, {
      headers: { Origin: 'https://evil-site.example.com' }
    });
    assert.equal(blockedCorsRes.status, 403);
    const blockedData = await blockedCorsRes.json();
    assert.equal(blockedData.error.code, 'CORS_ORIGIN_FORBIDDEN');
  } finally {
    server.close();
    await temp.cleanup();
  }
});
