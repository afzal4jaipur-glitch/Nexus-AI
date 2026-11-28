/**
 * Stage 4 — Deterministic, Transparent Lead Scoring Service
 *
 * Calculates a 0–100 lead score strictly from evidence present in the research brief.
 * - Never uses an LLM to invent or adjust scores.
 * - Requires valid source references (`sourceIds`) for observation and hypothesis points.
 * - Treats missing or uncertain information conservatively.
 * - Never awards points for assumed budget, revenue, company size, internal systems, or urgency.
 */

const UNKNOWN_PATTERN =
  /insufficient public information|not explicitly confirmed|not specified|unknown|unclear|cannot be determined/i;
const PARTIAL_CONFIDENCE_PATTERN =
  /partial confidence|single landing page|minimal operational detail|simulated demo profile/i;
const SPARSE_FOOTPRINT_PATTERN =
  /limited public web footprint|no public news|single-page|were not fetched|could not directly fetch|unreachable/i;

export const SCORING_RUBRIC_WEIGHTS = {
  businessClarity: 25,
  observableFriction: 30,
  groundedHypotheses: 25,
  sourceDepth: 20,
  total: 100
};

export const PRIORITY_THRESHOLDS = {
  highMin: 75,
  mediumMin: 45
};

function isValidHttpUrl(value) {
  if (!value || typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Deterministically scores a single-company research brief.
 * @param {object} brief - The structured research brief object.
 * @returns {object} Detailed score summary, priority tier, criterion breakdown, and guardrails.
 */
export function calculateLeadScore(brief = {}) {
  const rawSources = Array.isArray(brief.sources) ? brief.sources : [];
  const validSources = rawSources.filter(
    (s) =>
      s &&
      typeof s.id === 'string' &&
      s.id.trim().length > 0 &&
      typeof s.title === 'string' &&
      s.title.trim().length > 0 &&
      isValidHttpUrl(s.url) &&
      typeof s.snippet === 'string' &&
      s.snippet.trim().length >= 20
  );
  const validSourceIds = new Set(validSources.map((s) => s.id));

  const missingInfoList = Array.isArray(brief.missingOrUncertainInfo)
    ? brief.missingOrUncertainInfo.filter((item) => typeof item === 'string' && item.trim().length > 0)
    : [];

  // =========================================================================
  // Criterion 1: Apparent Business & Offering Clarity (Max 25 pts)
  // =========================================================================
  let c1Points = 0;
  const c1Reasons = [];
  const c1MissingNotes = [];

  const hasWebsiteAndIndustry =
    isValidHttpUrl(brief.websiteUrl) &&
    typeof brief.industry === 'string' &&
    brief.industry.trim().length >= 3 &&
    !UNKNOWN_PATTERN.test(brief.industry);

  if (hasWebsiteAndIndustry) {
    c1Points += 5;
    c1Reasons.push('+5 pts: Valid website URL and industry classification identified.');
  } else {
    c1MissingNotes.push('0/5 pts: Website URL or clear industry classification is missing.');
  }

  const summaryText = brief.apparentBusiness?.summary?.trim() || '';
  if (summaryText.length >= 30 && !UNKNOWN_PATTERN.test(summaryText)) {
    c1Points += 8;
    c1Reasons.push('+8 pts: Clear apparent business summary supported by public pages.');
  } else {
    c1MissingNotes.push('0/8 pts: Business summary is missing or lacks sufficient public detail.');
  }

  const targetCustomersText = brief.apparentBusiness?.targetCustomers?.trim() || '';
  if (targetCustomersText.length >= 10 && !UNKNOWN_PATTERN.test(targetCustomersText)) {
    c1Points += 6;
    c1Reasons.push('+6 pts: Target customer profile is identifiable from sources.');
  } else {
    c1MissingNotes.push('0/6 pts: Target customers could not be confirmed from public sources.');
  }

  const offerings = Array.isArray(brief.apparentBusiness?.coreOfferings)
    ? brief.apparentBusiness.coreOfferings.filter((o) => typeof o === 'string' && o.trim().length > 0)
    : [];
  if (offerings.length >= 2) {
    c1Points += 6;
    c1Reasons.push(`+6 pts: ${offerings.length} concrete core offerings identified.`);
  } else if (offerings.length === 1) {
    c1Points += 3;
    c1Reasons.push('+3 pts: 1 core offering identified (partial clarity).');
    c1MissingNotes.push('Only 1 core offering listed (-3 pts vs. full clarity).');
  } else {
    c1MissingNotes.push('0/6 pts: No specific core offerings could be confirmed.');
  }

  const confidenceNote = brief.apparentBusiness?.confidenceNote?.trim() || '';
  if (PARTIAL_CONFIDENCE_PATTERN.test(confidenceNote) && c1Points > 0) {
    const deduction = Math.min(5, c1Points);
    c1Points -= deduction;
    c1MissingNotes.push(
      `-${deduction} pts conservative adjustment: Evidence confidence note indicates partial/limited public business detail.`
    );
  }

  // =========================================================================
  // Criterion 2: Observable Digital or Workflow Friction (Max 30 pts)
  // =========================================================================
  let c2Points = 0;
  const c2Reasons = [];
  const c2MissingNotes = [];

  const rawObservations = Array.isArray(brief.observations) ? brief.observations : [];
  const verifiedObservations = rawObservations.filter((obs) => {
    if (!obs || typeof obs.observation !== 'string' || obs.observation.trim().length < 20) {
      return false;
    }
    const citedValidIds = Array.isArray(obs.sourceIds)
      ? obs.sourceIds.filter((id) => validSourceIds.has(id))
      : [];
    return citedValidIds.length > 0;
  });

  const unverifiedObsCount = rawObservations.length - verifiedObservations.length;
  if (unverifiedObsCount > 0) {
    c2MissingNotes.push(
      `${unverifiedObsCount} observation(s) lacked valid supporting source references and earned 0 pts.`
    );
  }

  if (verifiedObservations.length >= 2) {
    c2Points += 25;
    c2Reasons.push(
      `+25 pts: ${verifiedObservations.length} source-verified observations of digital experience or operational workflow.`
    );
  } else if (verifiedObservations.length === 1) {
    c2Points += 15;
    c2Reasons.push('+15 pts: 1 source-verified observation found.');
    c2MissingNotes.push('Only 1 verified observation found (-10 pts vs. multiple observations).');
  } else {
    c2MissingNotes.push('0/25 pts: No source-verified observations found.');
  }

  const distinctObsSources = new Set();
  for (const obs of verifiedObservations) {
    for (const id of obs.sourceIds || []) {
      if (validSourceIds.has(id)) distinctObsSources.add(id);
    }
  }

  if (distinctObsSources.size >= 2) {
    c2Points += 5;
    c2Reasons.push(
      `+5 pts: Observations are corroborated across ${distinctObsSources.size} distinct sources.`
    );
  } else {
    c2MissingNotes.push(
      '0/5 pts: Observations rely on a single source (or no sources) rather than multiple pages.'
    );
  }

  // =========================================================================
  // Criterion 3: Grounded Opportunity Hypotheses (Max 25 pts)
  // =========================================================================
  let c3Points = 0;
  const c3Reasons = [];
  const c3MissingNotes = [];

  const rawHypotheses = Array.isArray(brief.opportunityHypotheses)
    ? brief.opportunityHypotheses
    : [];
  const groundedHypotheses = rawHypotheses.filter((hyp) => {
    if (!hyp) return false;
    const isLabelledHypothesis =
      typeof hyp.label === 'string' && hyp.label.trim().toLowerCase() === 'hypothesis';
    const hasStatement =
      typeof hyp.hypothesisStatement === 'string' && hyp.hypothesisStatement.trim().length >= 20;
    const hasBasis =
      typeof hyp.evidenceBasis === 'string' && hyp.evidenceBasis.trim().length >= 15;
    const hasVerifyStep =
      typeof hyp.whatToVerify === 'string' && hyp.whatToVerify.trim().length >= 15;
    const citedValidIds = Array.isArray(hyp.sourceIds)
      ? hyp.sourceIds.filter((id) => validSourceIds.has(id))
      : [];

    return (
      isLabelledHypothesis &&
      hasStatement &&
      hasBasis &&
      hasVerifyStep &&
      citedValidIds.length > 0
    );
  });

  const ungroundedHypCount = rawHypotheses.length - groundedHypotheses.length;
  if (ungroundedHypCount > 0) {
    c3MissingNotes.push(
      `${ungroundedHypCount} opportunity item(s) lacked hypothesis labelling, verification steps, or valid source IDs and earned 0 pts.`
    );
  }

  if (groundedHypotheses.length >= 2) {
    c3Points += 25;
    c3Reasons.push(
      `+25 pts: ${groundedHypotheses.length} opportunity hypotheses grounded in source evidence with explicit discovery verification steps.`
    );
  } else if (groundedHypotheses.length === 1) {
    c3Points += 15;
    c3Reasons.push(
      '+15 pts: 1 grounded opportunity hypothesis with evidence basis and verification step.'
    );
    c3MissingNotes.push(
      'Only 1 grounded opportunity hypothesis supported by current evidence (-10 pts vs. 2+ hypotheses).'
    );
  } else {
    c3MissingNotes.push('0/25 pts: No source-grounded opportunity hypotheses could be validated.');
  }

  // =========================================================================
  // Criterion 4: Source Verification & Footprint Depth (Max 20 pts)
  // =========================================================================
  let c4Points = 0;
  const c4Reasons = [];
  const c4MissingNotes = [];

  const hasSparseFootprintWarning = missingInfoList.some((info) =>
    SPARSE_FOOTPRINT_PATTERN.test(info)
  );

  if (validSources.length >= 3) {
    c4Points += 15;
    c4Reasons.push(`+15 pts: ${validSources.length} verifiable sources with text snippets collected.`);
  } else if (validSources.length === 2) {
    c4Points += 12;
    c4Reasons.push('+12 pts: 2 verifiable sources with text snippets collected.');
  } else if (validSources.length === 1) {
    c4Points += 8;
    c4Reasons.push('+8 pts: 1 verifiable source collected.');
    c4MissingNotes.push('Single-source evidence depth (-7 pts vs. 3+ sources).');
  } else {
    c4MissingNotes.push('0/15 pts: No verifiable sources with snippets available.');
  }

  if (validSources.length >= 2 && !hasSparseFootprintWarning) {
    c4Points += 5;
    c4Reasons.push('+5 pts: Multi-source footprint without sparse/unreachable page warnings.');
  } else {
    c4MissingNotes.push(
      '0/5 pts: Public footprint is flagged as sparse/single-page or external pages were not fetched.'
    );
  }

  // Conservative cap when footprint is sparse or single-source
  if ((validSources.length <= 1 || hasSparseFootprintWarning) && c4Points > 10) {
    const capDeduction = c4Points - 10;
    c4Points = 10;
    c4MissingNotes.push(
      `-${capDeduction} pts conservative cap: Source depth is capped at 10/20 when public footprint is sparse or unverified.`
    );
  }

  // =========================================================================
  // Final Score Aggregation & Priority Tier Mapping
  // =========================================================================
  const totalScore = c1Points + c2Points + c3Points + c4Points;

  let priority = 'Low';
  let priorityRationale = '';
  if (totalScore >= PRIORITY_THRESHOLDS.highMin) {
    priority = 'High';
    priorityRationale =
      'Strong public evidence of business offerings, multiple source-backed observations, and well-grounded opportunity hypotheses ready for human discovery validation.';
  } else if (totalScore >= PRIORITY_THRESHOLDS.mediumMin) {
    priority = 'Medium';
    priorityRationale =
      'Apparent business and at least one plausible hypothesis exist, but public evidence is partial or relies on a thin/single-source web footprint requiring further verification.';
  } else {
    priority = 'Low';
    priorityRationale =
      'Insufficient public evidence, unclear business profile, or lack of source-backed software opportunity hypotheses.';
  }

  return {
    totalScore,
    maxScore: SCORING_RUBRIC_WEIGHTS.total,
    priority,
    priorityThresholds: {
      High: '75–100',
      Medium: '45–74',
      Low: '0–44'
    },
    priorityRationale,
    scoringMethod: 'deterministic-evidence-rubric-v1',
    criteriaBreakdown: [
      {
        id: 'business-clarity',
        name: '1. Apparent Business & Offering Clarity',
        earnedPoints: c1Points,
        maxPoints: SCORING_RUBRIC_WEIGHTS.businessClarity,
        reasons: c1Reasons,
        missingOrConservativeNotes: c1MissingNotes
      },
      {
        id: 'observable-friction',
        name: '2. Observable Digital or Workflow Friction',
        earnedPoints: c2Points,
        maxPoints: SCORING_RUBRIC_WEIGHTS.observableFriction,
        reasons: c2Reasons,
        missingOrConservativeNotes: c2MissingNotes
      },
      {
        id: 'grounded-hypotheses',
        name: '3. Grounded Opportunity Hypotheses',
        earnedPoints: c3Points,
        maxPoints: SCORING_RUBRIC_WEIGHTS.groundedHypotheses,
        reasons: c3Reasons,
        missingOrConservativeNotes: c3MissingNotes
      },
      {
        id: 'source-depth',
        name: '4. Source Verification & Footprint Depth',
        earnedPoints: c4Points,
        maxPoints: SCORING_RUBRIC_WEIGHTS.sourceDepth,
        reasons: c4Reasons,
        missingOrConservativeNotes: c4MissingNotes
      }
    ],
    nonScoredAssumptionsGuardrail: [
      '0 pts awarded for assumed IT budget, company revenue, or headcount.',
      '0 pts awarded for unverified internal software systems (ERP, CRM, TMS, PMS).',
      '0 pts awarded for assumed buying urgency; all opportunities remain hypotheses to validate.'
    ]
  };
}
