/**
 * Clearly labelled Demo Mode sample briefs for Stage 2 & Stage 3 verification
 * when live API keys (GEMINI_API_KEY, TAVILY_API_KEY) are not configured.
 *
 * Every response returned from this module explicitly carries:
 *   mode: 'demo'
 *   isDemoData: true
 *   demoNotice: '...'
 */

export const DEMO_SAMPLES = [
  {
    id: 'greenleaf',
    label: 'GreenLeaf Regional Logistics',
    query: 'https://greenleaflogistics.example.com',
    description: 'Regional cold-chain freight carrier (rich website observations)'
  },
  {
    id: 'brightsmile',
    label: 'BrightSmile Dental Group',
    query: 'BrightSmile Dental Group',
    description: 'Multi-clinic dental practice (patient portal & booking observations)'
  },
  {
    id: 'northstar',
    label: 'NorthStar Precision Manufacturing',
    query: 'https://northstarprecision.example.com',
    description: 'Industrial CNC supplier (demonstrates missing/sparse public info handling)'
  },
  {
    id: 'quietoak',
    label: 'QuietOak Holdings (Insufficient Evidence)',
    query: 'QuietOak Holdings',
    description: 'Minimal unverified footprint (demonstrates Low score & withheld outreach draft)'
  }
];

