import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import type { UserRole } from '../src/shared/types.ts';
import { signEnvelopePayload } from './crypto.ts';
import { store } from './store.ts';

const PRIVATE_HOST_BLOCKLIST = [
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '::1',
  '169.254.169.254',
  'metadata.google.internal',
];

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
  if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  return false;
}

export function validatePublicAuditUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Povoleny jsou pouze veřejné protokoly https:// nebo http://.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    PRIVATE_HOST_BLOCKLIST.includes(host) ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    throw new Error(`SSRF ochrana: interní host "${host}" není povolen.`);
  }
  if (net.isIPv4(host) && isPrivateIpv4(host)) {
    throw new Error(`SSRF ochrana: privátní IPv4 "${host}" je blokována.`);
  }
  if (net.isIPv6(host) && (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80'))) {
    throw new Error(`SSRF ochrana: privátní IPv6 "${host}" je blokována.`);
  }
  return parsed;
}

function inspectTlsCertificate(host: string, port = 443): Promise<{
  protocol: string | null;
  subjectCN: string;
  issuer: string;
  validFrom: string;
  validTo: string;
  daysRemaining: number;
} | null> {
  return new Promise((resolve) => {
    const socket = tls.connect(
      { host, port, servername: host, rejectUnauthorized: false, timeout: 4500 },
      () => {
        try {
          const cert = socket.getPeerCertificate();
          const proto = socket.getProtocol();
          socket.end();
          if (!cert || !cert.valid_to) {
            resolve(null);
            return;
          }
          const validToMs = Date.parse(cert.valid_to);
          const daysRemaining = Number.isFinite(validToMs)
            ? Math.round((validToMs - Date.now()) / 86_400_000)
            : 0;
          resolve({
            protocol: proto ?? null,
            subjectCN: String(cert.subject?.CN ?? host),
            issuer: String(cert.issuer?.O ?? cert.issuer?.CN ?? 'Unknown CA'),
            validFrom: String(cert.valid_from ?? ''),
            validTo: String(cert.valid_to ?? ''),
            daysRemaining,
          });
        } catch {
          socket.destroy();
          resolve(null);
        }
      }
    );
    socket.on('error', () => resolve(null));
    socket.on('timeout', () => {
      socket.destroy();
      resolve(null);
    });
  });
}

export async function runDefensivePostureAudit(
  rawUrl: string,
  actor: { userId: string; role: UserRole; traceId: string }
) {
  if (actor.role === 'viewer') throw new Error('Role viewer nemůže spouštět AIOps audity.');
  const url = validatePublicAuditUrl(rawUrl);

  const dnsRes = await dns.lookup(url.hostname).catch(() => null);
  if (!dnsRes) {
    throw new Error(`DNS záznam pro "${url.hostname}" se nepodařilo přeložit.`);
  }
  if (net.isIPv4(dnsRes.address) && isPrivateIpv4(dnsRes.address)) {
    throw new Error(`SSRF ochrana: DNS pro "${url.hostname}" směřuje na privátní IP (${dnsRes.address}).`);
  }

  const tlsInfo = url.protocol === 'https:' ? await inspectTlsCertificate(url.hostname, Number(url.port) || 443) : null;

  const resp = await fetch(url.toString(), {
    method: 'GET',
    redirect: 'manual',
    signal: AbortSignal.timeout(7000),
    headers: { 'User-Agent': 'NEXUS-X-OS-Defensive-AIOps/2.0' },
  });

  const expectedHeaders = [
    { name: 'strict-transport-security', weight: 20, label: 'HSTS (Strict-Transport-Security)' },
    { name: 'content-security-policy', weight: 25, label: 'CSP (Content-Security-Policy)' },
    { name: 'x-content-type-options', weight: 15, label: 'X-Content-Type-Options: nosniff' },
    { name: 'x-frame-options', weight: 15, label: 'X-Frame-Options' },
    { name: 'referrer-policy', weight: 15, label: 'Referrer-Policy' },
    { name: 'permissions-policy', weight: 10, label: 'Permissions-Policy' },
  ];

  const headersCheck = expectedHeaders.map((h) => {
    const value = resp.headers.get(h.name);
    return {
      header: h.name,
      label: h.label,
      present: Boolean(value),
      value: value ? value.slice(0, 180) : null,
      weight: h.weight,
    };
  });

  const score = headersCheck.reduce((acc, item) => acc + (item.present ? item.weight : 0), 0);
  const missing = headersCheck.filter((h) => !h.present).map((h) => h.label);

  const markdown = [
    `# AIOps Defensive Posture Report: ${url.hostname}`,
    `- **Target**: ${url.toString()}`,
    `- **Resolved IP**: ${dnsRes.address} (IPv${dnsRes.family})`,
    `- **HTTP Status**: ${resp.status}`,
    `- **TLS**: ${tlsInfo ? `${tlsInfo.protocol} · Issuer: ${tlsInfo.issuer} · Zbývá ${tlsInfo.daysRemaining} dnů` : 'Neaktivní / HTTP'}`,
    `- **Security Headers Score**: ${score} / 100`,
    '',
    '## Kontrola hlaviček',
    ...headersCheck.map((h) => `- [${h.present ? 'OK' : 'CHYBÍ'}] **${h.label}**: ${h.value ?? 'nenastaveno'}`),
    '',
    '## Sebereflexe & Doporučení',
    missing.length > 0
      ? `Chybějící obranné hlavičky (${missing.join(', ')}) snižují ochranu proti XSS/Clickjacking.`
      : 'Všechny sledované HTTP obranné hlavičky jsou přítomny.',
  ].join('\n');

  const artifact = store.createArtifact(
    {
      userId: actor.userId,
      module: 'aiops',
      kind: 'report',
      title: `AIOps Posture: ${url.hostname} (${score}/100)`,
      body: markdown,
    },
    actor.role,
    actor.traceId
  );

  return {
    url: url.toString(),
    hostname: url.hostname,
    resolvedIp: dnsRes.address,
    httpStatus: resp.status,
    tls: tlsInfo,
    score,
    headers: headersCheck,
    missing,
    artifactId: artifact._id,
    checkedAt: new Date().toISOString(),
  };
}

