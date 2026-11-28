/**
 * Validates and normalizes the user's one-company research input.
 * Supports either a company name (e.g., "GreenLeaf Logistics")
 * or a website URL/domain (e.g., "https://greenleaflogistics.example.com" or "stripe.com").
 */

const DOMAIN_PATTERN = /^([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}(\/.*)?$/;

export function parseAndValidateInput(body = {}) {
  const rawInput = typeof body.query === 'string' ? body.query.trim() : '';
  const rawMode = typeof body.mode === 'string' ? body.mode.trim().toLowerCase() : 'live';
  const rawFocus = typeof body.serviceFocus === 'string' ? body.serviceFocus.trim() : '';

  if (!rawInput) {
    return {
      valid: false,
      error: {
        code: 'EMPTY_INPUT',
        message: 'Please enter a company name or website address to start research.'
      }
    };
  }

  if (rawInput.length < 2) {
    return {
      valid: false,
      error: {
        code: 'INPUT_TOO_SHORT',
        message: 'Company name or website address must be at least 2 characters long.'
      }
    };
  }

  if (rawInput.length > 200) {
    return {
      valid: false,
      error: {
        code: 'INPUT_TOO_LONG',
        message: 'Input is too long. Please enter a single company name or website URL (max 200 characters).'
      }
    };
  }

  if (!['live', 'demo'].includes(rawMode)) {
    return {
      valid: false,
      error: {
        code: 'INVALID_MODE',
        message: 'Research mode must be either "live" or "demo".'
      }
    };
  }

  // Determine whether the input looks like a URL / domain or a company name
  let inputType = 'company_name';
  let normalizedUrl = null;
  let companyNameHint = rawInput;

  const looksLikeProtocolUrl = /^https?:\/\//i.test(rawInput);
  const looksLikeWwwOrDomain = !rawInput.includes(' ') && DOMAIN_PATTERN.test(rawInput.replace(/^www\./i, ''));

  if (looksLikeProtocolUrl || looksLikeWwwOrDomain) {
    const candidateUrl = looksLikeProtocolUrl ? rawInput : `https://${rawInput}`;
    try {
      const parsed = new URL(candidateUrl);
      if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname.includes('.')) {
        throw new Error('Invalid protocol or hostname');
      }
      inputType = 'website_url';
      normalizedUrl = parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname);
      companyNameHint = parsed.hostname
        .replace(/^www\./i, '')
        .split('.')[0]
        .replace(/[-_]/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
    } catch {
      return {
        valid: false,
        error: {
          code: 'INVALID_URL',
          message: `"${rawInput}" looks like a website address, but it is not a valid URL. Try "https://example.com" or enter the company name.`
        }
      };
    }
  } else if (/^[a-zA-Z0-9-]+:\/\//.test(rawInput)) {
    // Unsupported protocol like ftp:// or mailto://
    return {
      valid: false,
      error: {
        code: 'INVALID_URL',
        message: 'Only http:// and https:// website addresses are supported.'
      }
    };
  }

  return {
    valid: true,
    data: {
      rawInput,
      inputType,
      normalizedUrl,
      companyNameHint,
      mode: rawMode,
      serviceFocus: rawFocus || 'Custom software development, web modernization, and workflow automation'
    }
  };
}
