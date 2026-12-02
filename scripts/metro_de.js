// Metro Deutschland: metro.de sperrt automatische Zugriffe (403). Quelle: angebot-prospekt.de/metro-prospekt
// (hat die aktuellen Wochen-Angebote früher und vollständiger als discounto).
// Es zählen NUR zwei Prospektarten (Vorgabe des Nutzers), erkannt am Titel:
//   - Wochen-Angebote = "Neue Aktionen" bzw. "Wochen…"  (Mo–Sa)
//   - Monats-Menü     = "Monats-Menü"
// Alles andere (Marken für Profis, Starke Marken, NonFood, App-Deals, Kataloge …) wird ignoriert.
// Die Prospektseiten sind Bilder (page_001.webp …). Das Skript lädt sie, wandelt sie in PNG und liest sie per OCR
// (tesseract, Sprache deu; Installation: apt-get install -y tesseract-ocr tesseract-ocr-deu).
// Aufruf: node metro_de.js <zielordner>  -> je relevantem Prospekt ein Unterordner mit pNN.webp/.png/.txt
// Auswertung: Preise stehen als "netto* (brutto)", z. B. "je kg 3,99* (4,27)". Immer den Klammerwert (brutto) nehmen.
// OCR-Preise sind teils verrauscht -> Treffer immer am Seitenbild prüfen (pNN.png ansehen).
// Bild fürs Dashboard: Seiten-URL + Ausschnitt "…/page_006.webp#x,y,w,h,1550,<Höhe>".
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const typ = (t) => (/monats-?men/i.test(t) ? 'Monats-Menü' : /neue aktionen|wochen/i.test(t) ? 'Wochen-Angebote' : null);
const iso = (d) => d.split('.').reverse().join('-');

(async () => {
  const dir = process.argv[2] || '.';
  const b = await chromium.launch();
  const p = await b.newPage({ locale: 'de-DE' });
  await p.goto('https://angebot-prospekt.de/metro-prospekt', { waitUntil: 'networkidle', timeout: 60000 });
  const items = await p.$$eval('a', (as) => as.map((a) => ({ t: a.textContent.trim().replace(/\s+/g, ' '), h: a.href }))
    .filter((x) => !x.t.startsWith('<') && /vom \d\d\.\d\d\.\d{4} bis \d\d\.\d\d\.\d{4}/.test(x.t)));
  const today = new Date().toISOString().slice(0, 10);
  const out = []; const seen = new Set();
  for (const it of items) {
    if (seen.has(it.h)) continue; seen.add(it.h);
    const [, von, bis] = it.t.match(/vom (\S+) bis (\S+)/);
    const t = typ(it.t);
    if (!t || iso(bis) < today) { out.push({ titel: it.t, typ: t || 'nicht relevant', uebersprungen: true }); continue; }
    await p.goto(it.h, { waitUntil: 'networkidle', timeout: 60000 });
    const first = await p.$$eval('img', (is) => (is.map((i) => i.src).find((s) => /\/page_001\.webp$/.test(s)) || ''));
    if (!first) { out.push({ titel: it.t, typ: t, fehler: 'keine Seitenbilder' }); continue; }
    const basis = first.replace(/page_001\.webp$/, '');
    const sub = path.join(dir, `metro_${iso(von)}_${iso(bis)}`);
    fs.mkdirSync(sub, { recursive: true });
    let n = 0;
    for (let i = 1; i <= 120; i++) {
      const nr = String(i).padStart(3, '0'); const f = path.join(sub, `p${nr.slice(1)}`);
      if (!fs.existsSync(f + '.webp')) { try { execFileSync('curl', ['-sf', '-o', f + '.webp', `${basis}page_${nr}.webp`]); } catch (e) { break; } }
      execFileSync('python3', ['-c', `from PIL import Image;Image.open('${f}.webp').save('${f}.png')`]);
      try { execFileSync('tesseract', [f + '.png', f, '-l', 'deu'], { stdio: 'ignore' }); } catch (e) { /* OCR fehlt */ }
      n++;
    }
    out.push({ titel: it.t, typ: t, von: iso(von), bis: iso(bis), kuenftig: iso(von) > today, seiten: n, bild_basis: basis, ordner: sub });
  }
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();