export async function scanSbomOsv(
  packagesInput: Array<{ name: string; version: string; ecosystem?: string }> | undefined,
  actor: { userId: string; role: UserRole; traceId: string }
) {
  if (actor.role === 'viewer') throw new Error('Role viewer nemůže spouštět SBOM skeny.');

  let packages = packagesInput && packagesInput.length > 0 ? packagesInput : [];
  if (packages.length === 0) {
    const pkgPath = path.resolve(process.cwd(), 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        dependencies?: Record<string, string>;
      };
      packages = Object.entries(pkg.dependencies ?? {})
        .slice(0, 20)
        .map(([name, ver]) => ({
          name,
          version: ver.replace(/^[\^~>=<\s]+/, ''),
          ecosystem: 'npm',
        }));
    }
  }

  const queries = packages.slice(0, 25).map((p) => ({
    package: { name: p.name, ecosystem: p.ecosystem || 'npm' },
    version: p.version,
  }));

  const resp = await fetch('https://api.osv.dev/v1/querybatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ queries }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!resp.ok) {
    throw new Error(`OSV.dev API vrátilo HTTP ${resp.status}.`);
  }
  const data = (await resp.json()) as {
    results?: Array<{ vulns?: Array<{ id: string; modified?: string }> }>;
  };

  const findings = queries.map((q, idx) => {
    const vulns = data.results?.[idx]?.vulns ?? [];
    return {
      name: q.package.name,
      version: q.version,
      ecosystem: q.package.ecosystem,
      vulnIds: vulns.map((v) => v.id),
      vulnerable: vulns.length > 0,
    };
  });

  const vulnerableCount = findings.filter((f) => f.vulnerable).length;
  const markdown = [
    `# OSV.dev Zero-Key SBOM Audit (${findings.length} balíčků)`,
    `- **Zdroj**: https://api.osv.dev/v1/querybatch (bez API klíče)`,
    `- **Nalezeno zranitelných balíčků**: ${vulnerableCount}`,
    '',
    ...findings.map((f) =>
      f.vulnerable
        ? `- [RIZING] **${f.name}@${f.version}**: ${f.vulnIds.join(', ')}`
        : `- [OK] **${f.name}@${f.version}**: bez známých CVE v OSV.dev`
    ),
  ].join('\n');

  const artifact = store.createArtifact(
    {
      userId: actor.userId,
      module: 'aiops',
      kind: 'report',
      title: `OSV.dev SBOM Audit (${vulnerableCount} nálezů / ${findings.length})`,
      body: markdown,
    },
    actor.role,
    actor.traceId
  );

  return {
    scannedCount: findings.length,
    vulnerableCount,
    findings,
    artifactId: artifact._id,
    scannedAt: new Date().toISOString(),
  };
}

