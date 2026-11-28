import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  getStorageStatus,
  saveLead,
  listSavedLeads,
  updateLeadReview,
  LeadStoreError
} from '../src/services/leadStoreService.js';
import { parseAndValidateInput } from '../src/validators/researchInput.js';
import { researchOneCompany } from '../src/services/researchService.js';
import { createApp } from '../src/app.js';

async function createTempStorageFile() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-ai-leads-test-'));
  return {
    dir,
    filePath: path.join(dir, 'saved_leads.json'),
    cleanup: async () => {
      await fs.rm(dir, { recursive: true, force: true });
    }
  };
}

test('Storage status uses local_json_fallback when MONGODB_URI is unset or a placeholder', () => {
  const unsetStatus = getStorageStatus({ MONGODB_URI: '' });
  assert.equal(unsetStatus.mongoConfigured, false);
  assert.equal(unsetStatus.activeStorage, 'local_json_fallback');

  const placeholderStatus = getStorageStatus({ MONGODB_URI: 'your_mongodb_uri_here' });
  assert.equal(placeholderStatus.mongoConfigured, false);
  assert.equal(placeholderStatus.activeStorage, 'local_json_fallback');

  const atlasTemplateStatus = getStorageStatus({
    MONGODB_URI: 'mongodb+srv://<db_username>:<db_password>@cluster0.zhzyh1z.mongodb.net/'
  });
  assert.equal(atlasTemplateStatus.mongoConfigured, false);
  assert.equal(atlasTemplateStatus.activeStorage, 'local_json_fallback');

  const configuredStatus = getStorageStatus({
    MONGODB_URI: 'mongodb://127.0.0.1:27017/nexus_ai'
  });
  assert.equal(configuredStatus.mongoConfigured, true);
  assert.equal(configuredStatus.activeStorage, 'mongodb');
});

test('Saves leads to local JSON fallback and sorts them by Priority and Score descending', async () => {
  const temp = await createTempStorageFile();
  try {
    const queries = [
      'QuietOak Holdings', // Low (0/100)
      'https://northstarprecision.example.com', // Medium (68/100)
      'BrightSmile Dental Group', // High (97/100)
      'https://greenleaflogistics.example.com' // High (100/100)
    ];

    for (const q of queries) {
      const validated = parseAndValidateInput({ query: q, mode: 'demo' }).data;
      const researchResult = await researchOneCompany(validated, { env: {} });
      await saveLead(researchResult, {
        env: { MONGODB_URI: '' },
        storageFilePath: temp.filePath
      });
    }

    const listed = await listSavedLeads({
      env: { MONGODB_URI: '' },
      storageFilePath: temp.filePath
    });

    assert.equal(listed.storageBackend, 'local_json_fallback');
    assert.equal(listed.leads.length, 4);

    // Must be ordered: GreenLeaf (High 100) -> BrightSmile (High 97) -> NorthStar (Medium 68) -> QuietOak (Low 0)
    assert.deepEqual(
      listed.leads.map((l) => ({
        name: l.companyName,
        priority: l.leadScore.priority,
        score: l.leadScore.totalScore
      })),
      [
        { name: 'GreenLeaf Regional Logistics', priority: 'High', score: 100 },
        { name: 'BrightSmile Dental Group', priority: 'High', score: 97 },
        { name: 'NorthStar Precision Manufacturing', priority: 'Medium', score: 68 },
        { name: 'QuietOak Holdings', priority: 'Low', score: 0 }
      ]
    );
  } finally {
    await temp.cleanup();
  }
});

