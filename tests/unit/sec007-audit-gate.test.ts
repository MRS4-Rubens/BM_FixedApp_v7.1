// tests/unit/sec007-audit-gate.test.ts
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import { assertAuditReport, evaluateAudit, validateAllowlist } from '../../scripts/ci/audit-gate-core.mjs';

describe('SEC-007: Audit Gate Core Logic', () => {
  it('correctly categorises blocking, allowed, and counts from fixture audit JSON', () => {
    const fixtureAuditJson = {
      advisories: {
        'adv-1': {
          id: 1,
          github_advisory_id: 'GHSA-pw9m-5jxm-xr6h',
          module_name: 'better-auth',
          severity: 'critical',
          title: 'Better Auth critical advisory',
          findings: [{ paths: ['.>@neondatabase/auth>better-auth'] }],
        },
        'adv-2': {
          id: 2,
          github_advisory_id: 'GHSA-xxxx-yyyy-zzzz',
          module_name: 'nanoid',
          severity: 'high',
          title: 'Nanoid high advisory',
          findings: [{ paths: ['.>nanoid'] }],
        },
        'adv-3': {
          id: 3,
          github_advisory_id: 'GHSA-mmmm-nnnn-oooo',
          module_name: 'glob',
          severity: 'moderate',
          title: 'Glob moderate advisory',
          findings: [{ paths: ['.>glob'] }],
        },
      },
    };

    const allowlist = {
      entries: [
        {
          ghsa: 'GHSA-pw9m-5jxm-xr6h',
          package: 'better-auth',
          severity: 'critical',
          expires: '2027-02-28',
          reason: 'Allowlisted server-side better-auth flaw for testing purposes',
        },
      ],
    };

    const result = evaluateAudit(fixtureAuditJson, allowlist, '2026-11-08');

    expect(result.blocking).toHaveLength(1);
    expect(result.blocking[0].package).toBe('nanoid');
    expect(result.allowed).toHaveLength(1);
    expect(result.allowed[0].package).toBe('better-auth');
    expect(result.counts).toEqual({
      critical: 1,
      info: 0,
      high: 1,
      moderate: 1,
      low: 0,
      total: 3,
    });
  });

  it('marks an advisory as blocking and expired when today is past the expiry date', () => {
    const fixtureAuditJson = {
      advisories: {
        'adv-1': {
          id: 1,
          github_advisory_id: 'GHSA-pw9m-5jxm-xr6h',
          module_name: 'better-auth',
          severity: 'critical',
          title: 'Better Auth advisory',
          findings: [{ paths: ['.>@neondatabase/auth>better-auth'] }],
        },
      },
    };

    const allowlist = {
      entries: [
        {
          ghsa: 'GHSA-pw9m-5jxm-xr6h',
          package: 'better-auth',
          severity: 'critical',
          expires: '2027-02-28',
          reason: 'Allowlisted server-side better-auth flaw for testing purposes',
        },
      ],
    };

    // Reference date after expires
    const result = evaluateAudit(fixtureAuditJson, allowlist, '2027-03-01');

    expect(result.allowed).toHaveLength(0);
    expect(result.blocking).toHaveLength(1);
    expect(result.blocking[0].package).toBe('better-auth');
    expect(result.expired).toHaveLength(1);
    expect(result.expired[0].ghsa).toBe('GHSA-pw9m-5jxm-xr6h');
  });

  it('does not allow an advisory when GHSA matches but package differs', () => {
    const fixtureAuditJson = {
      advisories: {
        'adv-1': {
          id: 1,
          github_advisory_id: 'GHSA-pw9m-5jxm-xr6h',
          module_name: 'better-auth',
          severity: 'critical',
          title: 'Better Auth advisory',
          findings: [{ paths: ['.>@neondatabase/auth>better-auth'] }],
        },
      },
    };

    const allowlist = {
      entries: [
        {
          ghsa: 'GHSA-pw9m-5jxm-xr6h',
          package: 'other-package',
          severity: 'critical',
          expires: '2027-02-28',
          reason: 'Different package name should not match the incoming advisory',
        },
      ],
    };

    const result = evaluateAudit(fixtureAuditJson, allowlist, '2026-11-08');

    expect(result.allowed).toHaveLength(0);
    expect(result.blocking).toHaveLength(1);
    expect(result.blocking[0].package).toBe('better-auth');
  });

  it('detects stale allowlist entries without blocking', () => {
    const fixtureAuditJson = {
      advisories: {},
    };

    const allowlist = {
      entries: [
        {
          ghsa: 'GHSA-pw9m-5jxm-xr6h',
          package: 'better-auth',
          severity: 'critical',
          expires: '2027-02-28',
          reason: 'Entry that does not match any current finding in the audit JSON',
        },
      ],
    };

    const result = evaluateAudit(fixtureAuditJson, allowlist, '2026-11-08');

    expect(result.blocking).toHaveLength(0);
    expect(result.allowed).toHaveLength(0);
    expect(result.stale).toHaveLength(1);
    expect(result.stale[0].ghsa).toBe('GHSA-pw9m-5jxm-xr6h');
  });

  it('leaves blocking empty when only moderate and low advisories are present', () => {
    const fixtureAuditJson = {
      advisories: {
        'adv-1': {
          id: 1,
          github_advisory_id: 'GHSA-1111-2222-3333',
          module_name: 'deepmerge',
          severity: 'low',
          title: 'Deepmerge low vulnerability',
        },
        'adv-2': {
          id: 2,
          github_advisory_id: 'GHSA-4444-5555-6666',
          module_name: 'glob',
          severity: 'moderate',
          title: 'Glob moderate vulnerability',
        },
      },
    };

    const allowlist = { entries: [] };
    const result = evaluateAudit(fixtureAuditJson, allowlist, '2026-11-08');

    expect(result.blocking).toHaveLength(0);
    expect(result.counts.low).toBe(1);
    expect(result.counts.moderate).toBe(1);
    expect(result.counts.total).toBe(2);
  });

  describe('validateAllowlist schema verification', () => {
    it('accepts a valid allowlist', () => {
      const valid = {
        entries: [
          {
            ghsa: 'GHSA-pw9m-5jxm-xr6h',
            package: 'better-auth',
            severity: 'critical',
            expires: '2027-02-28',
            reason: 'Valid reason exceeding twenty characters in length',
          },
        ],
      };
      expect(validateAllowlist(valid)).toBe(true);
    });

    it('rejects bad GHSA format', () => {
      const invalid = {
        entries: [
          {
            ghsa: 'INVALID-GHSA-FORMAT',
            package: 'better-auth',
            severity: 'critical',
            expires: '2027-02-28',
            reason: 'Valid reason exceeding twenty characters in length',
          },
        ],
      };
      expect(() => validateAllowlist(invalid)).toThrow(/invalid GHSA/i);
    });

    it('rejects missing expiry', () => {
      const invalid = {
        entries: [
          {
            ghsa: 'GHSA-pw9m-5jxm-xr6h',
            package: 'better-auth',
            severity: 'critical',
            reason: 'Valid reason exceeding twenty characters in length',
          },
        ],
      };
      expect(() => validateAllowlist(invalid)).toThrow(/missing "expires"/i);
    });

    it('rejects bad date format or invalid calendar date', () => {
      const badFormat = {
        entries: [
          {
            ghsa: 'GHSA-pw9m-5jxm-xr6h',
            package: 'better-auth',
            severity: 'critical',
            expires: '2027/02/28',
            reason: 'Valid reason exceeding twenty characters in length',
          },
        ],
      };
      expect(() => validateAllowlist(badFormat)).toThrow(/must be YYYY-MM-DD/i);

      const invalidDate = {
        entries: [
          {
            ghsa: 'GHSA-pw9m-5jxm-xr6h',
            package: 'better-auth',
            severity: 'critical',
            expires: '2027-02-31',
            reason: 'Valid reason exceeding twenty characters in length',
          },
        ],
      };
      expect(() => validateAllowlist(invalidDate)).toThrow(/not a valid calendar date/i);
    });

    it('rejects reason shorter than 20 characters', () => {
      const shortReason = {
        entries: [
          {
            ghsa: 'GHSA-pw9m-5jxm-xr6h',
            package: 'better-auth',
            severity: 'critical',
            expires: '2027-02-28',
            reason: 'Too short',
          },
        ],
      };
      expect(() => validateAllowlist(shortReason)).toThrow(/at least 20 characters/i);
    });
  });
});


