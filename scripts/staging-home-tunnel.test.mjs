import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'vitest';
import {
  homeRoutes,
  homeTunnelCandidate,
  validateHomeTunnelCandidate,
} from './staging-home-tunnel.mjs';

function identity() {
  return {
    teamName: 'ovranto-test',
    audiences: Object.fromEntries(
      Object.keys(homeRoutes).map((host, i) => [host, String(i + 1).repeat(64)]),
    ),
  };
}

test('each exact hostname has separate Access audience, verified origin TLS and final deny route', () => {
  const input = identity();
  const config = homeTunnelCandidate(input);
  validateHomeTunnelCandidate(config, input);
  assert.equal(config.ingress.length, 6);
  for (const [host, route] of Object.keys(homeRoutes).map((host, i) => [host, config.ingress[i]])) {
    assert.equal(route.hostname, host);
    assert.equal(route.originRequest.originServerName, host);
    assert.equal(route.originRequest.httpHostHeader, host);
    assert.equal(route.originRequest.noTLSVerify, false);
    assert.equal(route.originRequest.access.required, true);
    assert.deepEqual(route.originRequest.access.audTag, [input.audiences[host]]);
    assert.match(route.service, /^unix\+tls:\/run\//);
  }
  assert.deepEqual(config.ingress.at(-1), { service: 'http_status:404' });
});

test('rejects unsafe identity and shared or missing audiences', () => {
  for (const mutate of [
    (i) => {
      i.teamName = 'https://other.cloudflareaccess.com';
    },
    (i) => {
      i.teamName = '';
    },
    (i) => {
      delete i.audiences['api-staging.ovranto.com'];
    },
    (i) => {
      i.audiences['api-staging.ovranto.com'] = i.audiences['admin-staging.ovranto.com'];
    },
    (i) => {
      i.audiences['api-staging.ovranto.com'] = 'placeholder';
    },
    (i) => {
      i.audiences['ovranto.com'] = 'f'.repeat(64);
    },
  ]) {
    const input = identity();
    mutate(input);
    assert.throws(() => homeTunnelCandidate(input));
  }
});

test('refuses bypass, broad host/path rules, wrong origin, CA, SNI, Access or catch-all', () => {
  for (const mutate of [
    (c) => {
      c.ingress[0].service = 'http://127.0.0.1:3002';
    },
    (c) => {
      c.ingress[0].service = 'https://127.0.0.1:443';
    },
    (c) => {
      c.ingress[0].hostname = '*.ovranto.com';
    },
    (c) => {
      c.ingress[0].hostname = 'ovranto.com';
    },
    (c) => {
      c.ingress[0].path = '/login';
    },
    (c) => {
      c.ingress[0].originRequest.noTLSVerify = true;
    },
    (c) => {
      c.ingress[0].originRequest.caPool = '/tmp/ca.crt';
    },
    (c) => {
      c.ingress[0].originRequest.originServerName = 'app-staging.ovranto.com';
    },
    (c) => {
      c.ingress[0].originRequest.httpHostHeader = 'app.ovranto.com';
    },
    (c) => {
      c.ingress[0].originRequest.access.required = false;
    },
    (c) => {
      c.ingress[0].originRequest.access.teamName = 'other';
    },
    (c) => {
      c.ingress[0].originRequest.access.audTag.push('f'.repeat(64));
    },
    (c) => {
      c.ingress.pop();
    },
    (c) => {
      c.ingress.reverse();
    },
  ]) {
    const input = identity();
    const config = homeTunnelCandidate(input);
    mutate(config);
    assert.throws(() => validateHomeTunnelCandidate(config, input));
  }
});

test('Caddy candidate has exactly the same staging host/private-address mapping and a private socket', () => {
  const caddy = readFileSync(
    new URL('../infra/proxy/Caddyfile.staging-home', import.meta.url),
    'utf8',
  );
  const routes = Object.fromEntries(
    [
      ...caddy.matchAll(
        /^([a-z0-9.-]+) \{\n\troute \{\n\t\timport home_upstream (\d+\.\d+\.\d+\.\d+)\n/gm,
      ),
    ].map((m) => [m[1], m[2]]),
  );
  assert.deepEqual(routes, homeRoutes);
  assert.match(caddy, /reverse_proxy \{args\[0\]\}:3000/);
  assert.match(
    caddy,
    /^\tdefault_bind unix\/\/run\/ovranto-staging-home-edge\/origin\.sock\|0200$/m,
  );
  assert.match(caddy, /^\tadmin off$/m);
  assert.match(caddy, /^\t\tstrict_sni_host on$/m);
});

test('accepts only observed safe Cloudflare defaults, not unsafe or ambiguous variants', () => {
  const input = identity();
  const observed = homeTunnelCandidate(input);
  observed['warp-routing'] = { enabled: false };
  for (const route of observed.ingress.slice(0, -1)) delete route.originRequest.noTLSVerify;
  const before = structuredClone(observed);
  validateHomeTunnelCandidate(observed, input);
  assert.deepEqual(observed, before);
  for (const mutate of [
    (c) => {
      c['warp-routing'].enabled = true;
    },
    (c) => {
      c['warp-routing'].extra = false;
    },
    (c) => {
      c['warp-routing'] = {};
    },
    (c) => {
      c['warp-routing'] = null;
    },
    (c) => {
      c.ingress[0].originRequest.noTLSVerify = null;
    },
    (c) => {
      c.ingress[0].originRequest.noTLSVerify = true;
    },
    (c) => {
      c.ingress[0].originRequest.access.required = false;
    },
    (c) => {
      c.originRequest = {};
    },
    (c) => {
      c.ingress.splice(1, 1, structuredClone(c.ingress[0]));
    },
  ]) {
    const candidate = structuredClone(observed);
    mutate(candidate);
    assert.throws(() => validateHomeTunnelCandidate(candidate, input));
  }
});
