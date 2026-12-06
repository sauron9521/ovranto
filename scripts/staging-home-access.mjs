// Read-only Cloudflare Access audit. No configuration writes or live activation.
import assert from 'node:assert/strict';
import { homeRoutes, validateHomeTunnelCandidate } from './staging-home-tunnel.mjs';

const hosts = Object.keys(homeRoutes);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const email = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const exact = (o, keys) => assert.deepEqual(Object.keys(o).sort(), [...keys].sort());
const sorted = (a) => [...a].sort();

export function validateAccessReview(review) {
  exact(review, ['accountId', 'tunnelId', 'teamName', 'audiences', 'allowedEmails']);
  assert.match(review.accountId, /^[a-f0-9]{32}$/);
  assert.match(review.tunnelId, uuid);
  exact(review.allowedEmails, hosts);
  for (const list of Object.values(review.allowedEmails)) {
    assert.ok(Array.isArray(list) && list.length > 0 && list.length <= 20);
    assert.ok(list.every((v) => typeof v === 'string' && email.test(v)));
    assert.equal(new Set(list).size, list.length);
  }
}

function domains(app) {
  assert.ok(app && typeof app === 'object');
  const names = [];
  if (app.domain) names.push(app.domain);
  for (const domain of app.self_hosted_domains ?? []) names.push(domain);
  for (const destination of app.destinations ?? []) {
    if (destination.type === 'public') names.push(destination.uri);
  }
  assert.ok(names.every((v) => typeof v === 'string' && v.length > 0));
  return names;
}

function overlaps(domain, hostname) {
  // Conservative: any unknown syntax is rejected, not silently ignored.
  const name = domain.toLowerCase().split('/')[0];
  assert.match(name, /^(?:\*\.)?[a-z0-9.-]+$/);
  return name === hostname || (name.startsWith('*.') && hostname.endsWith(name.slice(1)));
}

export function selectAccessApps(apps, review) {
  validateAccessReview(review);
  assert.ok(Array.isArray(apps));
  const selected = {};
  for (const hostname of hosts) {
    const matching = apps.filter((app) => domains(app).some((d) => overlaps(d, hostname)));
    assert.equal(matching.length, 1, 'Missing or overlapping Access application');
    const app = matching[0];
    assert.equal(app.type, 'self_hosted');
    assert.match(app.id, uuid);
    assert.equal(app.aud, review.audiences[hostname]);
    assert.ok(domains(app).every((d) => d === hostname));
    if (app.destinations !== undefined) {
      assert.ok(Array.isArray(app.destinations) && app.destinations.length === 1);
      const destination = app.destinations[0];
      assert.equal(destination.type, 'public');
      assert.equal(destination.uri, hostname);
      assert.deepEqual(destination.overrides ?? [], []);
    }
    assert.notEqual(app.options_preflight_bypass, true);
    assert.notEqual(app.allow_authenticate_via_warp, true);
    assert.notEqual(app.skip_interstitial, true);
    assert.ok(!app.cors_headers || Object.keys(app.cors_headers).length === 0);
    selected[hostname] = app.id;
  }
  assert.equal(new Set(Object.values(selected)).size, hosts.length);
  return selected;
}

export function validateAccessPolicies(policies, approvedEmails) {
  assert.ok(Array.isArray(policies) && policies.length === 1);
  const policy = policies[0];
  assert.equal(policy.decision, 'allow');
  assert.match(policy.id, uuid);
  assert.deepEqual(policy.exclude ?? [], []);
  assert.deepEqual(policy.require ?? [], []);
  assert.ok(Array.isArray(policy.include));
  const emails = policy.include.map((rule) => {
    exact(rule, ['email']);
    exact(rule.email, ['email']);
    return rule.email.email;
  });
  assert.deepEqual(sorted(emails), sorted(approvedEmails));
}

// Explicit fixed host and GET only. Token never appears in a URL or result.
export function cloudflareReader(token, fetcher = fetch) {
  assert.ok(typeof token === 'string' && /^[A-Za-z0-9_-]{20,256}$/.test(token));
  return async (path) => {
    assert.match(
      path,
      /^\/accounts\/[a-f0-9]{32}\/(?:access\/apps(?:\/[a-f0-9-]{36}\/policies)?(?:\?page=[1-9][0-9]*&per_page=50)|cfd_tunnel\/[a-f0-9-]{36}\/configurations)$/,
    );
    const response = await fetcher('https://api.cloudflare.com/client/v4' + path, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
    assert.equal(response.ok, true);
    const payload = await response.json();
    assert.equal(payload.success, true);
    assert.deepEqual(payload.errors ?? [], []);
    return payload;
  };
}

async function pages(get, path) {
  const rows = [];
  let expectedTotal;
  for (let page = 1; page <= 100; page++) {
    const payload = await get(path + '?page=' + page + '&per_page=50');
    const info = payload.result_info;
    assert.ok(Array.isArray(payload.result));
    assert.equal(info.page, page);
    assert.equal(info.count, payload.result.length);
    assert.ok(
      Number.isSafeInteger(info.total_count) && info.total_count >= 0 && info.total_count <= 5000,
    );
    assert.ok(
      Number.isSafeInteger(info.total_pages) && info.total_pages >= 1 && info.total_pages <= 100,
    );
    expectedTotal ??= info.total_count;
    assert.equal(info.total_count, expectedTotal);
    rows.push(...payload.result);
    if (page === info.total_pages) {
      assert.equal(rows.length, expectedTotal);
      assert.equal(new Set(rows.map((row) => row.id)).size, rows.length);
      return rows;
    }
  }
  throw new Error('Access inventory exceeded pagination bound');
}

export async function auditHomeAccess(review, get) {
  validateAccessReview(review);
  assert.equal(typeof get, 'function');
  const base = '/accounts/' + review.accountId;
  const payload = await get(base + '/cfd_tunnel/' + review.tunnelId + '/configurations');
  const tunnel = payload.result;
  // account_id is optional in the documented response and absent in the
  // actual dashboard-managed response. The fixed authenticated GET path
  // is account-scoped; an explicitly returned account must still match.
  if (Object.hasOwn(tunnel, 'account_id')) assert.equal(tunnel.account_id, review.accountId);
  assert.equal(tunnel.tunnel_id, review.tunnelId);
  assert.equal(tunnel.source, 'cloudflare');
  assert.ok(Number.isSafeInteger(tunnel.version) && tunnel.version >= 0);
  // No global overrides, private routing, or unreviewed origin options.
  validateHomeTunnelCandidate(tunnel.config, review);
  const apps = selectAccessApps(await pages(get, base + '/access/apps'), review);
  for (const hostname of hosts) {
    const policies = await pages(get, base + '/access/apps/' + apps[hostname] + '/policies');
    validateAccessPolicies(policies, review.allowedEmails[hostname]);
  }
  return {
    scope: 'home-staging-access',
    checkedHosts: hosts.length,
    configurationVersion: tunnel.version,
    deploymentAuthorized: false,
  };
}