const DEMO_BRIEFS = {
  greenleaf: {
    companyName: 'GreenLeaf Regional Logistics',
    websiteUrl: 'https://greenleaflogistics.example.com',
    industry: 'Transportation, Cold-Chain Freight & Regional Warehousing',
    apparentBusiness: {
      summary:
        'GreenLeaf Regional Logistics appears to operate a regional temperature-controlled freight fleet and three warehouse distribution hubs serving grocery chains and specialty food producers across the Midwest.',
      targetCustomers: 'Mid-sized food & beverage distributors, regional grocery chains, and agricultural cooperatives.',
      coreOfferings: [
        'Refrigerated Less-Than-Truckload (LTL) freight',
        'Short-term cold-storage warehousing',
        'Cross-docking and regional last-mile distribution'
      ],
      confidenceNote: 'High clarity on core freight offerings from homepage and service pages; internal tech stack is not publicly listed.'
    },
    observations: [
      {
        id: 'obs-1',
        observation: 'The "Request a Freight Quote" page instructs prospective shippers to download a PDF form and email it to dispatch@greenleaflogistics.example.com.',
        category: 'Customer Onboarding & Web Experience',
        sourceIds: ['src-1']
      },
      {
        id: 'obs-2',
        observation: 'Shipment status inquiries direct customers to call the central dispatch phone line during business hours (7:00 AM – 6:00 PM CST) rather(than) offering a self-service tracking portal.',
        category: 'Operations & Self-Service',
        sourceIds: ['src-2']
      },
      {
        id: 'obs-3',
        observation: 'Recent news announcement mentions opening a third cold-storage facility in Des Moines and hiring 25 additional fleet coordinators to manage scheduling.',
        category: 'Growth & Scaling Signals',
        sourceIds: ['src-3']
      }
    ],
    opportunityHypotheses: [
      {
        id: 'hyp-1',
        label: 'Hypothesis',
        title: 'Self-Service Web Quote Request & Rate Estimator Portal',
        hypothesisStatement:
          'Replacing the downloadable PDF quote form with an interactive web quote intake workflow could reduce manual data entry for dispatch staff and speed up quote turnaround for shippers.',
        evidenceBasis: 'Based on the PDF-only quote process observed on the Freight Quote page alongside recent coordinator hiring.',
        whatToVerify:
          'Confirm whether GreenLeaf already uses an internal Transportation Management System (TMS) with an API, or if quotes require custom manual pricing rules.',
        sourceIds: ['src-1', 'src-3']
      },
      {
        id: 'hyp-2',
        label: 'Hypothesis',
        title: 'Customer Shipment Tracking & Automated Notification Dashboard',
        hypothesisStatement:
          'A lightweight customer portal or automated SMS/email milestone alert system might reduce inbound status-check phone calls to dispatch.',
        evidenceBasis: 'Based on the Customer Support page directing all tracking requests to phone-only support.',
        whatToVerify:
          'Check if existing fleet GPS/ELD hardware provides real-time location feeds that can be integrated into a customer-facing dashboard.',
        sourceIds: ['src-2']
      }
    ],
    missingOrUncertainInfo: [
      'Current back-office ERP or Transportation Management System (TMS) vendor is not disclosed publicly.',
      'Exact company headcount and annual IT budget are not available from public web sources.',
      'Unclear whether an internal IT team exists or if software is managed by an external vendor.'
    ],
    sources: [
      {
        id: 'src-1',
        title: 'GreenLeaf Regional Logistics — Request a Freight Quote',
        url: 'https://greenleaflogistics.example.com/request-quote',
        sourceType: 'Company Website (Demo)',
        snippet: 'To request LTL refrigerated rates, please download our Shipper Intake PDF (Rev. 2021) and email completed forms to dispatch@greenleaflogistics.example.com.'
      },
      {
        id: 'src-2',
        title: 'GreenLeaf Regional Logistics — Customer Support & Tracking',
        url: 'https://greenleaflogistics.example.com/support',
        sourceType: 'Company Website (Demo)',
        snippet: 'Need an ETA on an active load? Call our Central Dispatch desk at (800) 555-0148 Monday through Friday, 7 AM – 6 PM CST with your BOL number.'
      },
      {
        id: 'src-3',
        title: 'Midwest Supply Chain Journal — GreenLeaf Expands Cold Storage to Des Moines',
        url: 'https://midwestsupplychain.example.org/news/greenleaf-des-moines-expansion',
        sourceType: 'Industry News (Demo)',
        snippet: 'GreenLeaf Regional Logistics announced a 60,000 sq. ft. cold-storage expansion in Des Moines, adding 25 fleet coordination and warehouse staff roles.'
      }
    ]
  },

  brightsmile: {
    companyName: 'BrightSmile Dental Group',
    websiteUrl: 'https://brightsmiledental.example.com',
    industry: 'Healthcare — Multi-Location Dental Practice Network',
    apparentBusiness: {
      summary:
        'BrightSmile Dental Group appears to be a regional dental service organization operating 8 family and cosmetic dentistry clinics, grown primarily by acquiring independent neighborhood practices.',
      targetCustomers: 'Families and adult patients seeking general, orthodontic, and cosmetic dental care.',
      coreOfferings: [
        'Preventive and general dentistry',
        'Invisalign and orthodontic consultations',
        'Emergency same-day dental appointments'
      ],
      confidenceNote: 'Clinic locations and patient services are clearly documented; back-office practice management software across clinics is only partially visible.'
    },
    observations: [
      {
        id: 'obs-1',
        observation: 'The "Locations" directory shows 8 clinics, each linking to a different legacy subdomain or third-party patient form system after recent practice acquisitions.',
        category: 'Digital Consistency & Architecture',
        sourceIds: ['src-1']
      },
      {
        id: 'obs-2',
        observation: 'The main website header features a "Book Appointment" button that opens a generic contact form stating "Our front desk will call you within 24–48 business hours to find a time."',
        category: 'Patient Booking Experience',
        sourceIds: ['src-2']
      }
    ],
    opportunityHypotheses: [
      {
        id: 'hyp-1',
        label: 'Hypothesis',
        title: 'Unified Multi-Clinic Patient Intake & Web Experience',
        hypothesisStatement:
          'Consolidating the 8 acquired clinic microsites and disparate patient registration forms into a single unified web platform could simplify maintenance and improve patient trust.',
        evidenceBasis: 'Observed inconsistent clinic links and separate registration workflows on the Locations directory page.',
        whatToVerify:
          'Determine whether the 8 clinics share a single Practice Management System (e.g., Dentrix, Open Dental) or still run separate databases post-acquisition.',
        sourceIds: ['src-1']
      },
      {
        id: 'hyp-2',
        label: 'Hypothesis',
        title: 'Real-Time Online Appointment Scheduling Integration',
        hypothesisStatement:
          'Replacing the 24–48 hour callback request form with direct calendar slot booking could increase new patient conversion and reduce front-desk phone tag.',
        evidenceBasis: 'Based on the callback-only appointment request form on the main website.',
        whatToVerify:
          'Verify whether callback scheduling is intentional (e.g., for insurance pre-verification) or due to lacking scheduling integration.',
        sourceIds: ['src-2']
      }
    ],
    missingOrUncertainInfo: [
      'Specific Practice Management System (PMS) used across the 8 locations cannot be confirmed from public pages.',
      'HIPAA compliance hosting setup and internal IT leadership details are not publicly listed.'
    ],
    sources: [
      {
        id: 'src-1',
        title: 'BrightSmile Dental Group — Our 8 Clinic Locations',
        url: 'https://brightsmiledental.example.com/locations',
        sourceType: 'Company Website (Demo)',
        snippet: 'Select your neighborhood BrightSmile clinic below to access that office’s specific patient intake packet and billing portal.'
      },
      {
        id: 'src-2',
        title: 'BrightSmile Dental Group — Request an Appointment',
        url: 'https://brightsmiledental.example.com/book',
        sourceType: 'Company Website (Demo)',
        snippet: 'Submit your preferred days of the week below. A receptionist from your selected clinic will call you within 24–48 business hours to schedule.'
      }
    ]
  },

  northstar: {
    companyName: 'NorthStar Precision Manufacturing',
    websiteUrl: 'https://northstarprecision.example.com',
    industry: 'Industrial Manufacturing — Custom CNC Machining',
    apparentBusiness: {
      summary:
        'NorthStar Precision Manufacturing appears to be a contract machine shop producing small-to-medium batch CNC milled and turned metal components for aerospace and industrial equipment OEMs.',
      targetCustomers: 'Hardware OEMs, industrial equipment manufacturers, and engineering procurement teams.',
      coreOfferings: [
        '5-axis CNC milling and precision turning',
        'Prototype-to-production metal fabrication',
        'ISO 9001 certified quality inspection'
      ],
      confidenceNote: 'Partial confidence — the public website consists of a single landing page with minimal operational detail.'
    },
    observations: [
      {
        id: 'obs-1',
        observation: 'The company website consists of a single static HTML brochure page copyright-dated 2018, with a general info@ email address for RFQ (Request for Quote) CAD file submissions.',
        category: 'Web Presence & RFQ Workflow',
        sourceIds: ['src-1']
      },
      {
        id: 'obs-2',
        observation: 'The mobile viewport does not scale properly and equipment capability lists are only available as a scanned image table.',
        category: 'Website Modernization & Accessibility',
        sourceIds: ['src-1']
      }
    ],
    opportunityHypotheses: [
      {
        id: 'hyp-1',
        label: 'Hypothesis',
        title: 'Modernized Website with Structured CAD / RFQ Upload Portal',
        hypothesisStatement:
          'Modernizing the 2018 single-page site and adding a structured RFQ upload form (for STEP/IGES files, material specs, and quantity) could help procurement engineers submit complete quote packages faster.',
        evidenceBasis: 'Observed the 2018 single-page site and raw email-based CAD submission instruction.',
        whatToVerify:
          'Confirm if NorthStar is actively seeking new OEM accounts via their website or relies exclusively on existing long-term defense/aerospace contracts (which may also have ITAR file-handling requirements).',
        sourceIds: ['src-1']
      }
    ],
    missingOrUncertainInfo: [
      'Very limited public web footprint: no public news releases, blog posts, or customer case studies were found.',
      'Unclear whether the company handles ITAR-restricted technical data (which would restrict standard cloud file upload tools).',
      'Company size, shop capacity, and leadership contacts are not listed on the website.'
    ],
    sources: [
      {
        id: 'src-1',
        title: 'NorthStar Precision Manufacturing — Home',
        url: 'https://northstarprecision.example.com',
        sourceType: 'Company Website (Demo)',
        snippet: 'NorthStar Precision Manufacturing (Est. 1998). ISO 9001 Certified 5-Axis CNC Machining. Email CAD drawings and quantity requirements to info@northstarprecision.example.com. © 2018.'
      }
    ]
  },

  quietoak: {
    companyName: 'QuietOak Holdings',
    websiteUrl: null,
    industry: 'Not specified in public sources',
    apparentBusiness: {
      summary:
        'Insufficient public information to summarize QuietOak Holdings operations or commercial offerings with certainty.',
      targetCustomers: 'Not explicitly confirmed in collected sources.',
      coreOfferings: [],
      confidenceNote:
        'Partial confidence — only a minimal domain registration stub was found; no verifiable product or workflow pages exist.'
    },
    observations: [],
    opportunityHypotheses: [],
    missingOrUncertainInfo: [
      'No official company service pages or verifiable workflow observations were found.',
      'Core business model, target customers, and digital operations cannot be confirmed from public web sources.'
    ],
    sources: []
  }
};

