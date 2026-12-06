import assert from 'node:assert/strict';
import { test } from 'vitest';
import { homeRoutes, homeTunnelCandidate } from './staging-home-tunnel.mjs';
import { auditHomeAccess, cloudflareReader } from './staging-home-access.mjs';

const hosts = Object.keys(homeRoutes);
const uuid = (i) => '00000000-0000-4000-8000-' + String(i).padStart(12, '0');
function fixture() {
  const review = {
    accountId: 'a'.repeat(32),
    tunnelId: uuid(99),
    teamName: 'fixture',
    audiences: Object.fromEntries(hosts.map((h, i) => [h, String(i + 1).repeat(64)])),
    allowedEmails: Object.fromEntries(hosts.map((h) => [h, ['tester@example.test']])),
  };
  const apps = hosts.map((h, i) => ({
    id: uuid(i + 1),
    type: 'self_hosted',
    domain: h,
    aud: review.audiences[h],
    destinations: [{ type: 'public', uri: h }],
  }));
  const policies = [
    {
      id: uuid(100),
      decision: 'allow',
      include: [{ email: { email: 'tester@example.test' } }],
      exclude: [],
      require: [],
    },
  ];
  const tunnel = {
    account_id: review.accountId,
    tunnel_id: review.tunnelId,
    source: 'cloudflare',
    version: 1,
    config: homeTunnelCandidate(review),
  };
  const calls = [];
  const paged = (rows) => ({
    result: rows,
    result_info: { page: 1, count: rows.length, total_count: rows.length, total_pages: 1 },
  });
  const get = async (path) => {
    calls.push(path);
    if (path.endsWith('/configurations')) return { result: tunnel };
    if (path.includes('/policies?')) return paged(policies);
    if (path.includes('/access/apps?')) return paged(apps);
    throw new Error('unexpected path');
  };
  return { review, apps, policies, tunnel, calls, get, audit: () => auditHomeAccess(review, get) };
}
test('audits exact remote configuration and all five independent allowlists without granting activation', async () => {
  const f = fixture();
  assert.deepEqual(await f.audit(), {
    scope: 'home-staging-access',
    checkedHosts: 5,
    configurationVersion: 1,
    deploymentAuthorized: false,
  });
  assert.equal(f.calls.length, 7);
});
test('fails closed on cloud drift, bypass, broader identity and overlapping applications', async () => {
  for (const mutate of [
    (f) => {
      f.tunnel.source = 'local';
    },
    (f) => {
      f.tunnel.config.originRequest = { noTLSVerify: true };
    },
    (f) => {
      f.tunnel.config.ingress[0].originRequest.access.required = false;
    },
    (f) => {
      f.apps.pop();
    },
    (f) => {
      f.apps[0].aud = 'f'.repeat(64);
    },
    (f) => {
      f.apps[0].domain += ' /public';
    },
    (f) => {
      f.apps.push({ id: uuid(77), domain: '*.ovranto.com' });
    },
    (f) => {
      f.apps.push({ id: uuid(78), domain: hosts[0] + '/public' });
    },
    (f) => {
      f.apps[0].destinations[0].overrides = [{ behavior: 'public', path_pattern: '/health/*' }];
    },
    (f) => {
      f.apps[0].options_preflight_bypass = true;
    },
    (f) => {
      f.policies[0].decision = 'bypass';
    },
    (f) => {
      f.policies[0].decision = 'non_identity';
    },
    (f) => {
      f.policies[0].include = [{ everyone: {} }];
    },
    (f) => {
      f.policies[0].include.push({ email: { email: 'other@example.test' } });
    },
    (f) => {
      f.policies.push({ ...f.policies[0], id: uuid(101) });
    },
  ]) {
    const f = fixture();
    mutate(f);
    await assert.rejects(f.audit());
  }
});
test('refuses incomplete pagination and detects overlapping application on a later page', async () => {
  const f = fixture();
  let calls = 0;
  const get = async (path) => {
    if (!path.includes('/access/apps?')) return f.get(path);
    calls++;
    if (calls === 1)
      return { result: f.apps, result_info: { page: 1, count: 5, total_count: 6, total_pages: 2 } };
    return {
      result: [{ id: uuid(77), domain: '*.ovranto.com' }],
      result_info: { page: 2, count: 1, total_count: 6, total_pages: 2 },
    };
  };
  await assert.rejects(auditHomeAccess(f.review, get));
  assert.equal(calls, 2);
  await assert.rejects(
    auditHomeAccess(f.review, async (path) => {
      if (!path.includes('/access/apps?')) return f.get(path);
      return { result: f.apps, result_info: { page: 1, count: 5, total_count: 6, total_pages: 1 } };
    }),
  );
});
test('HTTP adapter permits only fixed API GETs and refuses redirects and errors', async () => {
  const f = fixture();
  const token = 'synthetic_fixture_token_123';
  const calls = [];
  const get = cloudflareReader(token, async (url, opts) => {
    calls.push(url);
    assert.equal(opts.method, 'GET');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers.Authorization, 'Bearer ' + token);
    assert.ok(!url.includes(token));
    return { ok: true, json: async () => ({ success: true, errors: [], result: [] }) };
  });
  const path = '/accounts/' + f.review.accountId + '/access/apps?page=1&per_page=50';
  await get(path);
  await assert.rejects(get('https://other.invalid/'));
  await assert.rejects(get('/accounts/' + f.review.accountId + '/access/apps'));
  assert.equal(calls.length, 1);
  const bad = cloudflareReader(token, async () => ({ ok: false }));
  await assert.rejects(bad(path));
});

test('audits account-scoped dashboard response with omitted optional account_id', async () => {
  const f = fixture();
  delete f.tunnel.account_id;
  f.tunnel.config['warp-routing'] = { enabled: false };
  for (const route of f.tunnel.config.ingress.slice(0, -1)) delete route.originRequest.noTLSVerify;
  assert.equal((await f.audit()).deploymentAuthorized, false);
  assert.equal(
    f.calls[0],
    '/accounts/' + f.review.accountId + '/cfd_tunnel/' + f.review.tunnelId + '/configurations',
  );
  for (const account of [null, '', 'b'.repeat(32)]) {
    f.tunnel.account_id = account;
    await assert.rejects(f.audit());
  }
  delete f.tunnel.account_id;
  f.tunnel.tunnel_id = uuid(98);
  await assert.rejects(f.audit());
});