describe('SEC-007 reviewer: audit gate fails closed on non-report output', () => {
  const zeroCounts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
  const cleanReport = { advisories: {}, metadata: { vulnerabilities: zeroCounts } };
  const highAdvisory = {
    severity: 'high',
    github_advisory_id: 'GHSA-2222-3333-4444',
    module_name: 'dummy-package',
  };
  const highReport = {
    advisories: { '1': highAdvisory },
    metadata: { vulnerabilities: { ...zeroCounts, high: 1 } },
  };
  const infoReport = {
    advisories: { '1': { severity: 'info' } },
    metadata: { vulnerabilities: { ...zeroCounts, info: 1 } },
  };

  it('rejects pnpm error JSON, empty objects and missing advisories/metadata', () => {
    expect(() => assertAuditReport({ error: { code: 'ERR_PNPM_AUDIT_BAD_RESPONSE', message: 'registry down' } })).toThrow(
      /reported an error/,
    );
    expect(() => assertAuditReport({})).toThrow(/no "advisories"/);
    expect(() => assertAuditReport({ advisories: {} })).toThrow(/no "metadata"/);
    expect(() => assertAuditReport([])).toThrow(/not a JSON object/);
    expect(() => assertAuditReport(null)).toThrow(/not a JSON object/);
  });

  it.each([cleanReport, infoReport, highReport])('accepts matching advisory counts', (report) => {
    expect(assertAuditReport(report)).toBe(true);
  });

  it.each([
    ['missing summary', {}, /metadata.vulnerabilities/],
    ['empty summary', { vulnerabilities: {} }, /inconsistent/],
    ['array summary', { vulnerabilities: [] }, /metadata.vulnerabilities/],
    ['wrong count type', { vulnerabilities: { ...zeroCounts, high: '0' } }, /inconsistent/],
    ['negative count', { vulnerabilities: { ...zeroCounts, low: -1 } }, /inconsistent/],
    ['unexpected count', { vulnerabilities: { ...zeroCounts, other: 1 } }, /unrecognized/],
    ['incorrect total', { vulnerabilities: { ...zeroCounts, total: 1 } }, /inconsistent/],
  ])('rejects %s', (_, metadata, message) => {
    expect(() => assertAuditReport({ advisories: {}, metadata })).toThrow(message);
  });

  it.each([null, [], {}, { severity: 'unknown' }, { severity: 5 }, { severity: 'total' }].map((row) => [row]))(
    'rejects malformed advisory %j',
    (advisory) => {
      expect(() => assertAuditReport({ ...cleanReport, advisories: { '1': advisory } })).toThrow(/severity/);
    },
  );

  it.each([
    { ...cleanReport, metadata: highReport.metadata },
    { ...highReport, metadata: cleanReport.metadata },
    { ...highReport, metadata: { vulnerabilities: { ...zeroCounts, critical: 1 } } },
  ])('rejects contradictory summary and advisory rows', (report) => {
    expect(() => assertAuditReport(report)).toThrow(/inconsistent/);
  });

  it.each([
    ['registry error', { error: { code: 'ERR_PNPM_AUDIT_BAD_RESPONSE' } }, '2026-12-04', 2, /reported an error/],
    ['error key', { ...cleanReport, error: null }, '2026-12-04', 2, /reported an error/],
    ['contradictory report', { ...cleanReport, metadata: highReport.metadata }, '2026-12-04', 2, /inconsistent/],
    ['clean report', cleanReport, '2026-12-04', 0, /Result: PASSED/],
    ['info advisory', infoReport, '2026-12-04', 0, /info=1.*total=1/],
    ['active exception on expiry date', highReport, '2026-12-31', 0, /ALLOWED advisories/],
    ['expired exception', highReport, '2027-01-01', 1, /EXPIRED allowlist entry/],
  ])('reports the expected CLI result for %s', (_, report, today, status, message) => {
    const dir = mkdtempSync(join(tmpdir(), 'sec007-'));
    try {
      const input = join(dir, 'audit.json');
      const allowlist = join(dir, 'allowlist.json');
      writeFileSync(input, JSON.stringify(report));
      writeFileSync(allowlist, JSON.stringify({
        entries: [{
          ghsa: highAdvisory.github_advisory_id,
          package: highAdvisory.module_name,
          severity: highAdvisory.severity,
          expires: '2026-12-31',
          reason: 'Dummy exception for the audit gate fixture.',
        }],
      }));
      const run = spawnSync(process.execPath, [
        'scripts/ci/audit-gate.mjs', '--input', input, '--allowlist', allowlist, '--today', today,
      ], { encoding: 'utf8' });
      expect(run.status).toBe(status);
      expect(status === 2 ? run.stderr : run.stdout).toMatch(message);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ['clean exit', cleanReport, 0, 0, /Result: PASSED/],
    ['advisory exit with an info finding', infoReport, 1, 0, /info=1.*total=1/],
    ['advisory exit with a high finding', highReport, 1, 1, /BLOCKING advisories/],
    ['advisory exit with no findings', cleanReport, 1, 2, /exit status is inconsistent/],
    ['clean exit with a finding', infoReport, 0, 2, /exit status is inconsistent/],
    ['unexpected failure with clean-looking output', cleanReport, 7, 2, /ended unexpectedly/],
    ['advisory exit with inconsistent counts', { ...highReport, metadata: cleanReport.metadata }, 1, 2, /inconsistent/],
  ])('validates the pnpm command and result for %s', (_, report, pnpmStatus, gateStatus, message) => {
    // Put the fake executable first in a PATH with no real package manager.
    const dir = mkdtempSync(resolve('.audit-gate-test-'));
    try {
      const allowlist = join(dir, 'allowlist.json');
      const runner = join(dir, 'dummy-audit.mjs');
      writeFileSync(allowlist, '{"entries":[]}');
      writeFileSync(runner, [
        "import assert from 'node:assert/strict';",
        "assert.deepEqual(process.argv.slice(2), ['audit', '--prod', '--json', '--audit-level=info']);",
        'console.log(process.env.AUDIT_TEST_REPORT);',
        'process.exit(Number(process.env.AUDIT_TEST_STATUS));',
      ].join('\n'));
      writeFileSync(join(dir, 'pnpm.cmd'), [
        '@echo off',
        '"%AUDIT_TEST_NODE%" "%AUDIT_TEST_RUNNER%" %*',
        'exit /b %ERRORLEVEL%',
        '',
      ].join('\r\n'));
      writeFileSync(join(dir, 'pnpm'), '#!/bin/sh\nexec "$AUDIT_TEST_NODE" "$AUDIT_TEST_RUNNER" "$@"\n', { mode: 0o755 });
      const run = spawnSync(process.execPath, [resolve('scripts/ci/audit-gate.mjs'), '--allowlist', allowlist], {
        cwd: dir,
        encoding: 'utf8',
        env: {
          NODE_ENV: 'test',
          PATH: dir,
          ...(process.platform === 'win32' && { SystemRoot: process.env.SystemRoot, ComSpec: process.env.ComSpec }),
          AUDIT_TEST_NODE: process.execPath,
          AUDIT_TEST_RUNNER: runner,
          AUDIT_TEST_REPORT: JSON.stringify(report),
          AUDIT_TEST_STATUS: String(pnpmStatus),
        },
      });
      expect(run.error).toBeUndefined();
      expect(run.status, run.stderr).toBe(gateStatus);
      expect(gateStatus === 2 ? run.stderr : run.stdout).toMatch(message);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
