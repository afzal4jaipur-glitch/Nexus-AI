import test from 'node:test';
import assert from 'node:assert/strict';
import { generateOutreachDraft } from '../src/services/outreachDraftService.js';
import { calculateLeadScore } from '../src/services/leadScoringService.js';
import { parseAndValidateInput } from '../src/validators/researchInput.js';
import { researchOneCompany } from '../src/services/researchService.js';
import { createApp } from '../src/app.js';

test('Outreach draft ties every personalized statement to verified observations and sources', async () => {
  const validated = parseAndValidateInput({
    query: 'https://greenleaflogistics.example.com',
    mode: 'demo',
    serviceFocus: 'Custom web portals and freight workflow automation'
  }).data;

  const result = await researchOneCompany(validated, { env: {} });
  const draft = result.outreachDraft;

  assert.ok(draft);
  assert.equal(draft.status, 'ready_for_review');
  assert.equal(draft.canDraft, true);
  assert.equal(draft.reviewStatus, 'AWAITING_HUMAN_REVIEW');
  assert.ok(draft.reviewLabel.includes('Awaiting Human Review'));
  assert.ok(draft.subject.includes('GreenLeaf Regional Logistics'));
  assert.ok(draft.body.includes('custom web portals and freight workflow automation'));

  // Opportunities must be framed as possibilities/questions, never established problems
  assert.ok(draft.body.includes('might be a helpful possibility'));
  assert.ok(draft.body.includes('?'));

  // Every trace item must link to a valid observationId and valid sourceIds
  assert.ok(draft.personalizationTrace.length >= 2);
  for (const item of draft.personalizationTrace) {
    assert.ok(item.observationId);
    assert.ok(Array.isArray(item.sourceIds) && item.sourceIds.length > 0);
    assert.ok(Array.isArray(item.sources) && item.sources.length > 0);
    for (const srcId of item.sourceIds) {
      assert.ok(draft.body.includes(srcId));
    }
  }
});

test('Outreach draft withholds personalization and explains why when evidence is insufficient', async () => {
  const validated = parseAndValidateInput({
    query: 'QuietOak Holdings',
    mode: 'demo'
  }).data;

  const result = await researchOneCompany(validated, { env: {} });
  const draft = result.outreachDraft;

  assert.equal(result.leadScore.priority, 'Low');
  assert.equal(draft.status, 'insufficient_evidence');
  assert.equal(draft.canDraft, false);
  assert.equal(draft.reviewStatus, 'AWAITING_HUMAN_REVIEW');
  assert.equal(draft.subject, '');
  assert.equal(draft.body, '');
  assert.ok(draft.insufficientEvidenceExplanation.includes('too little verified public evidence'));
  assert.ok(draft.insufficientEvidenceReasons.length >= 2);
});

test('Outreach draft refuses to use observations or hypotheses that lack valid source references', () => {
  const briefWithUnverifiedClaims = {
    companyName: 'Unverified Claims Inc',
    websiteUrl: 'https://unverified.example.com',
    industry: 'B2B Services',
    apparentBusiness: {
      summary: 'Provides commercial consulting services to regional businesses.',
      targetCustomers: 'Regional mid-market businesses.',
      coreOfferings: ['Consulting', 'Advisory'],
      confidenceNote: 'Based on homepage.'
    },
    observations: [
      {
        id: 'obs-unverified',
        observation: 'They supposedly have a broken internal CRM system.',
        category: 'Rumor',
        sourceIds: ['missing-src-99']
      }
    ],
    opportunityHypotheses: [
      {
        id: 'hyp-unverified',
        label: 'Hypothesis',
        title: 'CRM Overhaul',
        hypothesisStatement: 'Replace their internal CRM.',
        evidenceBasis: 'Unverified rumor.',
        whatToVerify: 'Verify if they use a CRM.',
        sourceIds: ['missing-src-99']
      }
    ],
    missingOrUncertainInfo: [],
    sources: [
      {
        id: 'src-valid-1',
        title: 'Unverified Claims Inc — Home',
        url: 'https://unverified.example.com',
        sourceType: 'Demo',
        snippet: 'Unverified Claims Inc provides commercial consulting and advisory services.'
      }
    ]
  };

  const leadScore = calculateLeadScore(briefWithUnverifiedClaims);
  const draft = generateOutreachDraft({
    brief: briefWithUnverifiedClaims,
    leadScore,
    serviceFocus: 'CRM development'
  });

  assert.equal(draft.status, 'insufficient_evidence');
  assert.equal(draft.canDraft, false);
  assert.equal(draft.body, '');
});

test('POST /api/research/outreach-draft endpoint validates brief and returns review-ready draft', async () => {
  const app = createApp({ env: {} });
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const badRes = await fetch(`${baseUrl}/api/research/outreach-draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(badRes.status, 400);

    const companyRes = await fetch(`${baseUrl}/api/research/company`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: 'BrightSmile Dental Group',
        mode: 'demo',
        serviceFocus: 'Healthcare patient scheduling portals'
      })
    });
    assert.equal(companyRes.status, 200);
    const companyData = await companyRes.json();
    assert.equal(companyData.outreachDraft.canDraft, true);
    assert.equal(companyData.outreachDraft.reviewStatus, 'AWAITING_HUMAN_REVIEW');
    assert.ok(companyData.outreachDraft.body.includes('healthcare patient scheduling portals'));
  } finally {
    server.close();
  }
});
