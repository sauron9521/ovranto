// HST06a: proposed remote-managed tunnel configuration. No API writes or secrets.
import assert from 'node:assert/strict';
import { homeAppAddresses } from './staging-home-addresses.mjs';

export const homeRoutes = Object.freeze({
  'staging.ovranto.com': homeAppAddresses.landing,
  'app-staging.ovranto.com': homeAppAddresses.web,
  'coach-staging.ovranto.com': homeAppAddresses.trainer,
  'admin-staging.ovranto.com': homeAppAddresses.admin,
  'api-staging.ovranto.com': homeAppAddresses.api,
});
const socket = 'unix+tls:/run/ovranto-staging-home-edge/origin.sock';
const ca = '/etc/ovranto/staging-home-edge/origin-ca.crt';
const exact = (object, keys) => assert.deepEqual(Object.keys(object).sort(), [...keys].sort());

export function homeTunnelCandidate({ teamName, audiences }) {
  assert.equal(typeof teamName, 'string');
  assert.match(teamName, /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/);
  exact(audiences, Object.keys(homeRoutes));
  const tags = Object.values(audiences);
  assert.ok(tags.every((tag) => typeof tag === 'string' && /^[a-f0-9]{64}$/.test(tag)));
  assert.equal(new Set(tags).size, tags.length);
  return {
    ingress: [
      ...Object.keys(homeRoutes).map((hostname) => ({
        hostname,
        service: socket,
        originRequest: {
          originServerName: hostname,
          httpHostHeader: hostname,
          caPool: ca,
          noTLSVerify: false,
          access: { required: true, teamName, audTag: [audiences[hostname]] },
        },
      })),
      { service: 'http_status:404' },
    ],
  };
}

// Compare the independently collected effective configuration projection with
// the reviewed contract. No caller-supplied JSON proves the cloud state.
export function validateHomeTunnelCandidate(configuration, identity) {
  // Cloudflare may serialize disabled WARP routing and omit default false
  // noTLSVerify. Normalize only these documented/observed safe forms.
  // All other fields and the exact route order remain fail-closed.
  assert.ok(configuration && typeof configuration === 'object');
  const normalized = structuredClone(configuration);
  if (Object.hasOwn(normalized, 'warp-routing')) {
    assert.deepEqual(normalized['warp-routing'], { enabled: false });
    delete normalized['warp-routing'];
  }
  assert.ok(Array.isArray(normalized.ingress));
  for (const route of normalized.ingress) {
    if (route.originRequest && !Object.hasOwn(route.originRequest, 'noTLSVerify')) {
      route.originRequest.noTLSVerify = false;
    }
  }
  assert.deepEqual(normalized, homeTunnelCandidate(identity));
}
