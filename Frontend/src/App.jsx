import React, { useState, useEffect } from 'react';

const DEFAULT_SERVICE_FOCUS =
  'Custom software development, web modernization, and workflow automation';

// Configurable Backend API Base URL for Netlify production deployment.
// In local development, defaults to '' so Vite's /api proxy forwards to http://localhost:3001.
const API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

function apiUrl(path) {
  return `${API_BASE_URL}${path}`;
}

export default function App() {
  const [health, setHealth] = useState(null);
  const [healthError, setHealthError] = useState(null);

  // Navigation tab: 'workspace' | 'saved_leads'
  const [activeTab, setActiveTab] = useState('workspace');

  // Research input state
  const [query, setQuery] = useState('');
  const [serviceFocus, setServiceFocus] = useState(DEFAULT_SERVICE_FOCUS);
  const [mode, setMode] = useState('demo');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);

  // Editable outreach & human review state (Stage 5 & Stage 6)
  const [activeSavedLeadId, setActiveSavedLeadId] = useState(null);
  const [draftSubject, setDraftSubject] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [reviewDecision, setReviewDecision] = useState('pending');
  const [reviewedAt, setReviewedAt] = useState(null);
  const [savingLead, setSavingLead] = useState(false);
  const [saveBanner, setSaveBanner] = useState(null);
  const [copiedNotice, setCopiedNotice] = useState(false);

  // Saved Leads Dashboard state (Stage 6)
  const [savedLeads, setSavedLeads] = useState([]);
  const [storageBackend, setStorageBackend] = useState('local_json_fallback');
  const [loadingLeads, setLoadingLeads] = useState(false);
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [decisionFilter, setDecisionFilter] = useState('ALL');

  useEffect(() => {
    async function initApp() {
      try {
        const res = await fetch(apiUrl('/api/health'));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        setHealth(data);
        setMode(data.liveReady ? 'live' : 'demo');
        if (data.storage?.activeStorage) {
          setStorageBackend(data.storage.activeStorage);
        }
      } catch {
        setHealthError(
          'Could not connect to the Nexus AI backend on port 3001. Make sure the backend server is running.'
        );
      }
      await fetchSavedLeads();
    }
    initApp();
  }, []);

  async function fetchSavedLeads() {
    setLoadingLeads(true);
    try {
      const res = await fetch(apiUrl('/api/leads'));
      if (!res.ok) return;
      const data = await res.json();
      if (data.ok) {
        setSavedLeads(Array.isArray(data.leads) ? data.leads : []);
        if (data.storageBackend) {
          setStorageBackend(data.storageBackend);
        }
      }
    } catch {
      // Ignore transient dashboard load error on startup
    } finally {
      setLoadingLeads(false);
    }
  }

  async function runResearch(overrideQuery, overrideMode) {
    const targetQuery = overrideQuery !== undefined ? overrideQuery : query;
    const targetMode = overrideMode !== undefined ? overrideMode : mode;

    setLoading(true);
    setError(null);
    setSaveBanner(null);

    try {
      const response = await fetch(apiUrl('/api/research/company'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: targetQuery,
          mode: targetMode,
          serviceFocus
        })
      });

      const payload = await response.json();
      if (!response.ok || !payload.ok) {
        setError(
          payload.error || {
            code: 'REQUEST_FAILED',
            message: 'Failed to complete company research.'
          }
        );
        setResult(null);
        setActiveSavedLeadId(null);
      } else {
        setResult(payload);
        setActiveSavedLeadId(null);
        setDraftSubject(payload.outreachDraft?.subject || '');
        setDraftBody(payload.outreachDraft?.body || '');
        setReviewerNotes('');
        setReviewDecision('pending');
        setReviewedAt(null);
        setCopiedNotice(false);
        setActiveTab('workspace');
      }
    } catch {
      setError({
        code: 'NETWORK_ERROR',
        message:
          'Unable to reach the research backend. Confirm that the Express server is running on port 3001.'
      });
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    runResearch();
  }

  function handleSelectSample(sampleQuery) {
    setQuery(sampleQuery);
    setMode('demo');
    runResearch(sampleQuery, 'demo');
  }

  // Save a newly researched lead to MongoDB / Local JSON Fallback
  async function handleSaveNewLead() {
    if (!result?.brief || !result?.leadScore) return;
    setSavingLead(true);
    setSaveBanner(null);

    try {
      const res = await fetch(apiUrl('/api/leads'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          brief: result.brief,
          leadScore: result.leadScore,
          outreachDraft: result.outreachDraft,
          workflow: result.workflow,
          queriedInput: result.queriedInput || query,
          serviceFocus: result.serviceFocus || serviceFocus,
          mode: result.mode,
          isDemoData: result.isDemoData,
          editedSubject: draftSubject,
          editedBody: draftBody,
          reviewerNotes
        })
      });

      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error?.message || 'Failed to save lead.');
      }

      const saved = data.lead;
      setActiveSavedLeadId(saved.id);
      setReviewDecision(saved.humanReview?.decision || 'pending');
      setReviewedAt(saved.humanReview?.reviewedAt || null);
      setSaveBanner({
        type: 'success',
        message: `Saved "${saved.companyName}" to Saved Leads (${
          data.storageBackend === 'mongodb' ? 'MongoDB' : 'Local JSON Fallback'
        }).`
      });
      await fetchSavedLeads();
    } catch (err) {
      setSaveBanner({
        type: 'error',
        message: err.message || 'Could not save lead.'
      });
    } finally {
      setSavingLead(false);
    }
  }

  // Update review decision, notes, or edited draft on a saved lead (or save first if not yet saved)
  async function handleRecordReview(nextDecision) {
    setSavingLead(true);
    setSaveBanner(null);

    try {
      let targetLeadId = activeSavedLeadId;

      // If lead hasn't been saved yet, save it first so the review decision is persisted
      if (!targetLeadId) {
        const createRes = await fetch(apiUrl('/api/leads'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            brief: result.brief,
            leadScore: result.leadScore,
            outreachDraft: result.outreachDraft,
            queriedInput: result.queriedInput || query,
            serviceFocus: result.serviceFocus || serviceFocus,
            mode: result.mode,
            isDemoData: result.isDemoData,
            editedSubject: draftSubject,
            editedBody: draftBody,
            reviewerNotes
          })
        });
        const createData = await createRes.json();
        if (!createRes.ok || !createData.ok) {
          throw new Error(createData.error?.message || 'Could not save lead before review.');
        }
        targetLeadId = createData.lead.id;
        setActiveSavedLeadId(targetLeadId);
      }

      const decisionToSave = nextDecision !== undefined ? nextDecision : reviewDecision;
      const patchRes = await fetch(
        apiUrl(`/api/leads/${encodeURIComponent(targetLeadId)}/review`),
        {
          method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision: decisionToSave,
          editedSubject: draftSubject,
          editedBody: draftBody,
          reviewerNotes
        })
      });

      const patchData = await patchRes.json();
      if (!patchRes.ok || !patchData.ok) {
        throw new Error(patchData.error?.message || 'Failed to update human review.');
      }

      const updated = patchData.lead;
      setReviewDecision(updated.humanReview.decision);
      setReviewedAt(updated.humanReview.reviewedAt);
      if (updated.workflow) {
        setResult((prev) => (prev ? { ...prev, workflow: updated.workflow } : prev));
      }
      setSaveBanner({
        type: 'success',
        message: `Recorded human review decision: "${updated.humanReview.decision.toUpperCase()}" (Draft & notes saved; no email sent).`
      });
      await fetchSavedLeads();
    } catch (err) {
      setSaveBanner({
        type: 'error',
        message: err.message || 'Could not update human review.'
      });
    } finally {
      setSavingLead(false);
    }
  }

  function handleOpenSavedLead(lead) {
    setResult({
      ok: true,
      mode: lead.researchMode || 'demo',
      isDemoData: Boolean(lead.isDemoData),
      demoNotice: lead.isDemoData
        ? 'Loaded from Saved Leads (originally generated in Demo Mode).'
        : null,
      queriedInput: lead.queriedInput,
      serviceFocus: lead.serviceFocus,
      generatedAt: lead.createdAt,
      brief: lead.brief,
      leadScore: lead.leadScore,
      outreachDraft: lead.outreachDraft,
      workflow: lead.workflow || null
    });
    setQuery(lead.queriedInput || lead.companyName || '');
    setServiceFocus(lead.serviceFocus || DEFAULT_SERVICE_FOCUS);
    setActiveSavedLeadId(lead.id);
    setDraftSubject(lead.humanReview?.editedSubject ?? lead.outreachDraft?.subject ?? '');
    setDraftBody(lead.humanReview?.editedBody ?? lead.outreachDraft?.body ?? '');
    setReviewerNotes(lead.humanReview?.reviewerNotes || '');
    setReviewDecision(lead.humanReview?.decision || 'pending');
    setReviewedAt(lead.humanReview?.reviewedAt || null);
    setSaveBanner(null);
    setError(null);
    setActiveTab('workspace');
  }

  async function handleDeleteSavedLead(id, companyName) {
    try {
      const res = await fetch(apiUrl(`/api/leads/${encodeURIComponent(id)}`), {
        method: 'DELETE'
      });
      if (res.ok) {
        if (activeSavedLeadId === id) {
          setActiveSavedLeadId(null);
        }
        await fetchSavedLeads();
        setSaveBanner({
          type: 'success',
          message: `Removed "${companyName}" from Saved Leads.`
        });
      }
    } catch {
      // Ignore error
    }
  }

  const brief = result?.brief;
  const leadScore = result?.leadScore;
  const outreachDraft = result?.outreachDraft;
  const workflow = result?.workflow;
  const sourceMap = new Map((brief?.sources || []).map((s) => [s.id, s]));

  function handleResetDraft() {
    if (!outreachDraft) return;
    setDraftSubject(outreachDraft.subject || '');
    setDraftBody(outreachDraft.body || '');
    setCopiedNotice(false);
  }

  async function handleCopyDraft() {
    const formatted = `Subject: ${draftSubject}\n\n${draftBody}`;
    try {
      await navigator.clipboard.writeText(formatted);
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 2500);
    } catch {
      setCopiedNotice(false);
    }
  }

  const filteredSavedLeads = savedLeads.filter((lead) => {
    if (priorityFilter !== 'ALL' && lead.leadScore?.priority !== priorityFilter) {
      return false;
    }
    if (decisionFilter !== 'ALL' && (lead.humanReview?.decision || 'pending') !== decisionFilter) {
      return false;
    }
    return true;
  });

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-row">
          <div>
            <span className="stage-pill">
              Stage 7 — LangGraph.js Agentic Workflow Orchestration
            </span>
            <h1>Nexus AI</h1>
            <p className="subtitle">
              Business Research &amp; Intelligence for Software Services Teams
            </p>
          </div>

          <div className="status-card">
            <div className="status-title">Backend &amp; Storage Status</div>
            <div className="status-badges-stack">
              {healthError ? (
                <span className="badge badge-error">Backend Offline</span>
              ) : !health ? (
                <span className="badge badge-neutral">Checking...</span>
              ) : health.liveReady ? (
                <span className="badge badge-live">Live APIs Ready (Gemini + Tavily)</span>
              ) : (
                <span className="badge badge-demo">
                  Demo Ready (Missing: {health.missingKeys.join(', ')})
                </span>
              )}

              <span className="badge badge-neutral">
                Storage:{' '}
                {storageBackend === 'mongodb' ? 'MongoDB Connected' : 'Local JSON Fallback'}
              </span>
            </div>
          </div>
        </div>

        {/* Top Navigation Tabs */}
        <nav className="nav-tabs" aria-label="Primary Views">
          <button
            type="button"
            className={`nav-tab-btn ${activeTab === 'workspace' ? 'active' : ''}`}
            onClick={() => setActiveTab('workspace')}
          >
            Research &amp; Review Workspace
          </button>
          <button
            type="button"
            className={`nav-tab-btn ${activeTab === 'saved_leads' ? 'active' : ''}`}
            onClick={() => {
              setActiveTab('saved_leads');
              fetchSavedLeads();
            }}
          >
            Saved Leads Dashboard ({savedLeads.length})
          </button>
        </nav>
      </header>

      <main className="main-content">
        {activeTab === 'saved_leads' ? (
          /* ================================================================
             Saved Leads Dashboard View (Stage 6)
             ================================================================ */
          <section className="card dashboard-card">
            <div className="dashboard-header-row">
              <div>
                <span className="section-eyebrow">Stage 6 — Lead Persistence &amp; Human Review</span>
                <h2>Saved Leads Dashboard</h2>
                <p className="helper-text">
                  Sorted automatically by <strong>Priority Tier</strong> (High → Medium → Low) and{' '}
                  <strong>Lead Score</strong> (highest first). Approval is a recorded review
                  decision only—no emails are sent.
                </p>
              </div>
              <div className="dashboard-controls">
                <div className="filter-group">
                  <label htmlFor="priority-filter">Priority:</label>
                  <select
                    id="priority-filter"
                    value={priorityFilter}
                    onChange={(e) => setPriorityFilter(e.target.value)}
                  >
                    <option value="ALL">All Priorities</option>
                    <option value="High">High (75–100)</option>
                    <option value="Medium">Medium (45–74)</option>
                    <option value="Low">Low (0–44)</option>
                  </select>
                </div>

                <div className="filter-group">
                  <label htmlFor="decision-filter">Review Status:</label>
                  <select
                    id="decision-filter"
                    value={decisionFilter}
                    onChange={(e) => setDecisionFilter(e.target.value)}
                  >
                    <option value="ALL">All Decisions</option>
                    <option value="pending">Pending Review</option>
                    <option value="approved">Approved</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
              </div>
            </div>

            {loadingLeads ? (
              <p className="muted">Loading saved leads...</p>
            ) : filteredSavedLeads.length === 0 ? (
              <div className="empty-dashboard-box">
                <h3>No Saved Leads Match Your View</h3>
                <p>
                  Research a company in the <strong>Research &amp; Review Workspace</strong> and
                  click <strong>Save Lead to Dashboard</strong> to track its brief, score, outreach
                  draft, and review decision here.
                </p>
                <button
                  type="button"
                  className="primary-btn"
                  onClick={() => setActiveTab('workspace')}
                >
                  Go to Research Workspace
                </button>
              </div>
            ) : (
              <div className="saved-leads-list">
                {filteredSavedLeads.map((lead, idx) => {
                  const decision = lead.humanReview?.decision || 'pending';
                  return (
                    <div key={lead.id} className="saved-lead-card">
                      <div className="saved-lead-top">
                        <div className="saved-lead-title-group">
                          <span className="rank-pill">#{idx + 1}</span>
                          <div>
                            <h3>{lead.companyName}</h3>
                            <span className="saved-lead-sub">
                              {lead.industry}
                              {lead.websiteUrl ? ` • ${lead.websiteUrl}` : ''}
                            </span>
                          </div>
                        </div>

                        <div className="saved-lead-badges">
                          <span
                            className={`priority-badge priority-${lead.leadScore?.priority?.toLowerCase()}`}
                          >
                            {lead.leadScore?.priority} ({lead.leadScore?.totalScore}/100)
                          </span>
                          <span className={`decision-badge decision-${decision}`}>
                            Review: {decision.toUpperCase()}
                          </span>
                        </div>
                      </div>

                      <p className="saved-lead-summary">{lead.brief?.apparentBusiness?.summary}</p>

                      <div className="saved-lead-meta-grid">
                        <div>
                          <strong>Draft Subject:</strong>{' '}
                          <span>
                            {lead.humanReview?.editedSubject ||
                              lead.outreachDraft?.subject ||
                              'No draft generated (insufficient evidence)'}
                          </span>
                        </div>
                        <div>
                          <strong>Reviewer Notes:</strong>{' '}
                          <span>
                            {lead.humanReview?.reviewerNotes
                              ? lead.humanReview.reviewerNotes
                              : 'No reviewer notes added yet.'}
                          </span>
                        </div>
                      </div>

                      <div className="saved-lead-actions">
                        <button
                          type="button"
                          className="primary-btn"
                          onClick={() => handleOpenSavedLead(lead)}
                        >
                          Open &amp; Review Lead
                        </button>
                        <button
                          type="button"
                          className="secondary-btn"
                          onClick={() => handleDeleteSavedLead(lead.id, lead.companyName)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          /* ================================================================
             Research & Review Workspace View
             ================================================================ */
          <>
            {/* Screen 1 / Input Panel */}
            <section className="card input-card">
              <h2>1. Start a Company Research Task</h2>
              <p className="helper-text">
                Enter a single company name or website address. Nexus AI will gather public sources,
                summarize the apparent business, calculate a deterministic lead score, and prepare a
                review-ready outreach draft.
              </p>

              <form onSubmit={handleSubmit} className="research-form">
                <div className="form-row">
                  <label htmlFor="company-query">Company Name or Website URL</label>
                  <div className="input-with-button">
                    <input
                      id="company-query"
                      type="text"
                      placeholder="e.g., GreenLeaf Regional Logistics or https://stripe.com"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      disabled={loading}
                    />
                    <button type="submit" className="primary-btn" disabled={loading}>
                      {loading ? 'Researching...' : 'Research Company'}
                    </button>
                  </div>
                </div>

                <div className="form-grid">
                  <div className="form-row">
                    <label htmlFor="service-focus">
                      Your Software Services Context <span className="muted">(guides hypotheses)</span>
                    </label>
                    <input
                      id="service-focus"
                      type="text"
                      value={serviceFocus}
                      onChange={(e) => setServiceFocus(e.target.value)}
                      disabled={loading}
                    />
                  </div>

                  <div className="form-row">
                    <label>Research Execution Mode</label>
                    <div className="mode-toggle" role="group" aria-label="Research Execution Mode">
                      <button
                        type="button"
                        className={`mode-btn ${mode === 'live' ? 'active-live' : ''}`}
                        onClick={() => setMode('live')}
                        disabled={loading}
                      >
                        Live Research (Tavily + Gemini)
                      </button>
                      <button
                        type="button"
                        className={`mode-btn ${mode === 'demo' ? 'active-demo' : ''}`}
                        onClick={() => setMode('demo')}
                        disabled={loading}
                      >
                        Demo Mode (Sample Data)
                      </button>
                    </div>
                  </div>
                </div>
              </form>

              {health?.demoSamples?.length > 0 && (
                <div className="samples-bar">
                  <span className="samples-label">Try a Demo Sample Company:</span>
                  <div className="samples-list">
                    {health.demoSamples.map((sample) => (
                      <button
                        key={sample.id}
                        type="button"
                        className="sample-chip"
                        onClick={() => handleSelectSample(sample.query)}
                        disabled={loading}
                        title={sample.description}
                      >
                        {sample.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* Error Display */}
            {error && (
              <section className="card error-banner" role="alert">
                <div className="error-header">
                  <span className="badge badge-error">{error.code || 'ERROR'}</span>
                  <h3>Research Could Not Complete</h3>
                </div>
                <p>{error.message}</p>
                {error.code === 'CREDENTIALS_MISSING' && (
                  <div className="error-actions">
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => {
                        setMode('demo');
                        runResearch(query || 'https://greenleaflogistics.example.com', 'demo');
                      }}
                    >
                      Switch to Demo Mode &amp; Run Sample Research
                    </button>
                  </div>
                )}
              </section>
            )}

            {/* Save / Review Status Feedback Banner */}
            {saveBanner && (
              <div
                className={`save-feedback-banner ${
                  saveBanner.type === 'error' ? 'banner-error' : 'banner-success'
                }`}
                role="status"
              >
                <span>{saveBanner.message}</span>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => setActiveTab('saved_leads')}
                >
                  View Saved Leads Dashboard →
                </button>
              </div>
            )}

            {/* Screen 2 / Research Brief Results */}
            {brief && (
              <div className="brief-container">
                {result.isDemoData && (
                  <div className="demo-alert-banner" role="status">
                    <strong>DEMO MODE — SAMPLE DATA:</strong> {result.demoNotice}
                  </div>
                )}

                {/* Quick Save Lead Bar */}
                <div className="save-lead-bar">
                  <div>
                    <strong>Lead Persistence:</strong>{' '}
                    {activeSavedLeadId ? (
                      <span>
                        Saved to Dashboard • Current Review Status:{' '}
                        <strong className={`inline-decision decision-${reviewDecision}`}>
                          {reviewDecision.toUpperCase()}
                        </strong>
                      </span>
                    ) : (
                      <span>Unsaved research result — save this company to track review status.</span>
                    )}
                  </div>
                  <div className="save-lead-bar-actions">
                    {!activeSavedLeadId ? (
                      <button
                        type="button"
                        className="primary-btn"
                        onClick={handleSaveNewLead}
                        disabled={savingLead}
                      >
                        {savingLead ? 'Saving...' : 'Save Lead to Dashboard'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="secondary-btn"
                        onClick={() => setActiveTab('saved_leads')}
                      >
                        Open Saved Leads ({savedLeads.length})
                      </button>
                    )}
                  </div>
                </div>

                {/* Stage 7: LangGraph.js StateGraph Execution Trace */}
                {workflow && (
                  <section className="card brief-section workflow-section">
                    <div className="workflow-header-row">
                      <div>
                        <span className="section-eyebrow">
                          Stage 7 — LangGraph.js StateGraph Execution &amp; Checkpointer
                        </span>
                        <h3>Agentic Workflow State &amp; Conditional Routing</h3>
                      </div>
                      <div className="workflow-badges">
                        <span
                          className={`badge ${
                            workflow.status === 'completed' ? 'badge-live' : 'badge-demo'
                          }`}
                        >
                          Graph Status:{' '}
                          {workflow.status === 'awaiting_human_review'
                            ? 'PAUSED AT HUMAN_REVIEW GATE'
                            : 'COMPLETED (END)'}
                        </span>
                        {workflow.threadId && (
                          <span className="badge badge-neutral">
                            Thread: {workflow.threadId.slice(0, 8)}...
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="graph-nodes-flow" aria-label="StateGraph Node Progression">
                      {[
                        { id: 'research', label: '1. research' },
                        { id: 'evidence_check', label: '2. evidence_check' },
                        { id: 'scoring', label: '3. scoring' },
                        { id: 'draft_generation', label: '4. draft_generation' },
                        { id: 'human_review', label: '5. human_review (Gate)' }
                      ].map((nodeItem) => {
                        const executed = (workflow.executionPath || []).includes(nodeItem.id);
                        const skipped = (workflow.skippedNodes || []).includes(nodeItem.id);
                        const pausedHere = workflow.interruptedBefore === nodeItem.id;
                        let statusClass = 'node-pending';
                        let statusTag = 'Pending';
                        if (executed) {
                          statusClass = 'node-executed';
                          statusTag = 'Executed';
                        } else if (skipped) {
                          statusClass = 'node-skipped';
                          statusTag = 'Skipped (Conditional Edge)';
                        } else if (pausedHere) {
                          statusClass = 'node-paused';
                          statusTag = 'Paused (Interrupt Gate)';
                        }

                        return (
                          <div key={nodeItem.id} className={`graph-node-pill ${statusClass}`}>
                            <div className="graph-node-name">{nodeItem.label}</div>
                            <div className="graph-node-status">{statusTag}</div>
                          </div>
                        );
                      })}
                    </div>

                    {workflow.draftSkipped && workflow.draftSkippedReason && (
                      <div className="workflow-skip-alert" role="status">
                        <strong>Conditional Edge Routing — Draft Skipped:</strong>{' '}
                        {workflow.draftSkippedReason}
                      </div>
                    )}

                    {workflow.nodeHistory?.length > 0 && (
                      <ul className="workflow-history-list">
                        {workflow.nodeHistory.map((entry, idx) => (
                          <li key={idx}>
                            <strong>[{entry.node}]</strong> {entry.summary}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}

                {/* Apparent Business Summary */}
                <section className="card brief-section">
                  <div className="brief-title-row">
                    <div>
                      <span className="section-eyebrow">2. Company Research Brief</span>
                      <h2>{brief.companyName}</h2>
                      {brief.websiteUrl && (
                        <a
                          href={brief.websiteUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="website-link"
                        >
                          {brief.websiteUrl}
                        </a>
                      )}
                    </div>
                    <div className="meta-badges">
                      <span className={`badge ${result.isDemoData ? 'badge-demo' : 'badge-live'}`}>
                        {result.isDemoData ? 'Demo Dataset' : 'Live Web Research'}
                      </span>
                      <span className="badge badge-neutral">{brief.industry}</span>
                    </div>
                  </div>

                  <div className="business-summary-box">
                    <h3>Apparent Business</h3>
                    <p className="summary-lead">{brief.apparentBusiness?.summary}</p>
                    <div className="summary-grid">
                      <div>
                        <h4>Target Customers</h4>
                        <p>{brief.apparentBusiness?.targetCustomers}</p>
                      </div>
                      <div>
                        <h4>Apparent Core Offerings</h4>
                        {brief.apparentBusiness?.coreOfferings?.length > 0 ? (
                          <ul>
                            {brief.apparentBusiness.coreOfferings.map((item, i) => (
                              <li key={i}>{item}</li>
                            ))}
                          </ul>
                        ) : (
                          <p className="muted">Not explicitly listed in available sources.</p>
                        )}
                      </div>
                    </div>
                    <p className="confidence-note">
                      <strong>Evidence Confidence Note:</strong>{' '}
                      {brief.apparentBusiness?.confidenceNote}
                    </p>
                  </div>
                </section>

                {/* Transparent Lead Score & Rubric Breakdown */}
                {leadScore && (
                  <section className="card brief-section score-section">
                    <div className="score-header-row">
                      <div>
                        <span className="section-eyebrow">Deterministic Evidence Rubric (100 Pts)</span>
                        <h3>Transparent Lead Score</h3>
                      </div>
                      <div className="score-summary-badges">
                        <div className="score-number-box">
                          <span className="score-value">{leadScore.totalScore}</span>
                          <span className="score-max">/ {leadScore.maxScore}</span>
                        </div>
                        <span
                          className={`priority-badge priority-${leadScore.priority?.toLowerCase()}`}
                        >
                          {leadScore.priority} Priority
                        </span>
                      </div>
                    </div>

                    <p className="score-rationale">{leadScore.priorityRationale}</p>
                    <div className="thresholds-bar">
                      <span>
                        <strong>Priority Mapping:</strong> High ({leadScore.priorityThresholds?.High}){' '}
                        • Medium ({leadScore.priorityThresholds?.Medium}) • Low (
                        {leadScore.priorityThresholds?.Low})
                      </span>
                      <span>
                        <strong>Method:</strong> Deterministic Code Calculation (Not AI-Guessed)
                      </span>
                    </div>

                    <div className="criteria-grid">
                      {(leadScore.criteriaBreakdown || []).map((criterion) => (
                        <div key={criterion.id} className="criterion-card">
                          <div className="criterion-top">
                            <h4>{criterion.name}</h4>
                            <span className="criterion-pts">
                              {criterion.earnedPoints} / {criterion.maxPoints} pts
                            </span>
                          </div>

                          {criterion.reasons?.length > 0 && (
                            <ul className="criterion-reasons">
                              {criterion.reasons.map((r, idx) => (
                                <li key={idx} className="reason-earned">
                                  {r}
                                </li>
                              ))}
                            </ul>
                          )}

                          {criterion.missingOrConservativeNotes?.length > 0 && (
                            <ul className="criterion-notes">
                              {criterion.missingOrConservativeNotes.map((n, idx) => (
                                <li key={idx} className="reason-missing">
                                  {n}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>

                    {leadScore.nonScoredAssumptionsGuardrail?.length > 0 && (
                      <div className="guardrail-box">
                        <strong>Unsupported Assumptions Guardrail (0 Points Awarded):</strong>
                        <ul>
                          {leadScore.nonScoredAssumptionsGuardrail.map((rule, idx) => (
                            <li key={idx}>{rule}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </section>
                )}

                {/* Relevant Observations */}
                <section className="card brief-section">
                  <h3>Relevant Observations (Evidence-Based)</h3>
                  <p className="section-desc">
                    Factual observations gathered from the company’s website and public sources.
                  </p>
                  {brief.observations?.length > 0 ? (
                    <div className="stack-list">
                      {brief.observations.map((obs) => (
                        <div key={obs.id} className="item-card observation-card">
                          <div className="item-card-top">
                            <span className="category-tag">{obs.category}</span>
                            <div className="source-pills">
                              {(obs.sourceIds || []).map((srcId) => {
                                const src = sourceMap.get(srcId);
                                return (
                                  <a
                                    key={srcId}
                                    href={`#source-${srcId}`}
                                    className="source-pill"
                                    title={src ? src.title : srcId}
                                  >
                                    Source: {srcId}
                                  </a>
                                );
                              })}
                            </div>
                          </div>
                          <p className="observation-text">{obs.observation}</p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No specific observations could be verified from sources.</p>
                  )}
                </section>

                {/* Potential Opportunities (Explicitly Labelled as Hypotheses) */}
                <section className="card brief-section">
                  <h3>Potential Software Opportunities (Hypotheses to Validate)</h3>
                  <p className="section-desc">
                    Possible ways your software services team might help. These are{' '}
                    <strong>unconfirmed hypotheses</strong> based on external observations—not
                    confirmed internal problems.
                  </p>
                  {brief.opportunityHypotheses?.length > 0 ? (
                    <div className="stack-list">
                      {brief.opportunityHypotheses.map((hyp) => (
                        <div key={hyp.id} className="item-card hypothesis-card">
                          <div className="item-card-top">
                            <span className="hypothesis-badge">
                              {hyp.label?.toUpperCase() || 'HYPOTHESIS'} — TO VALIDATE
                            </span>
                            <div className="source-pills">
                              {(hyp.sourceIds || []).map((srcId) => {
                                const src = sourceMap.get(srcId);
                                return (
                                  <a
                                    key={srcId}
                                    href={`#source-${srcId}`}
                                    className="source-pill"
                                    title={src ? src.title : srcId}
                                  >
                                    Source: {srcId}
                                  </a>
                                );
                              })}
                            </div>
                          </div>
                          <h4>{hyp.title}</h4>
                          <p className="hypothesis-statement">{hyp.hypothesisStatement}</p>
                          <div className="hypothesis-details">
                            <div>
                              <strong>Why we think this (Evidence Basis):</strong>{' '}
                              <span>{hyp.evidenceBasis}</span>
                            </div>
                            <div>
                              <strong>What to verify before pitching:</strong>{' '}
                              <span>{hyp.whatToVerify}</span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">
                      Insufficient public evidence to propose specific software opportunity
                      hypotheses.
                    </p>
                  )}
                </section>

                {/* Missing or Uncertain Information */}
                <section className="card brief-section">
                  <h3>Missing or Uncertain Information</h3>
                  <p className="section-desc">
                    Details that could not be confirmed from public web sources and require human
                    discovery.
                  </p>
                  {brief.missingOrUncertainInfo?.length > 0 ? (
                    <ul className="missing-list">
                      {brief.missingOrUncertainInfo.map((info, idx) => (
                        <li key={idx}>{info}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="muted">No specific information gaps noted.</p>
                  )}
                </section>

                {/* Supporting Sources */}
                <section className="card brief-section">
                  <h3>Supporting Sources ({brief.sources?.length || 0})</h3>
                  <p className="section-desc">
                    Every observation and hypothesis above is grounded in the sources listed below.
                  </p>
                  {brief.sources?.length > 0 ? (
                    <div className="stack-list">
                      {brief.sources.map((src) => (
                        <div key={src.id} id={`source-${src.id}`} className="item-card source-card">
                          <div className="item-card-top">
                            <span className="source-id-badge">{src.id}</span>
                            <span className="category-tag">{src.sourceType}</span>
                          </div>
                          <h4>
                            <a href={src.url} target="_blank" rel="noreferrer">
                              {src.title}
                            </a>
                          </h4>
                          <div className="source-url">{src.url}</div>
                          {src.snippet && <p className="source-snippet">“{src.snippet}”</p>}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No external sources recorded.</p>
                  )}
                </section>

                {/* Stage 5 & 6: Personalized Outreach Draft + Human Review Decision */}
                {outreachDraft && (
                  <section className="card brief-section outreach-section">
                    <div className="outreach-header-row">
                      <div>
                        <span className="section-eyebrow">
                          3. Personalized Outreach Draft &amp; Human Review (Stages 5 &amp; 6)
                        </span>
                        <h3>Review-Ready Outreach Email</h3>
                      </div>
                      <div className="outreach-badges">
                        <span className={`decision-badge decision-${reviewDecision}`}>
                          Decision: {reviewDecision.toUpperCase()}
                        </span>
                        <span className="review-required-badge">
                          {outreachDraft.reviewLabel || 'Awaiting Human Review'}
                        </span>
                      </div>
                    </div>

                    <p className="outreach-delivery-note">
                      {outreachDraft.deliveryNote} Approving or rejecting records your review
                      decision only—no email is ever sent.
                    </p>

                    {!outreachDraft.canDraft ? (
                      <div
                        className="insufficient-evidence-box"
                        role="region"
                        aria-label="Insufficient Evidence Explanation"
                      >
                        <h4>Personalized Draft Withheld — Insufficient Evidence</h4>
                        <p>{outreachDraft.insufficientEvidenceExplanation}</p>
                        {outreachDraft.insufficientEvidenceReasons?.length > 0 && (
                          <ul>
                            {outreachDraft.insufficientEvidenceReasons.map((reason, idx) => (
                              <li key={idx}>{reason}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : (
                      <div className="draft-editor-box">
                        <div className="form-row">
                          <label htmlFor="outreach-subject">
                            Subject Line <span className="muted">(Editable for Human Review)</span>
                          </label>
                          <input
                            id="outreach-subject"
                            type="text"
                            value={draftSubject}
                            onChange={(e) => setDraftSubject(e.target.value)}
                          />
                        </div>

                        <div className="form-row">
                          <label htmlFor="outreach-body">
                            Email Body{' '}
                            <span className="muted">
                              (Editable — Opportunities Framed as Questions/Possibilities)
                            </span>
                          </label>
                          <textarea
                            id="outreach-body"
                            rows={11}
                            value={draftBody}
                            onChange={(e) => setDraftBody(e.target.value)}
                          />
                        </div>

                        <div className="draft-actions-row">
                          <button type="button" className="secondary-btn" onClick={handleCopyDraft}>
                            {copiedNotice ? 'Copied to Clipboard!' : 'Copy Reviewed Draft'}
                          </button>
                          <button type="button" className="secondary-btn" onClick={handleResetDraft}>
                            Reset to Generated Draft
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Stage 6: Human Reviewer Notes & Decision Recording */}
                    <div className="human-review-panel">
                      <h4>Human Review Decision &amp; Reviewer Notes</h4>
                      <p className="section-desc">
                        Add your discovery notes, save draft edits, and record whether this lead and
                        outreach draft are approved or rejected.
                      </p>

                      <div className="form-row">
                        <label htmlFor="reviewer-notes">Reviewer Notes</label>
                        <textarea
                          id="reviewer-notes"
                          rows={3}
                          placeholder="e.g., Good fit for Q1 web portal outreach. Verify whether they already use an off-the-shelf TMS before calling."
                          value={reviewerNotes}
                          onChange={(e) => setReviewerNotes(e.target.value)}
                        />
                      </div>

                      <div className="review-decision-buttons">
                        <button
                          type="button"
                          className="approve-btn"
                          disabled={savingLead}
                          onClick={() => handleRecordReview('approved')}
                        >
                          Approve Draft (Record Decision)
                        </button>
                        <button
                          type="button"
                          className="reject-btn"
                          disabled={savingLead}
                          onClick={() => handleRecordReview('rejected')}
                        >
                          Reject Draft (Record Decision)
                        </button>
                        <button
                          type="button"
                          className="secondary-btn"
                          disabled={savingLead}
                          onClick={() => handleRecordReview(reviewDecision)}
                        >
                          Save Edits &amp; Notes
                        </button>
                      </div>

                      {reviewedAt && (
                        <div className="reviewed-timestamp">
                          Last review recorded at: {new Date(reviewedAt).toLocaleString()}
                        </div>
                      )}
                    </div>

                    {/* Personalization & Source Traceability */}
                    {outreachDraft.personalizationTrace?.length > 0 && (
                      <div className="trace-section">
                        <h4>Personalization &amp; Source Traceability</h4>
                        <p className="section-desc">
                          Every personalized statement in the draft is tied directly to a verified
                          observation or hypothesis and its supporting source(s):
                        </p>
                        <div className="stack-list">
                          {outreachDraft.personalizationTrace.map((trace) => (
                            <div key={trace.id} className="item-card trace-card">
                              <div className="item-card-top">
                                <span className="category-tag">{trace.type}</span>
                                <div className="source-pills">
                                  {trace.observationId && (
                                    <span className="obs-ref-pill">Obs: {trace.observationId}</span>
                                  )}
                                  {trace.hypothesisId && (
                                    <span className="obs-ref-pill">Hyp: {trace.hypothesisId}</span>
                                  )}
                                  {(trace.sourceIds || []).map((srcId) => (
                                    <a
                                      key={srcId}
                                      href={`#source-${srcId}`}
                                      className="source-pill"
                                    >
                                      Source: {srcId}
                                    </a>
                                  ))}
                                </div>
                              </div>
                              <p className="trace-draft-quote">“{trace.draftStatement}”</p>
                              <div className="trace-evidence-meta">
                                <strong>Underlying Verified Evidence:</strong>{' '}
                                <span>{trace.underlyingEvidence}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {outreachDraft.guardrailsApplied?.length > 0 && (
                      <div className="guardrail-box outreach-guardrail">
                        <strong>Outreach Personalization Guardrails Applied:</strong>
                        <ul>
                          {outreachDraft.guardrailsApplied.map((g, idx) => (
                            <li key={idx}>{g}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
