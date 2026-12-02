# Einkauf-Katalog

Automatisch erzeugter Katalog öffentlicher Prospektangebote (Region Neuötting/Altötting) für eine Einkaufskarte in Home Assistant.
Enthält ausschließlich öffentlich zugängliche Angebotsdaten – keine persönlichen Daten.

- `scripts/` – Sammel-Skripte (marktguru-Marktseiten, Norma, Globus, Metro AT/DE, Edeka C+C)
- `.github/workflows/katalog.yml` – erneuert den Katalog täglich (GitHub Actions)
- Zweig `katalog` – `katalog.json`, wird bei jedem Lauf ersetzt (ohne Verlauf)
