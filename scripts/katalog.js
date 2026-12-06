// Gesamtkatalog ALLER Angebote der 11 Märkte (nicht nur für bekannte Produkte) für die Suche in der Einkaufsliste.
// Aufruf: node katalog.js <ausgabe.json> [arbeitsordner]
// Quellen:
//   Aldi Süd, Lidl, Kaufland, Rewe, Edeka, Penny: marktguru.de-Marktseiten (Standort 84524), strukturierte Daten der Seite
//   Norma: norma.js   Globus: globus.js   Metro AT: metro_at.js (netto -> brutto)
//   Metro DE: metro_de.js (Seitenbilder + OCR)   Edeka C+C: edekacc.js (PDF-Text je Seite)
// Format (kompakt):
//   a: Angebote [{m Markt, b Marke, p Produkt, d Beschreibung/Menge, pr Preis brutto, st statt, gp Grundpreis-Text, v von, bis, img, h Hinweis}]
//   s: Prospektseiten ohne Einzelartikel (Metro DE, Edeka C+C) [{m, t Titel, v, bis, n Seite, url, x Text}]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const OUT = process.argv[2] || 'katalog.json';
const WORK = process.argv[3] || fs.mkdtempSync('/tmp/katalog-');
const HERE = __dirname;
const MG0 = { 'aldi-sued': 'Aldi Süd', lidl: 'Lidl', kaufland: 'Kaufland', rewe: 'Rewe', edeka: 'Edeka', penny: 'Penny' };
const MG = Object.fromEntries(Object.entries(MG0).filter(([k]) => !process.env.MG_ONLY || k === process.env.MG_ONLY));
// Datum in deutscher Zeit (marktguru liefert UTC: 29.11. 23:00Z = Mo 30.11. 00:00)
const d10 = (s) => { if (!s) return ''; if (!/T\d\d:/.test(s)) return String(s).slice(0, 10); return new Date(s).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' }); };
const num = (s) => { const m = String(s || '').replace(/\s/g, '').match(/(\d+)[,.](\d{2})/); return m ? +(m[1] + '.' + m[2]) : null; };
const eur = (n) => (n == null ? '' : n.toFixed(2).replace('.', ','));
const run = (args, env = {}) => JSON.parse(execFileSync('node', args, { cwd: HERE, env: { ...process.env, ...env }, maxBuffer: 200e6, timeout: 1500e3 }).toString());
const isoDE = (s) => { const m = String(s || '').match(/(\d\d)\.(\d\d)\.(\d{2,4})/); return m ? `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2]}-${m[1]}` : ''; };

async function marktguru(a) {
  const b = await chromium.launch(); const p = await (await b.newContext({ locale: 'de-DE' })).newPage();
  await p.goto('https://www.marktguru.de/', { waitUntil: 'networkidle', timeout: 60000 });
  await p.getByText('Standort festlegen').last().click();
  await p.locator('#downshift-P0-0-input').fill('84524'); await p.waitForTimeout(2000);
  await p.locator('[id^="downshift-P0-0-item"]').first().click(); await p.waitForTimeout(2000);
  for (const [slug, name] of Object.entries(MG)) {
    const got = new Map();
    const h = async (r) => { if (r.url().includes(`/retailer/${slug}/offers`)) { try { for (const o of (await r.json()).results || []) got.set(o.id, o); } catch (e) {} } };
    p.on('response', h);
    await p.goto(`https://www.marktguru.de/r/${slug}`, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
    let last = -1, still = 0; const t0 = Date.now();
    for (let i = 0; i < 400 && still < 15 && Date.now() - t0 < 240e3; i++) {
      if (process.env.DEBUG && i % 20 === 0) console.error(slug, i, got.size);
      const btn = p.getByText('Mehr angebote', { exact: false }).first();
      if (await btn.count()) await btn.click().catch(() => {});
      await p.mouse.wheel(0, 4000); await p.waitForTimeout(800);
      if (got.size === last) still++; else { still = 0; last = got.size; }
    }
    p.off('response', h);
    // Die Marktseite zeigt nicht alle Angebote (Rewe 06.12.: 238 von 279, De Cecco fehlte).
    // Daher zusätzlich jeden aktuellen/kommenden Prospekt Seite für Seite öffnen und dessen Angebote mitnehmen.
    try {
      let lf = null;
      const hl = async (r) => { if (r.url().includes(`/retailer/${slug}/leaflets`)) { try { lf = await r.json(); } catch (e) {} } };
      const kenn = name.split(' ')[0].toLowerCase();
      const ho = async (r) => {
        if (!/api\/v1\/offers(\?|$)/.test(r.url())) return;
        try { for (const o of (await r.json()).results || []) if ((o.advertisers || []).some((x) => (x.name || '').toLowerCase().includes(kenn)) && !got.has(o.id)) got.set(o.id, o); } catch (e) {}
      };
      p.on('response', hl);
      await p.goto(`https://www.marktguru.de/rp/${slug}-prospekte`, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
      p.off('response', hl);
      const jetzt = new Date().toISOString();
      const aktuell = ((lf && lf.results) || []).filter((l) => l.validTo >= jetzt && l.mainLeafletId).slice(0, 6);
      p.on('response', ho);
      const vorher = got.size; const t1 = Date.now();
      for (const l of aktuell) {
        for (let n = 1; n <= Math.min(l.pageCount || 1, 80) && Date.now() - t1 < 600e3; n++) {
          await p.goto(`https://www.marktguru.de/leaflets/${l.mainLeafletId}/page/${n}`, { waitUntil: 'networkidle', timeout: 30000 }).catch(() => {});
        }
      }
      p.off('response', ho);
      console.error(name, 'Prospekte', aktuell.length, '+', got.size - vorher);
    } catch (e) { console.error(name, 'Prospekt-Fehler', e.message); }
    for (const o of got.values()) {
      const vd = (o.validityDates || [])[0] || {};
      if (!o.validFrom) o.validFrom = vd.from;
      if (!o.validTo) o.validTo = vd.to;
      a.push({
        m: name, b: (o.brand && o.brand.name) || '', p: (o.product && o.product.name) || '', d: o.description || '',
        pr: o.price, st: o.oldPrice ? eur(o.oldPrice) : '', gp: o.referencePrice && o.unit ? `${eur(o.referencePrice)} €/${o.unit.shortName}` : '',
        v: d10(o.validFrom), bis: d10(o.validTo), img: `https://cdn.marktguru.de/api/v1/offers/${o.id}/images/default/0/small.webp`, h: '',
      });
    }
    console.error(name, got.size);
  }
  await b.close();
}

(async () => {
  const a = []; const s = [];
  await marktguru(a);
  // Norma
  try {
    for (const o of run(['norma.js'], { ALL: '1' })._alle) {
      const app = num((o.app.match(/billiger:?\s*([\d,]+)/) || [])[1]);
      const tag = (o.tag.match(/(\d\d)\.(\d\d)/) || []);
      a.push({ m: 'Norma', b: o.marke, p: o.name, d: [o.beschreibung, o.menge].filter(Boolean).join(' · '), pr: app || num(o.preis), st: o.statt,
        gp: o.grundpreis, v: tag[0] ? `${new Date().getFullYear()}-${tag[2]}-${tag[1]}` : '', bis: '', img: o.bild, h: app ? 'mit NORMA Plus App' : '' });
    }
  } catch (e) { console.error('Norma Fehler', e.message); }
  // Globus
  try {
    for (const o of run(['globus.js'], { ALL: '1' })._alle) {
      const mg = num(o.mgPreis);
      a.push({ m: 'Globus', b: '', p: o.titel, d: [o.untertitel, o.menge].filter(Boolean).join(' · '), pr: mg || num(o.preis), st: o.statt, gp: '',
        v: d10(o.von), bis: d10(o.bis), img: o.seitenbild && o.box ? `${o.seitenbild}#${Math.round(o.box.left * 1535 / o.box.basewidth)},${Math.round(o.box.top * 1535 / o.box.basewidth)},${Math.round(o.box.width * 1535 / o.box.basewidth)},${Math.round(o.box.height * 1535 / o.box.basewidth)},1535,${Math.round(o.box.baseheight * 1535 / o.box.basewidth)}` : '', h: mg ? 'mein GLOBUS' : '' });
    }
  } catch (e) { console.error('Globus Fehler', e.message); }
  // Metro AT (netto -> brutto: Getränke 20 %, sonst 10 %)
  try {
    for (const o of run(['metro_at.js']).angebote || []) {
      if (o.fehler) continue;
      const f = o.einheit === 'l' ? 1.2 : 1.1; const r = (x) => (x ? Math.round(x * f * 100) / 100 : null);
      a.push({ m: 'Metro AT', b: o.marke || '', p: o.produkt || '', d: (o.beschreibung || '').replace(/Bei den abgebildeten.*$/s, '').trim(), pr: r(o.netto),
        st: o.netto_alt ? eur(r(o.netto_alt)) : '', gp: o.grundpreis_netto ? `${eur(r(o.grundpreis_netto))} €/${o.einheit}` : '', v: o.von, bis: o.bis, img: o.bild, h: o.prospekt.replace(/^Metro \((\d+_)?|_180dpi\)$/g, '').replace(/_/g, ' ') });
    }
  } catch (e) { console.error('Metro AT Fehler', e.message); }
  // Metro DE: einzelne Angebote aus den Seitenbildern (metro_de_angebote.py)
  try {
    for (const pr of run(['metro_de.js', path.join(WORK, 'metro_de')])) {
      if (!pr.ordner) continue;
      try {
        const ang = JSON.parse(execFileSync('python3', [path.join(HERE, 'metro_de_angebote.py'), pr.ordner, pr.bild_basis, pr.typ, pr.von, pr.bis], { maxBuffer: 50e6, timeout: 1800e3 }).toString());
        for (const o of ang) {
          a.push({ m: 'Metro', b: '', p: o.produkt, d: o.details, pr: o.brutto, st: '', gp: o.einheit ? `${eur(o.brutto)} €/${o.einheit}` : '',
            v: o.von, bis: o.bis, img: o.bild, h: [o.typ, o.staffel_brutto ? `Staffel ab ${eur(o.staffel_brutto)}` : '', o.geschaetzt ? 'Preis aus netto berechnet' : ''].filter(Boolean).join(', ') });
        }
        console.error('Metro DE', pr.typ, ang.length);
      } catch (e) { console.error('Metro DE Angebote Fehler', e.message); }
    }
  } catch (e) { console.error('Metro DE Fehler', e.message); }
  // Edeka C+C: einzelne Angebote aus der PDF-Textebene (edekacc_angebote.py)
  try {
    const dir = path.join(WORK, 'edekacc');
    for (const pr of run(['edekacc.js', dir])) {
      // „30.11. - 12.12.2026“: fehlendes Jahr beim ersten Datum aus dem zweiten ergänzen
      const ds = [...String(pr.gueltig || '').matchAll(/(\d\d)\.(\d\d)\.(\d{4})?/g)];
      const jahr = (ds[1] && ds[1][3]) || (ds[0] && ds[0][3]) || String(new Date().getFullYear());
      const iso = (d, erst) => (d ? `${d[3] || (erst && ds[1] && +d[2] > +ds[1][2] ? +jahr - 1 : jahr)}-${d[2]}-${d[1]}` : '');
      const ang = JSON.parse(execFileSync('python3', [path.join(HERE, 'edekacc_angebote.py'), pr.datei, pr.titel || '', iso(ds[0], true), iso(ds[1]), pr.url], { maxBuffer: 50e6 }).toString());
      for (const o of ang) {
        a.push({ m: 'Edeka C+C', b: '', p: o.produkt, d: o.details, pr: o.brutto, st: '', gp: /^kg$/i.test(o.einheit) ? `${eur(o.brutto)} €/kg` : '',
          v: o.von, bis: o.bis, img: '', h: [o.einheit && !/^kg$/i.test(o.einheit) ? `je ${o.einheit}` : '', o.titel].filter(Boolean).join(', ') });
      }
      console.error('Edeka C+C', pr.titel, ang.length);
    }
  } catch (e) { console.error('Edeka C+C Fehler', e.message); }
  const heute = new Date().toISOString().slice(0, 10);
  const kat = { stand: new Date().toISOString(), a: a.filter((o) => o.p && (!o.bis || o.bis >= heute)), s };
  fs.writeFileSync(OUT, JSON.stringify(kat));
  const z = {}; for (const o of kat.a) z[o.m] = (z[o.m] || 0) + 1;
  console.error('Angebote', kat.a.length, JSON.stringify(z), 'Seiten', s.length, 'Größe', Math.round(fs.statSync(OUT).size / 1024), 'KB');
})();
