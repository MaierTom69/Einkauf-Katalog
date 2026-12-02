// Edeka C+C Südbayern (Markt Neuötting): findet die Flugblatt-PDFs ("Aktuell" + "Demnächst")
// und lädt sie nach <zielordner>.  Aufruf: node edekacc.js <zielordner>
// Danach: pdftoppm -r 70 -png <pdf> seite  -> Seiten ansehen. Im Flugblatt stehen Netto- und "brutto"-Preise.
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
(async () => {
  const dir = process.argv[2] || '.';
  fs.mkdirSync(dir, { recursive: true });
  const b = await chromium.launch();
  const ctx = await b.newContext({ locale: 'de-DE', acceptDownloads: true });
  const p = await ctx.newPage();
  await p.goto('https://edekacc.de/standorte/neuoetting', { waitUntil: 'networkidle', timeout: 60000 });
  await p.goto('https://edekacc.de/angebote-suedbayern', { waitUntil: 'networkidle', timeout: 60000 });
  const out = [];
  for (const tab of ['Aktuell', 'Demnächst']) {
    await p.getByText(tab, { exact: true }).first().click().catch(() => {});
    await p.waitForTimeout(2000);
    const btns = p.locator('a:visible, button:visible').filter({ hasText: /^Download$/ });
    const n = await btns.count();
    for (let k = 0; k < n; k++) {
      // kleinster Vorfahr, der "Gültigkeit" enthält = die Prospekt-Kachel
      const card = await btns.nth(k).evaluate((el) => { let x = el; while (x && !(x.innerText || '').includes('Gültigkeit')) x = x.parentElement; return x ? x.innerText : ''; });
      const href = await btns.nth(k).evaluate((el) => el.href || el.getAttribute('data-href') || '').catch(() => '');
      const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }).catch(() => null), btns.nth(k).click().catch(() => {})]);
      const url = dl ? dl.url() : (/\.pdf/i.test(href) ? href : '');
      if (!url) { console.error('Edeka C+C: kein Download für', card.split('\n')[0]); continue; }
      const lines = card.split('\n').map((s) => s.trim()).filter(Boolean);
      const file = path.join(dir, path.basename(decodeURIComponent(url.split('?')[0])));
      if (dl) await dl.saveAs(file);
      else require('child_process').execFileSync('curl', ['-sfL', '-o', file, url]);  // Ersatzweg: PDF direkt laden
      out.push({ tab, titel: lines[0], gueltig: lines[lines.indexOf('Gültigkeit:') + 1], url, datei: file });
    }
  }
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();
