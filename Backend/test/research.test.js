import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAndValidateInput } from '../src/validators/researchInput.js';
import {
  getCredentialStatus,
  researchOneCompany,
  ResearchError
} from '../src/services/researchService.js';
import { createApp } from '../src/app.js';

test('Input validator rejects empty and malformed inputs', () => {
  const empty = parseAndValidateInput({ query: '   ' });
  assert.equal(empty.valid, false);
  assert.equal(empty.error.code, 'EMPTY_INPUT');

  const short = parseAndValidateInput({ query: 'a' });
  assert.equal(short.valid, false);
  assert.equal(short.error.code, 'INPUT_TOO_SHORT');

  const badProtocol = parseAndValidateInput({ query: 'ftp://files.example.com' });
  assert.equal(badProtocol.valid, false);
  assert.equal(badProtocol.error.code, 'INVALID_URL');
});

test('Input validator distinguishes company name vs website address', () => {
  const byName = parseAndValidateInput({ query: 'GreenLeaf Regional Logistics', mode: 'demo' });
  assert.equal(byName.valid, true);
  assert.equal(byName.data.inputType, 'company_name');
  assert.equal(byName.data.mode, 'demo');

  const byDomain = parseAndValidateInput({ query: 'greenleaflogistics.example.com', mode: 'live' });
  assert.equal(byDomain.valid, true);
  assert.equal(byDomain.data.inputType, 'website_url');
  assert.equal(byDomain.data.normalizedUrl, 'https://greenleaflogistics.example.com');
});

test('Live mode honestly blocks when API keys are missing or placeholders', async () => {
  const status = getCredentialStatus({
    GEMINI_API_KEY: 'your_gemini_api_key_here',
    TAVILY_API_KEY: ''
  });
  assert.equal(status.liveReady, false);
  assert.deepEqual(status.missingKeys, ['GEMINI_API_KEY', 'TAVILY_API_KEY']);

  const validated = parseAndValidateInput({ query: 'Acme Corp', mode: 'live' }).data;
  await assert.rejects(
    async () => {
      await researchOneCompany(validated, {
        env: { GEMINI_API_KEY: '', TAVILY_API_KEY: '' }
      });
    },
    (err) => {
      assert.ok(err instanceof ResearchError);
      assert.equal(err.code, 'CREDENTIALS_MISSING');
      return true;
    }
  );
});

test('Demo mode returns clearly labelled brief with hypotheses and sources', async () => {
  const validated = parseAndValidateInput({
    query: 'https://greenleaflogistics.example.com',
    mode: 'demo'
  }).data;

  const result = await researchOneCompany(validated, { env: {} });
  assert.equal(result.mode, 'demo');
  assert.equal(result.isDemoData, true);
  assert.ok(result.demoNotice.includes('DEMO MODE'));
  assert.equal(result.brief.companyName, 'GreenLeaf Regional Logistics');
  assert.ok(result.brief.observations.length > 0);
  assert.ok(result.brief.opportunityHypotheses.length > 0);

  for (const hyp of result.brief.opportunityHypotheses) {
    assert.equal(hyp.label, 'Hypothesis');
    assert.ok(hyp.whatToVerify.length > 0);
    assert.ok(hyp.sourceIds.length > 0);
  }
  assert.ok(result.brief.sources.length > 0);
});

test('Live mode orchestrates website snapshot, Tavily search, and Gemini synthesis', async () => {
  const mockFetch = async (url) => {
    if (String(url).startsWith('https://acme-industrial.example.com')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          '<html><head><title>Acme Industrial Equipment</title><meta name="description" content="Industrial pumps and valves distributor."></head><body>Fax or email quote requests to sales@acme.example.com</body></html>'
      };
    }
    if (String(url).includes('api.tavily.com/search')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              title: 'Acme Industrial — Catalog & Ordering',
              url: 'https://acme-industrial.example.com/catalog',
              content: 'Download our 400-page PDF parts catalog and call a sales rep to check inventory.'
            }
          ]
        })
      };
    }
    if (String(url).includes('generativelanguage.googleapis.com')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      companyName: 'Acme Industrial Equipment',
                      websiteUrl: 'https://acme-industrial.example.com',
                      industry: 'Industrial Equipment Distribution',
                      apparentBusiness: {
                        summary: 'Distributes industrial pumps and valves to commercial buyers.',
                        targetCustomers: 'Plant maintenance engineers and industrial buyers.',
                        coreOfferings: ['Industrial pumps', 'Valves'],
                        confidenceNote: 'Supported by homepage and catalog page.'
                      },
                      observations: [
                        {
                          id: 'obs-1',
                          observation: 'Catalog is only available as a 400-page PDF download.',
                          category: 'Digital Catalog',
                          sourceIds: ['src-tavily-1']
                        }
                      ],
                      opportunityHypotheses: [
                        {
                          id: 'hyp-1',
                          label: 'Hypothesis',
                          title: 'Searchable Web Parts Catalog & Quote Builder',
                          hypothesisStatement:
                            'A searchable online product catalog could help buyers find parts and request quotes faster.',
                          evidenceBasis: 'Observed 400-page PDF catalog and email/fax ordering.',
                          whatToVerify: 'Verify if inventory data lives in an ERP that can feed a web search index.',
                          sourceIds: ['src-direct-1', 'src-tavily-1']
                        }
                      ],
                      missingOrUncertainInfo: ['Current ERP system is not publicly listed.']
                    })
                  }
                ]
              }
            }
          ]
        })
      };
    }
    throw new Error(`Unexpected URL in mockFetch: ${url}`);
  };

  const validated = parseAndValidateInput({
    query: 'https://acme-industrial.example.com',
    mode: 'live'
  }).data;

  const result = await researchOneCompany(validated, {
    env: {
      GEMINI_API_KEY: 'real_test_gemini_key',
      TAVILY_API_KEY: 'real_test_tavily_key'
    },
    fetchImpl: mockFetch
  });

  assert.equal(result.mode, 'live');
  assert.equal(result.isDemoData, false);
  assert.equal(result.brief.companyName, 'Acme Industrial Equipment');
  assert.equal(result.brief.sources.length, 2);
  assert.equal(result.brief.opportunityHypotheses[0].label, 'Hypothesis');
});

test('Express API endpoints (/api/health and /api/research/company) respond accurately', async () => {
  const app = createApp({
    env: { GEMINI_API_KEY: '', TAVILY_API_KEY: '' }
  });
  const server = app.listen(0);
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthData = await healthRes.json();
    assert.equal(healthData.status, 'ok');
    assert.equal(healthData.liveReady, false);
    assert.equal(healthData.demoAvailable, true);

    // Live request without keys returns HTTP 400 CREDENTIALS_MISSING
    const liveRes = await fetch(`${baseUrl}/api/research/company`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'BrightSmile Dental Group', mode: 'live' })
    });
    assert.equal(liveRes.status, 400);
    const liveData = await liveRes.json();
    assert.equal(liveData.ok, false);
    assert.equal(liveData.error.code, 'CREDENTIALS_MISSING');

    // Demo request returns HTTP 200 with structured research brief
    const demoRes = await fetch(`${baseUrl}/api/research/company`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'BrightSmile Dental Group', mode: 'demo' })
    });
    assert.equal(demoRes.status, 200);
    const demoData = await demoRes.json();
    assert.equal(demoData.ok, true);
    assert.equal(demoData.mode, 'demo');
    assert.equal(demoData.brief.companyName, 'BrightSmile Dental Group');
  } finally {
    server.close();
  }
});