export function getDemoResearchBrief(validatedInput) {
  const { rawInput, normalizedUrl, companyNameHint, serviceFocus } = validatedInput;
  const lower = rawInput.toLowerCase();

  let selected = null;
  if (lower.includes('greenleaf')) {
    selected = DEMO_BRIEFS.greenleaf;
  } else if (lower.includes('brightsmile') || lower.includes('dental')) {
    selected = DEMO_BRIEFS.brightsmile;
  } else if (lower.includes('northstar') || lower.includes('precision')) {
    selected = DEMO_BRIEFS.northstar;
  } else if (lower.includes('quietoak')) {
    selected = DEMO_BRIEFS.quietoak;
  }

  if (selected) {
    return {
      mode: 'demo',
      isDemoData: true,
      demoNotice:
        'DEMO MODE: This research brief uses curated sample data so you can explore the Stage 3 One-Company Research structure without live API keys. Switch to Live Research Mode with GEMINI_API_KEY and TAVILY_API_KEY configured to research real companies.',
      queriedInput: rawInput,
      serviceFocus,
      generatedAt: new Date().toISOString(),
      brief: selected
    };
  }

  // Fallback dynamic demo brief when user enters a custom company name/URL in Demo Mode
  const displayUrl = normalizedUrl || `https://${companyNameHint.toLowerCase().replace(/[^a-z0-9]/g, '')}.example.com`;
  return {
    mode: 'demo',
    isDemoData: true,
    demoNotice:
      `DEMO MODE: Because Demo Mode is active, Nexus AI did not make live external requests for "${rawInput}". Below is a clearly labelled sample brief illustrating how findings, hypotheses, and sources are structured.`,
    queriedInput: rawInput,
    serviceFocus,
    generatedAt: new Date().toISOString(),
    brief: {
      companyName: companyNameHint,
      websiteUrl: displayUrl,
      industry: 'B2B Commercial Services (Sample Demo Profile)',
      apparentBusiness: {
        summary: `${companyNameHint} (simulated profile for Demo Mode) appears to be an established B2B service organization. In Live Research Mode, Nexus AI fetches the actual website and Tavily search results for "${rawInput}" to summarize its real offerings.`,
        targetCustomers: 'Mid-market business clients in its primary service vertical.',
        coreOfferings: [
          'Core commercial service delivery',
          'Client account support and consultation'
        ],
        confidenceNote: 'Simulated demo profile — configure GEMINI_API_KEY and TAVILY_API_KEY and switch to Live Mode for real web verification.'
      },
      observations: [
        {
          id: 'obs-demo-1',
          observation: `Public website pages for ${companyNameHint} (sample) rely on static contact inquiry forms rather than interactive client onboarding workflows.`,
          category: 'Website & Customer Onboarding (Sample)',
          sourceIds: ['src-demo-1']
        },
        {
          id: 'obs-demo-2',
          observation: 'Service documentation is published as downloadable PDF brochures rather than searchable web tools.',
          category: 'Digital Experience (Sample)',
          sourceIds: ['src-demo-2']
        }
      ],
      opportunityHypotheses: [
        {
          id: 'hyp-demo-1',
          label: 'Hypothesis',
          title: 'Interactive Client Intake & Service Configuration Workflow',
          hypothesisStatement:
            `Building a guided digital intake form for ${companyNameHint} could help qualify incoming leads and reduce manual back-and-forth emails.`,
          evidenceBasis: 'Derived from the static contact form and PDF brochure observations in this sample profile.',
          whatToVerify:
            'In discovery conversations, verify how requests are currently routed and whether a CRM integration already exists.',
          sourceIds: ['src-demo-1', 'src-demo-2']
        }
      ],
      missingOrUncertainInfo: [
        `Live external web pages for "${rawInput}" were not fetched because the request was run in Demo Mode.`,
        'Internal software stack, team size, and current digital priorities require live research and human discovery.'
      ],
      sources: [
        {
          id: 'src-demo-1',
          title: `${companyNameHint} — Homepage & Contact (Sample Source)`,
          url: displayUrl,
          sourceType: 'Demo Sample Source',
          snippet: `Sample homepage excerpt for ${companyNameHint}. Contact our team via the inquiry form to request a service brochure.`
        },
        {
          id: 'src-demo-2',
          title: `${companyNameHint} — Services Overview PDF (Sample Source)`,
          url: `${displayUrl}/services`,
          sourceType: 'Demo Sample Source',
          snippet: 'Download our 2024 Service Catalog PDF for specifications and standard turnaround times.'
        }
      ]
    }
  };
}
