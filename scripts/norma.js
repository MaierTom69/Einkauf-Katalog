// Norma (norma-online.de): liest alle Lebensmittel-Angebote der Tagesseiten ("ab Montag …", "ab Mittwoch …", "ab Freitag …")
// inkl. Produktbild.  Aufruf: node norma.js "milch" "äpfel" ...   ALL=1 → zusätzlich alle Artikel unter _alle
// Felder: tag, marke, name, beschreibung, menge, preis, statt, grundpreis, app (Text zur NORMA Plus App), bild, link
const { chromium } = require('playwright');
const BASE = 'https://www.norma-online.de';
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ locale: 'de-DE' });
  await p.goto(BASE + '/de/angebote/', { waitUntil: 'networkidle', timeout: 60000 });
  const days = await p.$$eval('a', (as) => [...new Set(as.map((a) => a.href).filter((h) => /\/de\/angebote\/ab-[a-z]+,-\d\d\.\d\d\.\d\d\/$/.test(h)))]);
  days.push(BASE + '/de/angebote/obst-und-gemuese/');
  const all = [];
  for (const url of days) {
    await p.goto(url, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
    for (let i = 0; i < 25; i++) { await p.mouse.wheel(0, 3000); await p.waitForTimeout(150); }
    const tag = (url.match(/ab-([a-z]+),-(\d\d\.\d\d)\./) || []).slice(1).join(' ') || 'obst & gemüse';
    const items = await p.$$eval('article.produktBoxContainer', (arts) => arts.map((a) => {
      const t = (s) => { const e = a.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; };
      const img = a.querySelector('.produktBox-img img');
      const lines = a.innerText.split('\n').map((s) => s.trim()).filter(Boolean);
      return {
        marke: t('.supplier'), name: t('.produktBox-txt-headline'), beschreibung: t('.produktBox-txt-description'),
        menge: t('.produktBox-txt-ref'), preis: t('.produktBox-cont-wrapper-price').replace('*', ''),
        statt: (lines.find((l) => /^(statt|UVP)\s/i.test(l)) || '').replace(/^(statt|UVP)\s*/i, ''),
        grundpreis: lines.filter((l) => /^1 (kg|l)\s*=/.test(l)).join(' / '),
        app: [img ? img.alt : '', ...lines.filter((l) => /mit App/i.test(l))].filter((x) => /app/i.test(x)).join(' / '),
        bild: img ? img.src : '', link: a.querySelector('a') ? a.querySelector('a').href : '',
      };
    }));
    for (const it of items) all.push({ tag, ...it });
  }
  const uniq = [...new Map(all.map((a) => [a.link || a.name + a.preis, a])).values()];
  const out = {};
  if (process.env.ALL) out._alle = uniq;
  for (const q of process.argv.slice(2)) {
    const words = q.toLowerCase().split(/\s+/);
    out[q] = uniq.filter((a) => words.every((w) => `${a.marke} ${a.name} ${a.beschreibung}`.toLowerCase().includes(w)));
  }
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();
