import { isDeepStrictEqual } from 'node:util';

const purl = 'pkg:apk/alpine/libssh2@1.11.1-r4?arch=x86_64&distro=alpine-3.24.4';
const id = 'CVE-2026-59850';
const badCpe = 'cpe:2.3:a:libssh:libssh:1.11.1:*:*:*:*:*:*:*';
const matchDetails = [
  {
    type: 'cpe-match',
    matcher: 'apk-matcher',
    searchedBy: {
      namespace: 'nvd:cpe',
      cpes: [badCpe],
      package: { name: 'libssh2', version: '1.11.1-r4' },
    },
    found: {
      vulnerabilityID: id,
      versionConstraint: 'none (unknown)',
      cpes: ['cpe:2.3:a:libssh:libssh:*:*:*:*:*:*:*:*'],
    },
  },
];

// Internal, deliberately narrow VEX policy. Never modify scanner output or ignore Critical.
export function classifyRecoveryHigh(record, manifest, review, fresh, sbom, now = Date.now()) {
  const high = fresh.matches.filter(
    (m) => String(m.vulnerability.severity).toLowerCase() === 'high',
  );
  const vex = review.vex;
  const valid =
    review.schemaVersion === 2 &&
    review.status === 'APPROVED' &&
    review.sourceSha === record.sourceSha &&
    review.imageId === record.imageId &&
    review.originalScanSha256 === manifest.sha256.scan &&
    review.originalSbomSha256 === manifest.sha256.sbom &&
    vex?.vulnerability === id &&
    vex.status === 'not_affected' &&
    vex.justification === 'component_not_present' &&
    vex.matchedPackage === purl &&
    vex.affectedComponent === 'libssh' &&
    typeof vex.impactStatement === 'string' &&
    vex.impactStatement.length >= 80 &&
    Array.isArray(vex.references) &&
    vex.references.includes('https://nvd.nist.gov/vuln/detail/CVE-2026-59850') &&
    vex.references.includes('https://access.redhat.com/security/cve/cve-2026-59850') &&
    typeof vex.reviewedAt === 'string' &&
    typeof vex.expiresAt === 'string' &&
    Number.isFinite(now) &&
    Number.isFinite(Date.parse(vex.reviewedAt)) &&
    Date.parse(vex.reviewedAt) <= now &&
    now < Date.parse(vex.expiresAt) &&
    Date.parse(vex.expiresAt) - Date.parse(vex.reviewedAt) <= 30 * 86400000;
  const packages = sbom?.packages;
  const sshPackages = Array.isArray(packages)
    ? packages.filter(
        (p) =>
          /libssh/i.test(p.name) ||
          (p.externalRefs ?? []).some(
            (r) =>
              r.referenceCategory === 'PACKAGE-MANAGER' &&
              /(?:\/|:)libssh(?:@|[/-])/.test(r.referenceLocator),
          ),
      )
    : [];
  const inventoryMatches =
    sshPackages.length === 1 &&
    sshPackages[0].name === 'libssh2' &&
    sshPackages[0].versionInfo === '1.11.1-r4' &&
    sshPackages[0].externalRefs?.some(
      (r) =>
        r.referenceCategory === 'PACKAGE-MANAGER' &&
        r.referenceType === 'purl' &&
        r.referenceLocator === purl,
    );
  const matches = high.filter(
    (m) =>
      m.vulnerability.id === id &&
      m.vulnerability.severity === 'High' &&
      m.vulnerability.namespace === 'nvd:cpe' &&
      m.vulnerability.dataSource === 'https://nvd.nist.gov/vuln/detail/CVE-2026-59850' &&
      m.vulnerability.description === vex?.description &&
      isDeepStrictEqual(m.vulnerability.fix, { versions: [], state: '' }) &&
      Array.isArray(m.relatedVulnerabilities) &&
      m.relatedVulnerabilities.length === 0 &&
      m.artifact?.name === 'libssh2' &&
      m.artifact.version === '1.11.1-r4' &&
      m.artifact.type === 'apk' &&
      m.artifact.purl === purl &&
      isDeepStrictEqual(m.matchDetails, matchDetails),
  );
  // A duplicate or changed match must be reviewed again; never allow by CVE alone.
  const notAffected = valid && inventoryMatches && matches.length === 1 ? 1 : 0;
  return {
    reviewValid: Boolean(valid && inventoryMatches),
    notAffectedHigh: notAffected,
    unresolvedHigh: high.length - notAffected,
    dispositions: notAffected
      ? [
          {
            vulnerability: id,
            matchedPackage: purl,
            status: 'not_affected',
            justification: 'component_not_present',
          },
        ]
      : [],
  };
}
