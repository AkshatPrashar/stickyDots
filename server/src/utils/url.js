// Same URL normalization rules as extension/src/url.js so backend filtering
// and extension saving/loading always agree on the canonical page URL.

const TRACKING_PARAMS = new Set([
  'gclid',
  'fbclid',
  'msclkid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'yclid',
]);

const GOOGLE_SEARCH_KEEP_PARAMS = new Set(['q', 'tbm', 'udm']);

function isGoogleSearchUrl(parsedUrl) {
  const isGoogleHost = /^(www\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/i.test(
    parsedUrl.hostname
  );
  return isGoogleHost && parsedUrl.pathname === '/search';
}

function isSpaHashRoute(hash) {
  return hash.startsWith('#/') || hash.startsWith('#!');
}

function filterQueryParams(searchParams, keepOnly) {
  const nextParams = new URLSearchParams();
  for (const [key, value] of searchParams.entries()) {
    const lowerKey = key.toLowerCase();
    if (keepOnly) {
      if (keepOnly.has(lowerKey)) {
        nextParams.append(lowerKey, value);
      }
    } else if (!lowerKey.startsWith('utm_') && !TRACKING_PARAMS.has(lowerKey)) {
      nextParams.append(key, value);
    }
  }
  nextParams.sort();
  return nextParams.toString();
}

export function normalizeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return '';
  }

  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return rawUrl.trim();
  }

  // Keep #/ and #! routes used by SPAs; ignore normal #section anchors.
  if (!isSpaHashRoute(parsed.hash)) {
    parsed.hash = '';
  } else {
    const queryIndex = parsed.hash.indexOf('?');
    if (queryIndex !== -1) {
      const routePart = parsed.hash.slice(0, queryIndex);
      const hashQuery = parsed.hash.slice(queryIndex + 1);
      const cleanedHashQuery = filterQueryParams(
        new URLSearchParams(hashQuery),
        null
      );
      parsed.hash = cleanedHashQuery ? `${routePart}?${cleanedHashQuery}` : routePart;
    }
  }

  parsed.search = filterQueryParams(
    parsed.searchParams,
    isGoogleSearchUrl(parsed) ? GOOGLE_SEARCH_KEEP_PARAMS : null
  );

  return parsed.toString();
}
