/**
 * Stage 5 — Personalized Outreach Draft Service (Human-in-the-Loop)
 *
 * Generates ONE review-ready outreach email draft from:
 *   1. A company's research brief (`brief`)
 *   2. Its deterministic lead score (`leadScore`)
 *   3. The user's software services context (`serviceFocus`)
 *
 * Strict Guardrails:
 *   - Every personalized statement is tied to a verifiable observation and its valid source(s).
 *   - Unconfirmed opportunities are framed strictly as questions or possibilities, never as
 *     confirmed business problems.
 *   - If public evidence is insufficient (no verified observations, no valid sources, or
 *     Low priority score < 45), refuses to invent personalization and explains why.
 *   - Every draft is explicitly labelled as "Awaiting Human Review".
 *   - Never connects to email accounts or sends messages.
 */

function isValidHttpUrl(value) {
  if (!value || typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function lowerFirstChar(text = '') {
  const trimmed = text.trim();
  if (!trimmed) return '';
  // Keep acronyms like "PDF", "RFQ", "CNC", "HIPAA" uppercase if second char is uppercase
  if (trimmed.length > 1 && trimmed[0] === trimmed[0].toUpperCase() && trimmed[1] === trimmed[1].toUpperCase()) {
    return trimmed;
  }
  return trimmed[0].toLowerCase() + trimmed.slice(1);
}

function stripTrailingPeriod(text = '') {
  return text.trim().replace(/\.+$/, '');
}

/**
 * Generates a single personalized outreach email draft or an insufficient-evidence explanation.
 *
 * @param {object} params
 * @param {object} params.brief - Structured company research brief
 * @param {object} params.leadScore - Deterministic lead score object from Stage 4
 * @param {string} params.serviceFocus - User's software services context
 * @returns {object} Outreach draft object with subject, editable body, review status, and source trace
 */
export function generateOutreachDraft({ brief = {}, leadScore = null, serviceFocus = '' } = {}) {
  const companyName = brief.companyName?.trim() || 'your organization';
  const effectiveServiceFocus =
    serviceFocus?.trim() ||
    'custom software development, web modernization, and workflow automation';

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
  const validSourceMap = new Map(validSources.map((s) => [s.id, s]));

  // Filter observations to those with valid source references
  const rawObservations = Array.isArray(brief.observations) ? brief.observations : [];
  const verifiedObservations = rawObservations
    .map((obs) => {
      if (!obs || typeof obs.observation !== 'string' || obs.observation.trim().length < 20) {
        return null;
      }
      const citedSourceIds = Array.isArray(obs.sourceIds)
        ? obs.sourceIds.filter((id) => validSourceMap.has(id))
        : [];
      if (citedSourceIds.length === 0) return null;
      return {
        ...obs,
        citedSourceIds,
        resolvedSources: citedSourceIds.map((id) => ({
          id,
          title: validSourceMap.get(id).title,
          url: validSourceMap.get(id).url
        }))
      };
    })
    .filter(Boolean);

  // Filter opportunity hypotheses to those with valid source references and hypothesis framing
  const rawHypotheses = Array.isArray(brief.opportunityHypotheses)
    ? brief.opportunityHypotheses
    : [];
  const groundedHypotheses = rawHypotheses
    .map((hyp) => {
      if (!hyp) return null;
      const isHypothesis =
        typeof hyp.label === 'string' && hyp.label.trim().toLowerCase() === 'hypothesis';
      const hasStatement =
        typeof hyp.hypothesisStatement === 'string' && hyp.hypothesisStatement.trim().length >= 20;
      const hasBasis =
        typeof hyp.evidenceBasis === 'string' && hyp.evidenceBasis.trim().length >= 15;
      const hasVerify =
        typeof hyp.whatToVerify === 'string' && hyp.whatToVerify.trim().length >= 15;
      const citedSourceIds = Array.isArray(hyp.sourceIds)
        ? hyp.sourceIds.filter((id) => validSourceMap.has(id))
        : [];

      if (!isHypothesis || !hasStatement || !hasBasis || !hasVerify || citedSourceIds.length === 0) {
        return null;
      }
      return {
        ...hyp,
        citedSourceIds,
        resolvedSources: citedSourceIds.map((id) => ({
          id,
          title: validSourceMap.get(id).title,
          url: validSourceMap.get(id).url
        }))
      };
    })
    .filter(Boolean);

  const numericScore = typeof leadScore?.totalScore === 'number' ? leadScore.totalScore : null;
  const priority = leadScore?.priority || 'Unknown';

  // Check if evidence is too thin to write an honest personalized outreach email
  const reasonsForInsufficiency = [];
  if (validSources.length === 0) {
    reasonsForInsufficiency.push('No verifiable public web sources with content snippets were found.');
  }
  if (verifiedObservations.length === 0) {
    reasonsForInsufficiency.push(
      'No factual observations linked to valid source IDs are available to anchor personalization.'
    );
  }
  if (groundedHypotheses.length === 0) {
    reasonsForInsufficiency.push(
      'No source-grounded opportunity hypotheses are available to frame a relevant discovery question.'
    );
  }
  if (numericScore !== null && numericScore < 45) {
    reasonsForInsufficiency.push(
      `Lead score is ${numericScore}/100 (${priority} Priority), which is below the 45-point minimum evidence threshold for personalized outreach.`
    );
  }

  if (reasonsForInsufficiency.length > 0) {
    return {
      status: 'insufficient_evidence',
      canDraft: false,
      reviewStatus: 'AWAITING_HUMAN_REVIEW',
      reviewLabel: 'Awaiting Human Review — Draft Withheld Due to Insufficient Evidence',
      deliveryNote: 'Draft only. Nexus AI does not connect to email accounts or send messages.',
      companyName,
      leadPriority: priority,
      leadScoreTotal: numericScore,
      serviceFocus: effectiveServiceFocus,
      insufficientEvidenceExplanation:
        'Nexus AI did not generate a personalized outreach email because there is too little verified public evidence. Inventing personalized claims without source backing is disabled.',
      insufficientEvidenceReasons: reasonsForInsufficiency,
      subject: '',
      body: '',
      personalizationTrace: [],
      guardrailsApplied: [
        'Refused to invent personalized observations when valid source references are missing.',
        'Refused to assume internal business problems, budgets, or urgency.',
        'No email account connection or automated sending is enabled.'
      ]
    };
  }

  // We have sufficient verified evidence to construct a grounded, exploratory draft
  const primaryObs = verifiedObservations[0];
  const secondaryObs = verifiedObservations.length > 1 ? verifiedObservations[1] : null;
  const primaryHyp = groundedHypotheses[0];

  const subject = `Question about ${companyName}'s ${
    primaryObs.category ? primaryObs.category.replace(/\s*\(Sample\)\s*/i, '') : 'digital workflow'
  } — exploring ${primaryHyp.title}`;

  const primaryObsSentence = `While reviewing ${companyName}'s public pages, I noticed that ${lowerFirstChar(
    stripTrailingPeriod(primaryObs.observation)
  )} [${primaryObs.citedSourceIds.join(', ')}].`;

  const secondaryObsSentence = secondaryObs
    ? ` I also saw that ${lowerFirstChar(
        stripTrailingPeriod(secondaryObs.observation)
      )} [${secondaryObs.citedSourceIds.join(', ')}].`
    : '';

  const possibilitySentence = `Our software services team specializes in ${lowerFirstChar(
    stripTrailingPeriod(effectiveServiceFocus)
  )}. Because we only see your public presence from the outside, we wanted to ask whether exploring a ${lowerFirstChar(
    stripTrailingPeriod(primaryHyp.title)
  )} might be a helpful possibility—or if your current process already serves your team well [${primaryHyp.citedSourceIds.join(
    ', '
  )}].`;

  const verificationQuestion = `In particular, we would be curious to learn: ${lowerFirstChar(
    stripTrailingPeriod(primaryHyp.whatToVerify)
  )}?`;

  const bodyLines = [
    `Hi ${companyName} Team,`,
    '',
    `${primaryObsSentence}${secondaryObsSentence}`,
    '',
    possibilitySentence,
    '',
    verificationQuestion,
    '',
    `If exploring this possibility is relevant to your roadmap, would you be open to a brief 15-minute intro call next week?`,
    '',
    `Best regards,`,
    `[Your Name]`,
    `[Your Software Services Company]`
  ];

  const body = bodyLines.join('\n');

  // Build explicit personalization trace linking every personalized claim to observations & sources
  const personalizationTrace = [
    {
      id: 'trace-1',
      type: 'Verified Observation',
      draftStatement: primaryObsSentence,
      observationId: primaryObs.id,
      underlyingEvidence: primaryObs.observation,
      sourceIds: primaryObs.citedSourceIds,
      sources: primaryObs.resolvedSources
    }
  ];

  if (secondaryObs) {
    personalizationTrace.push({
      id: 'trace-2',
      type: 'Verified Observation',
      draftStatement: secondaryObsSentence.trim(),
      observationId: secondaryObs.id,
      underlyingEvidence: secondaryObs.observation,
      sourceIds: secondaryObs.citedSourceIds,
      sources: secondaryObs.resolvedSources
    });
  }

  personalizationTrace.push({
    id: `trace-${personalizationTrace.length + 1}`,
    type: 'Opportunity Hypothesis (Framed as Possibility & Question)',
    draftStatement: `${possibilitySentence} ${verificationQuestion}`,
    hypothesisId: primaryHyp.id,
    observationId: primaryObs.id,
    underlyingEvidence: `${primaryHyp.hypothesisStatement} (Basis: ${primaryHyp.evidenceBasis})`,
    sourceIds: primaryHyp.citedSourceIds,
    sources: primaryHyp.resolvedSources
  });

  const missingInfoReminders = Array.isArray(brief.missingOrUncertainInfo)
    ? brief.missingOrUncertainInfo.slice(0, 3)
    : [];

  return {
    status: 'ready_for_review',
    canDraft: true,
    reviewStatus: 'AWAITING_HUMAN_REVIEW',
    reviewLabel: 'Awaiting Human Review — Verify Before Sending Manually',
    deliveryNote:
      'Draft only. Nexus AI does not connect to email accounts or send outreach automatically.',
    companyName,
    leadPriority: priority,
    leadScoreTotal: numericScore,
    serviceFocus: effectiveServiceFocus,
    subject,
    body,
    personalizationTrace,
    missingInfoReminders,
    guardrailsApplied: [
      'Every personalized observation cites its verifiable observation ID and source ID(s).',
      'Unconfirmed opportunities are framed as exploratory questions/possibilities, never as confirmed problems.',
      'Requires human review and editing; automated email sending is disabled.'
    ]
  };
}