export function analyzeIncidentLogs(
  rawLogs: string,
  actor: { userId: string; role: UserRole; traceId: string }
) {
  if (actor.role === 'viewer') throw new Error('Role viewer nemůže spouštět triage logů.');
  const lines = rawLogs.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 500);

  const errorLines = lines.filter((l) => /\b(error|fatal|exception|panic|5\d{2}|oom|timeout|denied)\b/i.test(l));
  const warnLines = lines.filter((l) => /\b(warn|retry|degraded|429|4\d{2})\b/i.test(l));
  const authSignals = lines.filter((l) => /\b(unauthorized|forbidden|invalid signature|401|403|422)\b/i.test(l));

  const severity: 'critical' | 'high' | 'medium' | 'low' =
    errorLines.length >= 5 || lines.some((l) => /oom|fatal|panic/i.test(l))
      ? 'critical'
      : errorLines.length > 0
        ? 'high'
        : warnLines.length > 0
          ? 'medium'
          : 'low';

  const playbookSteps = [
    {
      step: 'Izolace & Korelace traceId',
      detail: `Analyzováno ${lines.length} řádků: ${errorLines.length} chybových, ${warnLines.length} varovných, ${authSignals.length} bezpečnostních signálů.`,
    },
    {
      step: 'Kontrola závislostí & rate-limitů',
      detail:
        warnLines.length > 0
          ? 'Detekovány 429/retry signály — ověřte limity v /api/settings a stav Ollama/ONNX runtime.'
          : 'Bez příznaků přetížení rate-limiteru.',
    },
    {
      step: 'Kryptografická auditní pečeť (Ed25519)',
      detail: 'Triage záznam podepsán identitou appsec-sentinel pro bezporuchové předání do incident kanálu.',
    },
  ];

  const keyRec = store.getActiveAgentKey('appsec-sentinel');
  const envelopeBase = {
    id: `inc_${crypto.randomBytes(4).toString('hex')}`,
    from: 'appsec-sentinel',
    to: 'devops-release',
    intent: 'escalate' as const,
    payload: {
      severity,
      totalLines: lines.length,
      errors: errorLines.length,
      warnings: warnLines.length,
      authSignals: authSignals.length,
    },
    createdAt: new Date().toISOString(),
  };
  const signature = keyRec?.privateKeyPem ? signEnvelopePayload(envelopeBase, keyRec.privateKeyPem) : '';

  const artifact = store.createArtifact(
    {
      userId: actor.userId,
      module: 'aiops',
      kind: 'report',
      title: `AIOps Triage [${severity.toUpperCase()}] (${errorLines.length} chyb)`,
      body: [
        `# AIOps Incident Triage (${severity.toUpperCase()})`,
        `- **Analyzováno řádků**: ${lines.length}`,
        `- **Chyby (5xx/Fatal/Timeout)**: ${errorLines.length}`,
        `- **Varování (4xx/429/Retry)**: ${warnLines.length}`,
        `- **Auth / Policy signály**: ${authSignals.length}`,
        '',
        '## Playbook kroky',
        ...playbookSteps.map((p, i) => `${i + 1}. **${p.step}**: ${p.detail}`),
        '',
        '## Ukázka zachycených chyb',
        ...errorLines.slice(0, 8).map((l) => `- \`${l.slice(0, 160)}\``),
      ].join('\n'),
    },
    actor.role,
    actor.traceId
  );

  store.addAudit(
    actor.userId,
    actor.role,
    'aiops.triage',
    'artifact',
    artifact._id,
    actor.traceId,
    `Triage ${severity}: ${errorLines.length} chyb / ${lines.length} řádků`
  );

  return {
    severity,
    totalLines: lines.length,
    errorCount: errorLines.length,
    warningCount: warnLines.length,
    authSignalCount: authSignals.length,
    samples: errorLines.slice(0, 6),
    playbookSteps,
    signedEnvelope: { ...envelopeBase, signature },
    artifactId: artifact._id,
  };
}
