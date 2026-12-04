// scripts/ci/audit-gate-core.mjs
// SEC-007: Core evaluation logic for dependency audit gate. Zero dependencies.

const GHSA_REGEX = /^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/;

/**
 * Validates the schema and values of an audit allowlist object.
 * Throws a descriptive Error if validation fails, returns true if valid.
 *
 * @param {any} allowlist
 * @returns {boolean}
 */
export function validateAllowlist(allowlist) {
  if (!allowlist || typeof allowlist !== 'object') {
    throw new Error('Invalid allowlist: root must be an object');
  }
  if (!Array.isArray(allowlist.entries)) {
    throw new Error('Invalid allowlist: missing or non-array "entries" property');
  }

  for (let i = 0; i < allowlist.entries.length; i++) {
    const entry = allowlist.entries[i];
    if (!entry || typeof entry !== 'object') {
      throw new Error(`Invalid allowlist: entry ${i} must be an object`);
    }

    if (!entry.ghsa || typeof entry.ghsa !== 'string' || !GHSA_REGEX.test(entry.ghsa)) {
      throw new Error(
        `Invalid allowlist: entry ${i} has invalid GHSA id '${entry.ghsa}' (must match /^GHSA(-[23456789cfghjmpqrvwx]{4}){3}$/)`
      );
    }

    if (!entry.package || typeof entry.package !== 'string' || entry.package.trim() === '') {
      throw new Error(`Invalid allowlist: entry ${i} (${entry.ghsa}) missing or invalid "package"`);
    }

    if (!entry.severity || typeof entry.severity !== 'string') {
      throw new Error(`Invalid allowlist: entry ${i} (${entry.ghsa}) missing or invalid "severity"`);
    }

    if (!entry.expires || typeof entry.expires !== 'string') {
      throw new Error(`Invalid allowlist: entry ${i} (${entry.ghsa}) missing "expires"`);
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.expires)) {
      throw new Error(
        `Invalid allowlist: entry ${i} (${entry.ghsa}) "expires" must be YYYY-MM-DD, got '${entry.expires}'`
      );
    }

    const [y, m, d] = entry.expires.split('-').map(Number);
    const date = new Date(Date.UTC(y, m - 1, d));
    if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) {
      throw new Error(
        `Invalid allowlist: entry ${i} (${entry.ghsa}) "expires" is not a valid calendar date: '${entry.expires}'`
      );
    }

    if (!entry.reason || typeof entry.reason !== 'string' || entry.reason.length < 20) {
      throw new Error(
        `Invalid allowlist: entry ${i} (${entry.ghsa}) "reason" must be at least 20 characters long`
      );
    }
  }

  return true;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function countAdvisories(advisories) {
  const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
  for (const advisory of advisories) {
    if (!isRecord(advisory) || typeof advisory.severity !== 'string' || !Object.hasOwn(counts, advisory.severity)) {
      throw new Error('Audit output contains an invalid advisory or unrecognized severity.');
    }
    counts[advisory.severity]++;
  }
  return { ...counts, total: advisories.length };
}

/**
 * Fails closed unless the report has advisory rows and matching counts for
 * every severity emitted by pnpm.
 *
 * @param {any} auditJson
 * @returns {true}
 */
export function assertAuditReport(auditJson) {
  if (!isRecord(auditJson)) {
    throw new Error('Audit output is not a JSON object.');
  }
  if (Object.hasOwn(auditJson, 'error')) {
    throw new Error('pnpm audit reported an error instead of a report.');
  }
  if (!isRecord(auditJson.advisories)) {
    throw new Error('Audit output has no "advisories" object - refusing to treat it as a clean report.');
  }
  if (!isRecord(auditJson.metadata)) {
    throw new Error('Audit output has no "metadata" object - refusing to treat it as a clean report.');
  }
  const summary = auditJson.metadata.vulnerabilities;
  if (!isRecord(summary)) {
    throw new Error('Audit output has no "metadata.vulnerabilities" object.');
  }
  const counts = countAdvisories(Object.values(auditJson.advisories));
  for (const [severity, count] of Object.entries(counts)) {
    // pnpm reports the five severity counts without an aggregate total.
    if (severity === 'total' && !Object.hasOwn(summary, severity)) continue;
    if (summary[severity] !== count) {
      throw new Error(`Audit output has a missing or inconsistent "${severity}" vulnerability count (expected ${count}).`);
    }
  }
  if (Object.keys(summary).some((key) => !Object.hasOwn(counts, key))) {
    throw new Error('Audit output contains an unrecognized vulnerability count.');
  }
  return true;
}

/**
 * Evaluates pnpm audit JSON against the allowlist and current date.
 *
 * @param {any} auditJson
 * @param {any} allowlist
 * @param {string} [todayIso]
 * @returns {{
 *   blocking: Array<any>,
 *   allowed: Array<any>,
 *   expired: Array<any>,
 *   stale: Array<any>,
 *   counts: { info: number, low: number, moderate: number, high: number, critical: number, total: number }
 * }}
 */
export function evaluateAudit(auditJson, allowlist, todayIso) {
  const today = todayIso || new Date().toISOString().slice(0, 10);
  const entries = Array.isArray(allowlist) ? allowlist : (allowlist?.entries || []);

  const advisories = Object.values(auditJson?.advisories || {});
  const counts = countAdvisories(advisories);

  const blocking = [];
  const allowed = [];
  const expired = [];
  const matchedEntryIndices = new Set();

  for (const adv of advisories) {
    const { severity } = adv;
    if (severity !== 'high' && severity !== 'critical') {
      continue;
    }

    const ghsa = adv.github_advisory_id || adv.cve || String(adv.id || '');
    const pkg = adv.module_name || adv.package || '';
    const firstPath = adv.findings?.[0]?.paths?.[0] || adv.findings?.[0]?.version || '';

    let matchedIndex = -1;
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.ghsa === ghsa && entry.package === pkg) {
        matchedIndex = i;
        break;
      }
    }

    const advRecord = {
      ...adv,
      ghsa,
      github_advisory_id: ghsa,
      package: pkg,
      module_name: pkg,
      severity,
      title: adv.title || '',
      patched_versions: adv.patched_versions || '',
      first_path: firstPath,
    };

    if (matchedIndex === -1) {
      blocking.push(advRecord);
    } else {
      matchedEntryIndices.add(matchedIndex);
      const matchedEntry = entries[matchedIndex];
      advRecord.expires = matchedEntry.expires;
      advRecord.reason = matchedEntry.reason;

      if (today <= matchedEntry.expires) {
        allowed.push(advRecord);
      } else {
        expired.push(advRecord);
        blocking.push(advRecord);
      }
    }
  }

  const stale = [];
  for (let i = 0; i < entries.length; i++) {
    if (!matchedEntryIndices.has(i)) {
      stale.push(entries[i]);
    }
  }

  return {
    blocking,
    allowed,
    expired,
    stale,
    counts,
  };
}