test('Human review edits draft, saves reviewer notes, and records approved/rejected decisions without sending email', async () => {
  const temp = await createTempStorageFile();
  try {
    const validated = parseAndValidateInput({
      query: 'https://greenleaflogistics.example.com',
      mode: 'demo'
    }).data;
    const researchResult = await researchOneCompany(validated, { env: {} });

    const saved = await saveLead(researchResult, {
      env: { MONGODB_URI: '' },
      storageFilePath: temp.filePath
    });

    assert.equal(saved.lead.humanReview.decision, 'pending');
    assert.equal(
      saved.lead.humanReview.deliveryPolicy,
      'RECORDED_DECISION_ONLY_NO_EMAIL_SENT'
    );

    const updated = await updateLeadReview(
      saved.lead.id,
      {
        decision: 'approved',
        editedSubject: 'Custom Subject for GreenLeaf Dispatch Team',
        editedBody: 'Edited body after human verification.',
        reviewerNotes: 'Verified with AE: great fit for Q2 cold-chain portal.'
      },
      {
        env: { MONGODB_URI: '' },
        storageFilePath: temp.filePath
      }
    );

    assert.equal(updated.lead.humanReview.decision, 'approved');
    assert.equal(
      updated.lead.humanReview.editedSubject,
      'Custom Subject for GreenLeaf Dispatch Team'
    );
    assert.equal(updated.lead.humanReview.editedBody, 'Edited body after human verification.');
    assert.equal(
      updated.lead.humanReview.reviewerNotes,
      'Verified with AE: great fit for Q2 cold-chain portal.'
    );
    assert.ok(updated.lead.humanReview.reviewedAt);
    assert.equal(
      updated.lead.humanReview.deliveryPolicy,
      'RECORDED_DECISION_ONLY_NO_EMAIL_SENT'
    );

    // Reject invalid review decision such as "sent"
    await assert.rejects(
      async () => {
        await updateLeadReview(
          saved.lead.id,
          { decision: 'sent' },
          { env: { MONGODB_URI: '' }, storageFilePath: temp.filePath }
        );
      },
      (err) => {
        assert.ok(err instanceof LeadStoreError);
        assert.equal(err.code, 'INVALID_REVIEW_DECISION');
        return true;
      }
    );
  } finally {
    await temp.cleanup();
  }
});

test('Express /api/leads endpoints support saving, listing, reviewing, and deleting leads', async () => {
  const temp = await createTempStorageFile();
  const app = createApp({
    env: { MONGODB_URI: '' },
    storageFilePath: temp.filePath
  });
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Research a demo company
    const resResearch = await fetch(`${baseUrl}/api/research/company`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'BrightSmile Dental Group', mode: 'demo' })
    });
    const researchData = await resResearch.json();
    assert.equal(researchData.ok, true);

    // 2. Save the lead via POST /api/leads
    const resSave = await fetch(`${baseUrl}/api/leads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        brief: researchData.brief,
        leadScore: researchData.leadScore,
        outreachDraft: researchData.outreachDraft,
        queriedInput: researchData.queriedInput,
        serviceFocus: researchData.serviceFocus,
        mode: researchData.mode,
        isDemoData: researchData.isDemoData,
        reviewerNotes: 'Initial note on dental clinic microsites.'
      })
    });
    assert.equal(resSave.status, 201);
    const savedData = await resSave.json();
    assert.equal(savedData.ok, true);
    const leadId = savedData.lead.id;

    // 3. Patch human review decision (reject draft) via PATCH /api/leads/:id/review
    const resPatch = await fetch(`${baseUrl}/api/leads/${leadId}/review`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision: 'rejected',
        editedSubject: 'Revised BrightSmile Subject',
        reviewerNotes: 'Hold outreach until practice management database is confirmed.'
      })
    });
    assert.equal(resPatch.status, 200);
    const patchData = await resPatch.json();
    assert.equal(patchData.lead.humanReview.decision, 'rejected');
    assert.equal(
      patchData.lead.humanReview.reviewerNotes,
      'Hold outreach until practice management database is confirmed.'
    );

    // 4. List saved leads via GET /api/leads
    const resList = await fetch(`${baseUrl}/api/leads`);
    assert.equal(resList.status, 200);
    const listData = await resList.json();
    assert.equal(listData.leads.length, 1);
    assert.equal(listData.leads[0].id, leadId);

    // 5. Delete saved lead via DELETE /api/leads/:id
    const resDelete = await fetch(`${baseUrl}/api/leads/${leadId}`, {
      method: 'DELETE'
    });
    assert.equal(resDelete.status, 200);

    const resListAfter = await fetch(`${baseUrl}/api/leads`);
    const listAfterData = await resListAfter.json();
    assert.equal(listAfterData.leads.length, 0);
  } finally {
    server.close();
    await temp.cleanup();
  }
});
