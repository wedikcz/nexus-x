# Limity a kvóty NEXUS X OS

## Rate Limity (HTTP 429 + `retryAfter`)
- **Mise (`POST /api/missions`)**: max `3 / hod` na uživatele
- **Boardroom (`POST /api/debates`)**: max `8 / hod` na uživatele
- **Thumbnail / Audio (`POST /api/studio/thumbnail`, `POST /api/studio/voiceover`)**: max `5 / 24h` na uživatele
- **OSINT Rešerše (`POST /api/research`, `/api/research/crawl`)**: max `20 / hod` na uživatele
- **Veřejné API s Bearer tokenem**: max `60 req / min` na token

## Ekonomika a Finanční strop (Hard Stop)
- **Open-Weight režim (`open-weight` / `ollama` / `embedded-onnx`)**: provozní cena tokenů i multimediálního renderu je `0,00 Kč` (`costCzk = 0`).
- **Volitelný Cloud režim (`gemini`)**: měsíční rozpočet v CZK (`NEXUS_MONTHLY_BUDGET_CZK`, výchozí 500 CZK) se počítá ze všech běhů v `runs`. Po vyčerpání limitu systém odmítne nové placené běhy a lze přepnout zpět na bezklíčový režim.

## Stránkování a multimediální limity
- Všechny seznamové dotazy jsou ohraničené (`limit` 1–50, výchozí 25–30) bez neomezených full-scanů.
- Multimodální přílohy v chatu mají limit `2 MB` na soubor (max `4` přílohy na zprávu).
