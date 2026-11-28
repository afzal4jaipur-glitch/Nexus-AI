/**
 * Stage 7 — One-Company Agentic Workflow Graph (Official @langchain/langgraph StateGraph)
 *
 * Uses the real `@langchain/langgraph` package (`StateGraph`, `Annotation`, `START`, `END`)
 * to orchestrate the single-company pipeline:
 *   START -> research -> evidence_check -> scoring -> (conditional: draft_generation | skip)
 *   -> [INTERRUPT before human_review] -> human_review -> END
 */

import crypto from 'node:crypto';
import { StateGraph, Annotation, START, END } from '@langchain/langgraph';
import {
  LocalJsonCheckpointer,
  DEFAULT_CHECKPOINT_FILE
} from './langgraphRuntime.js';
import { collectCompanyBrief } from '../services/researchService.js';
import { calculateLeadScore } from '../services/leadScoringService.js';
import { generateOutreachDraft } from '../services/outreachDraftService.js';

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
 * Explicit Shared State Schema using @langchain/langgraph Annotation.Root
 */
export const CompanyWorkflowState = Annotation.Root({
  threadId: Annotation({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  validatedInput: Annotation({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  mode: Annotation({
    reducer: (_prev, next) => next,
    default: () => 'demo'
  }),
  isDemoData: Annotation({
    reducer: (_prev, next) => next,
    default: () => true
  }),
  demoNotice: Annotation({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  queriedInput: Annotation({
    reducer: (_prev, next) => next,
    default: () => ''
  }),
  serviceFocus: Annotation({
    reducer: (_prev, next) => next,
    default: () => 'Custom software development, web modernization, and workflow automation'
  }),
  generatedAt: Annotation({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  brief: Annotation({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  evidenceAssessment: Annotation({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  leadScore: Annotation({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  outreachDraft: Annotation({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  draftSkipped: Annotation({
    reducer: (_prev, next) => next,
    default: () => false
  }),
  draftSkippedReason: Annotation({
    reducer: (_prev, next) => next,
    default: () => null
  }),
  humanReview: Annotation({
    reducer: (_prev, next) => next,
    default: () => ({
      decision: 'pending',
      editedSubject: '',
      editedBody: '',
      reviewerNotes: '',
      reviewedAt: null,
      deliveryPolicy: 'RECORDED_DECISION_ONLY_NO_EMAIL_SENT'
    })
  }),
  workflowStatus: Annotation({
    reducer: (_prev, next) => next,
    default: () => 'running'
  }),
  executionPath: Annotation({
    reducer: (prev = [], next = []) => [...prev, ...next],
    default: () => []
  }),
  nodeHistory: Annotation({
    reducer: (prev = [], next = []) => [...prev, ...next],
    default: () => []
  })
});

/**
 * Evaluates whether the collected research brief has enough verifiable evidence
 * to support personalized outreach drafting.
 */
export function assessBriefEvidence(brief = {}) {
  const rawSources = Array.isArray(brief?.sources) ? brief.sources : [];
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

  const rawObservations = Array.isArray(brief?.observations) ? brief.observations : [];
  const verifiedObservations = rawObservations.filter((obs) => {
    if (!obs || typeof obs.observation !== 'string' || obs.observation.trim().length < 20) {
      return false;
    }
    const citedIds = Array.isArray(obs.sourceIds)
      ? obs.sourceIds.filter((id) => validSourceIds.has(id))
      : [];
    return citedIds.length > 0;
  });

  const rawHypotheses = Array.isArray(brief?.opportunityHypotheses)
    ? brief.opportunityHypotheses
    : [];
  const groundedHypotheses = rawHypotheses.filter((hyp) => {
    if (!hyp) return false;
    const isHypothesis =
      typeof hyp.label === 'string' && hyp.label.trim().toLowerCase() === 'hypothesis';
    const hasStatement =
      typeof hyp.hypothesisStatement === 'string' && hyp.hypothesisStatement.trim().length >= 20;
    const hasBasis =
      typeof hyp.evidenceBasis === 'string' && hyp.evidenceBasis.trim().length >= 15;
    const hasVerify =
      typeof hyp.whatToVerify === 'string' && hyp.whatToVerify.trim().length >= 15;
    const citedIds = Array.isArray(hyp.sourceIds)
      ? hyp.sourceIds.filter((id) => validSourceIds.has(id))
      : [];
    return isHypothesis && hasStatement && hasBasis && hasVerify && citedIds.length > 0;
  });

  const missingReasons = [];
  if (validSources.length === 0) {
    missingReasons.push('No verifiable public web sources with content snippets were found.');
  }
  if (verifiedObservations.length === 0) {
    missingReasons.push(
      'No factual observations linked to valid source IDs are available to anchor personalization.'
    );
  }
  if (groundedHypotheses.length === 0) {
    missingReasons.push(
      'No source-grounded opportunity hypotheses are available to frame a relevant discovery question.'
    );
  }

  const hasBaseEvidence = missingReasons.length === 0;

  return {
    validSourceCount: validSources.length,
    verifiedObservationCount: verifiedObservations.length,
    groundedHypothesisCount: groundedHypotheses.length,
    hasBaseEvidence,
    isSufficientForDraft: hasBaseEvidence,
    missingReasons
  };
}

/**
 * Conditional router executed after the `scoring` node.
 */
export function routeAfterScoring(state) {
  if (state.evidenceAssessment?.isSufficientForDraft) {
    return 'draft_generation';
  }
  return 'skip_to_human_review';
}

/**
 * Builds and compiles the One-Company LangGraph.js StateGraph using `@langchain/langgraph`.
 */
export function createCompanyResearchGraph(options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const checkpointer =
    options.checkpointer !== undefined
      ? options.checkpointer
      : new LocalJsonCheckpointer(options.checkpointFilePath || DEFAULT_CHECKPOINT_FILE, { env });

  // Node 1: Research
  async function researchNode(state) {
    const now = new Date().toISOString();
    if (state.brief && typeof state.brief === 'object') {
      return {
        queriedInput: state.queriedInput || state.brief.companyName || '',
        generatedAt: state.generatedAt || now,
        executionPath: ['research'],
        nodeHistory: [
          {
            node: 'research',
            status: 'completed',
            timestamp: now,
            summary: `Loaded research brief for "${state.brief.companyName || 'company'}".`
          }
        ]
      };
    }

    const collected = await collectCompanyBrief(state.validatedInput, { env, fetchImpl });
    return {
      mode: collected.mode,
      isDemoData: collected.isDemoData,
      demoNotice: collected.demoNotice,
      queriedInput: collected.queriedInput,
      serviceFocus: collected.serviceFocus,
      generatedAt: collected.generatedAt,
      brief: collected.brief,
      executionPath: ['research'],
      nodeHistory: [
        {
          node: 'research',
          status: 'completed',
          timestamp: now,
          summary: `Collected ${collected.brief?.sources?.length || 0} source(s) and synthesized brief for "${collected.brief?.companyName}".`
        }
      ]
    };
  }

  // Node 2: Evidence Check
  async function evidenceCheckNode(state) {
    const now = new Date().toISOString();
    const assessment = assessBriefEvidence(state.brief);

    return {
      evidenceAssessment: assessment,
      executionPath: ['evidence_check'],
      nodeHistory: [
        {
          node: 'evidence_check',
          status: 'completed',
          timestamp: now,
          summary: assessment.hasBaseEvidence
            ? `Verified ${assessment.validSourceCount} source(s), ${assessment.verifiedObservationCount} observation(s), and ${assessment.groundedHypothesisCount} grounded hypothesis/hypotheses.`
            : `Insufficient base evidence detected: ${assessment.missingReasons.join(' ')}`
        }
      ]
    };
  }

  // Node 3: Deterministic Lead Scoring (+ Conditional Routing Check)
  async function scoringNode(state) {
    const now = new Date().toISOString();
    const leadScore = calculateLeadScore(state.brief);

    const priorAssessment = state.evidenceAssessment || assessBriefEvidence(state.brief);
    const missingReasons = [...(priorAssessment.missingReasons || [])];

    if (leadScore.totalScore < 45) {
      missingReasons.push(
        `Lead score is ${leadScore.totalScore}/100 (${leadScore.priority} Priority), which is below the 45-point minimum evidence threshold for personalized outreach.`
      );
    }

    const isSufficientForDraft = priorAssessment.hasBaseEvidence && leadScore.totalScore >= 45;
    const updatedAssessment = {
      ...priorAssessment,
      isSufficientForDraft,
      missingReasons
    };

    if (!isSufficientForDraft) {
      const skippedReason = `Outreach draft generation was skipped by conditional routing because public evidence is insufficient: ${missingReasons.join(
        ' '
      )}`;
      const withheldDraft = generateOutreachDraft({
        brief: state.brief,
        leadScore,
        serviceFocus: state.serviceFocus
      });

      return {
        leadScore,
        evidenceAssessment: updatedAssessment,
        draftSkipped: true,
        draftSkippedReason: skippedReason,
        outreachDraft: {
          ...withheldDraft,
          skippedByGraphConditionalEdge: true,
          skippedReason
        },
        workflowStatus: 'awaiting_human_review',
        executionPath: ['scoring'],
        nodeHistory: [
          {
            node: 'scoring',
            status: 'completed',
            timestamp: now,
            summary: `Scored ${leadScore.totalScore}/100 (${leadScore.priority} Priority). Conditional edge routing will SKIP draft_generation.`
          }
        ]
      };
    }

    return {
      leadScore,
      evidenceAssessment: updatedAssessment,
      draftSkipped: false,
      draftSkippedReason: null,
      executionPath: ['scoring'],
      nodeHistory: [
        {
          node: 'scoring',
          status: 'completed',
          timestamp: now,
          summary: `Scored ${leadScore.totalScore}/100 (${leadScore.priority} Priority). Conditional edge routing will proceed to draft_generation.`
        }
      ]
    };
  }

  // Node 4: Outreach Draft Generation
  async function draftGenerationNode(state) {
    const now = new Date().toISOString();
    const outreachDraft = generateOutreachDraft({
      brief: state.brief,
      leadScore: state.leadScore,
      serviceFocus: state.serviceFocus
    });

    return {
      outreachDraft,
      draftSkipped: false,
      draftSkippedReason: null,
      humanReview: {
        decision: 'pending',
        editedSubject: outreachDraft.subject || '',
        editedBody: outreachDraft.body || '',
        reviewerNotes: '',
        reviewedAt: null,
        deliveryPolicy: 'RECORDED_DECISION_ONLY_NO_EMAIL_SENT'
      },
      workflowStatus: 'awaiting_human_review',
      executionPath: ['draft_generation'],
      nodeHistory: [
        {
          node: 'draft_generation',
          status: 'completed',
          timestamp: now,
          summary: `Generated personalized outreach draft tied to ${outreachDraft.personalizationTrace?.length || 0} source-backed claim(s). Pausing before human_review gate.`
        }
      ]
    };
  }

  // Node 5: Human Review Gate
  async function humanReviewNode(state) {
    const now = new Date().toISOString();
    const review = state.humanReview || {};
    const decision = (review.decision || 'pending').toLowerCase();

    return {
      humanReview: {
        decision,
        editedSubject:
          review.editedSubject !== undefined
            ? review.editedSubject
            : state.outreachDraft?.subject || '',
        editedBody:
          review.editedBody !== undefined ? review.editedBody : state.outreachDraft?.body || '',
        reviewerNotes: review.reviewerNotes || '',
        reviewedAt: review.reviewedAt || now,
        deliveryPolicy: 'RECORDED_DECISION_ONLY_NO_EMAIL_SENT'
      },
      workflowStatus: decision === 'pending' ? 'awaiting_human_review' : 'completed',
      executionPath: ['human_review'],
      nodeHistory: [
        {
          node: 'human_review',
          status: 'completed',
          timestamp: now,
          summary: `Recorded human review decision "${decision.toUpperCase()}" (no email sent).`
        }
      ]
    };
  }

  const workflow = new StateGraph(CompanyWorkflowState)
    .addNode('research', researchNode)
    .addNode('evidence_check', evidenceCheckNode)
    .addNode('scoring', scoringNode)
    .addNode('draft_generation', draftGenerationNode)
    .addNode('human_review', humanReviewNode)
    .addEdge(START, 'research')
    .addEdge('research', 'evidence_check')
    .addEdge('evidence_check', 'scoring')
    .addConditionalEdges('scoring', routeAfterScoring, {
      draft_generation: 'draft_generation',
      skip_to_human_review: 'human_review'
    })
    .addEdge('draft_generation', 'human_review')
    .addEdge('human_review', END);

  return workflow.compile({
    checkpointer,
    interruptBefore: ['human_review']
  });
}

/**
 * Formats a LangGraph StateSnapshot and graph values into a structured workflow summary.
 */
export function formatWorkflowSummary(state = {}, snapshot = null, checkpointerBackend = null) {
  const nextNodes = Array.isArray(snapshot?.next) ? [...snapshot.next] : [];
  const isInterrupted = nextNodes.length > 0;
  const threadId =
    state.threadId || snapshot?.config?.configurable?.thread_id || null;
  const checkpointId = snapshot?.config?.configurable?.checkpoint_id || null;

  return {
    threadId,
    checkpointId,
    status: isInterrupted ? 'awaiting_human_review' : state.workflowStatus || 'completed',
    interruptedBefore: isInterrupted ? nextNodes[0] : null,
    nextNodes,
    executionPath: state.executionPath || [],
    skippedNodes: state.draftSkipped ? ['draft_generation'] : [],
    draftSkipped: Boolean(state.draftSkipped),
    draftSkippedReason: state.draftSkippedReason || null,
    evidenceAssessment: state.evidenceAssessment || null,
    nodeHistory: state.nodeHistory || [],
    checkpointBackend: checkpointerBackend || 'local_json_langgraph_checkpointer',
    langgraphPackage: '@langchain/langgraph',
    durableResumeSupported: true
  };
}

/**
 * Runs the One-Company `@langchain/langgraph` StateGraph from START until it pauses
 * at the `human_review` interrupt gate.
 */
export async function runCompanyResearchWorkflow(validatedInput, options = {}) {
  const threadId = options.threadId || crypto.randomUUID();
  const compiledGraph = createCompanyResearchGraph(options);
  const config = { configurable: { thread_id: threadId } };

  const finalState = await compiledGraph.invoke(
    {
      threadId,
      validatedInput,
      mode: validatedInput.mode,
      queriedInput: validatedInput.rawInput,
      serviceFocus: validatedInput.serviceFocus
    },
    config
  );

  const snapshot = await compiledGraph.getState(config);
  const workflowSummary = formatWorkflowSummary(
    finalState,
    snapshot,
    compiledGraph.checkpointer?.backendType
  );

  return {
    mode: finalState.mode,
    isDemoData: finalState.isDemoData,
    demoNotice: finalState.demoNotice,
    queriedInput: finalState.queriedInput,
    serviceFocus: finalState.serviceFocus,
    generatedAt: finalState.generatedAt,
    brief: finalState.brief,
    leadScore: finalState.leadScore,
    outreachDraft: finalState.outreachDraft,
    humanReview: finalState.humanReview,
    workflow: workflowSummary
  };
}

/**
 * Resumes a paused `@langchain/langgraph` workflow thread at the `human_review` gate.
 * Approval or rejection only updates the recorded decision and never sends email.
 */
export async function resumeCompanyWorkflowHumanReview(threadId, reviewUpdates = {}, options = {}) {
  const compiledGraph = createCompanyResearchGraph(options);
  const config = { configurable: { thread_id: threadId } };

  let snapshot = await compiledGraph.getState(config);

  // If a saved lead was created without a prior checkpoint entry, run the graph up to the
  // human_review interrupt gate using the lead's pre-existing brief so the checkpoint is initialized.
  if ((!snapshot || !snapshot.values || !snapshot.values.brief) && options.seedFromLead) {
    const lead = options.seedFromLead;
    await compiledGraph.invoke(
      {
        threadId,
        mode: lead.researchMode || 'demo',
        isDemoData: Boolean(lead.isDemoData),
        queriedInput: lead.queriedInput || lead.companyName,
        serviceFocus: lead.serviceFocus,
        generatedAt: lead.createdAt,
        brief: lead.brief
      },
      config
    );
    snapshot = await compiledGraph.getState(config);
  }

  if (!snapshot || !snapshot.values || Object.keys(snapshot.values).length === 0) {
    return null;
  }

  const currentValues = snapshot.values;
  const currentReview = currentValues.humanReview || {};
  const now = new Date().toISOString();
  const nextReview = {
    decision:
      reviewUpdates.decision !== undefined
        ? String(reviewUpdates.decision).trim().toLowerCase()
        : currentReview.decision || 'pending',
    editedSubject:
      typeof reviewUpdates.editedSubject === 'string'
        ? reviewUpdates.editedSubject
        : currentReview.editedSubject ?? currentValues.outreachDraft?.subject ?? '',
    editedBody:
      typeof reviewUpdates.editedBody === 'string'
        ? reviewUpdates.editedBody
        : currentReview.editedBody ?? currentValues.outreachDraft?.body ?? '',
    reviewerNotes:
      typeof reviewUpdates.reviewerNotes === 'string'
        ? reviewUpdates.reviewerNotes
        : currentReview.reviewerNotes || '',
    reviewedAt: now,
    deliveryPolicy: 'RECORDED_DECISION_ONLY_NO_EMAIL_SENT'
  };

  // If the thread had already completed previously (snapshot.next is empty) and the reviewer
  // is updating their decision again, re-invoke to the interrupt gate before applying the new review.
  if (!Array.isArray(snapshot.next) || snapshot.next.length === 0) {
    await compiledGraph.invoke(
      {
        threadId,
        mode: currentValues.mode,
        isDemoData: currentValues.isDemoData,
        queriedInput: currentValues.queriedInput,
        serviceFocus: currentValues.serviceFocus,
        generatedAt: currentValues.generatedAt,
        brief: currentValues.brief
      },
      config
    );
  }

  await compiledGraph.updateState(config, {
    humanReview: nextReview
  });

  // Resume execution from the interrupt gate through `human_review` to END
  const finalState = await compiledGraph.invoke(null, config);
  const updatedSnapshot = await compiledGraph.getState(config);

  return {
    state: finalState,
    workflow: formatWorkflowSummary(
      finalState,
      updatedSnapshot,
      compiledGraph.checkpointer?.backendType
    )
  };
}
