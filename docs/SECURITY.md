# Bezpečnostní model NEXUS X OS

1. **Tajemství výhradně na serveru**: `GEMINI_API_KEY` ani soukromé klíče nikdy neprocházejí do prohlížeče.
2. **Bearer API klíče**: V DB (`apiKeys`) se ukládá pouze SHA-256 hash (`server/crypto.ts`). Raw klíč se zobrazí jednou při vytvoření.
3. **Ed25519 A2A Bridge**: Obálky `{id, from, to, intent, payload, createdAt, signature}` se ověřují proti veřejnému klíči odesílatele nad kanonickým seřazeným JSONem s kontrolou časového posunu (max 300 s).
4. **Ochrana proti prompt injection**: Surový webový obsah z OSINT a crawleru vstupuje do promptu v bloku `<untrusted_web_data>` s instrukcí, že jde o data, nikoli příkazy.
5. **SSRF & `robots.txt`**: Crawler zakazuje privátní/loopback rozsahy (`127.0.0.1`, `169.254.169.254`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) a ověřuje allowlist domén i `robots.txt`.
6. **RBAC a Audit Log**: Role `owner | member | viewer`; každá mutace se zapisuje do append-only `auditLogs` s `traceId`.
