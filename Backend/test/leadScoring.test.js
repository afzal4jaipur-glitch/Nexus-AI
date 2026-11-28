import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateLeadScore,
  SCORING_RUBRIC_WEIGHTS
} from '../src/services/leadScoringService.js';
import { parseAndValidateInput } from '../src/validators/researchInput.js';
import { researchOneCompany } from '../src/services/researchService.js';

test('Scoring rubric weights sum to exactly 100', () => {
  const sum =
    SCORING_RUBRIC_WEIGHTS.businessClarity +
    SCORING_RUBRIC_WEIGHTS.observableFriction +
    SCORING_RUBRIC_WEIGHTS.groundedHypotheses +
    SCORING_RUBRIC_WEIGHTS.sourceDepth;

  assert.equal(sum, 100);
  assert.equal(SCORING_RUBRIC_WEIGHTS.total, 100);
});

test('GreenLeaf demo brief deterministically scores 100/100 (High Priority)', async () => {
  const validated = parseAndValidateInput({
    query: 'https://greenleaflogistics.example.com',
    mode: 'demo'
  }).data;

  const result = await researchOneCompany(validated, { env: {} });
  const score = result.leadScore;

  assert.ok(score);
  assert.equal(score.totalScore, 100);
  assert.equal(score.maxScore, 100);
  assert.equal(score.priority, 'High');
  assert.equal(score.criteriaBreakdown.length, 4);
  assert.deepEqual(
    score.criteriaBreakdown.map((c) => c.earnedPoints),
    [25, 30, 25, 20]
  );
});

test('NorthStar sparse footprint demo brief is conservatively scored as Medium Priority (68/100)', async () => {
  const validated = parseAndValidateInput({
    query: 'https://northstarprecision.example.com',
    mode: 'demo'
  }).data;

  const result = await researchOneCompany(validated, { env: {} });
  const score = result.leadScore;

  assert.equal(score.totalScore, 68);
  assert.equal(score.priority, 'Medium');
  // Criterion 1 has -5 deduction for partial confidence (20/25)
  // Criterion 2 has 0/5 for multi-source corroboration since only 1 source exists (25/30)
  // Criterion 3 has only 1 grounded hypothesis (15/25)
  // Criterion 4 has only 1 source and sparse footprint warning (8/20)
  assert.deepEqual(
    score.criteriaBreakdown.map((c) => c.earnedPoints),
    [20, 25, 15, 8]
  );
});

test('Observations and hypotheses without valid sourceIds earn 0 points (Low Priority)', () => {
  const unverifiedBrief = {
    companyName: 'Mystery Corp',
    websiteUrl: null,
    industry: 'Not specified in public sources',
    apparentBusiness: {
      summary: 'Insufficient public information to summarize business operations.',
      targetCustomers: 'Not explicitly confirmed in collected sources.',
      coreOfferings: [],
      confidenceNote: 'Partial confidence.'
    },
    observations: [
      {
        id: 'obs-1',
        observation: 'Assumed they have a large IT budget and legacy ERP problems.',
        category: 'Unverified Assumption',
        sourceIds: ['non-existent-source']
      }
    ],
    opportunityHypotheses: [
      {
        id: 'hyp-1',
        label: 'Hypothesis',
        title: 'ERP Replacement',
        hypothesisStatement: 'Replace their internal ERP system immediately.',
        evidenceBasis: 'Assumed internal problem without public source.',
        whatToVerify: 'Ask about budget.',
        sourceIds: ['non-existent-source']
      }
    ],
    missingOrUncertainInfo: ['No public web footprint found.'],
    sources: []
  };

  const score = calculateLeadScore(unverifiedBrief);
  assert.equal(score.totalScore, 0);
  assert.equal(score.priority, 'Low');
  assert.deepEqual(
    score.criteriaBreakdown.map((c) => c.earnedPoints),
    [0, 0, 0, 0]
  );
  assert.equal(score.nonScoredAssumptionsGuardrail.length, 3);
});
