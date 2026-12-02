// Edeka C+C Südbayern (Markt Neuötting): Flugblatt-PDFs der Reiter „Aktuell“ und „Demnächst“ laden.
// Die Angebotsseite enthält alle Prospekte als Daten (<cmp-brochure-preview data-config='{…}'>): Titel, validFrom/validTo
// und downloadLink. Kein Browser nötig (der Download-Knopf löst auf manchen Servern keinen Download aus).
// Aufruf: node edekacc.js <zielordner>  -> JSON: [{tab, titel, gueltig, url, datei}]
// Danach: edekacc_angebote.py liest die Angebote aus der Textebene der PDFs.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const BASE = 'https://edekacc.de';
const curl = (args) => execFileSync('curl', ['-sfL', '--retry', '3', '-A', 'Mozilla/5.0', ...args], { maxBuffer: 50e6 });
const de = (s) => { const m = String(s || '').match(/(\d{4})-(\d\d)-(\d\d)/); return m ? `${m[3]}.${m[2]}.${m[1]}` : ''; };

const dir = process.argv[2] || '.';
fs.mkdirSync(dir, { recursive: true });
const html = curl([`${BASE}/angebote-suedbayern`]).toString();
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const out = [];
for (const m of html.matchAll(/<cmp-brochure-preview[^>]*data-config='([^']*)'/g)) {
  let cfg; try { cfg = JSON.parse(unesc(m[1])); } catch (e) { continue; }
  for (const tab of cfg.tabs || []) {
    if (!/aktuell|demnächst/i.test(tab.title || '')) continue;
    for (const e of tab.entries || []) {
      if (!e.downloadLink) continue;
      const url = new URL(e.downloadLink, BASE).href;
      const file = path.join(dir, path.basename(decodeURIComponent(url.split('?')[0])));
      try { if (!fs.existsSync(file)) fs.writeFileSync(file, curl([url])); } catch (err) { console.error('Edeka C+C: Download fehlgeschlagen', e.title); continue; }
      out.push({ tab: tab.title, titel: String(e.title || '').replace(/\s+/g, ' ').trim(), gueltig: `${de(e.validFrom)} - ${de(e.validTo)}`, url, datei: file });
    }
  }
}
if (!out.length) console.error('Edeka C+C: keine Prospekte gefunden (Seitenaufbau geändert?)');
console.log(JSON.stringify(out, null, 1));
