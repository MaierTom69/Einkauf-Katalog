// Metro Österreich – vollständig und strukturiert über marktguru.at.
// Vorgabe des Nutzers: NUR Prospekte "Metro Profi" und "ultrafrische Wochenhits" (aktuelle UND künftige).
// Ablauf:
//   1) Prospektliste von marktguru.at/rp/metro-prospekte lesen (Prospekt-IDs aus den Titelbildern)
//   2) je Prospekt die Daten laden, die die Prospektseite selbst abruft: interner Name (z. B. "260325_Metro_Profi"),
//      Gültigkeit und die Liste ALLER Angebots-IDs (children)
//   3) für jede Angebots-ID die Angebotsseite öffnen und deren Daten übernehmen (Marke, Produkt, Preis netto, alter Preis,
//      Grundpreis, Einheit, Menge, Beschreibung, Gültigkeit, Bild)
// Preise sind NETTO → brutto: Lebensmittel +10 %, Getränke/Alkohol/Non-Food +20 %.
// Aufruf: node metro_at.js ["suchbegriff" ...]   ohne Begriffe → alle Angebote der relevanten Prospekte
const { chromium } = require('playwright');
const BASE = 'https://www.marktguru.at';
const KATEGORIEN = /profi|wochenhit|ultrafrisch/i;

async function captureJson(p, url, re) {
  let data = null;
  const h = async (r) => { if (re.test(r.url())) { try { data = await r.json(); } catch (e) {} } };
  p.on('response', h);
  await p.goto(url, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  for (let i = 0; i < 10 && !data; i++) await p.waitForTimeout(300);
  p.off('response', h);
  return data;
}

(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ locale: 'de-DE' });
  await p.goto(BASE + '/rp/metro-prospekte', { waitUntil: 'networkidle', timeout: 60000 });
  const leafIds = await p.$$eval('img', (is) => [...new Set(is.map((i) => (i.src.match(/leaflets\/(\d+)\//) || [])[1]).filter(Boolean))]);
  const today = new Date().toISOString().slice(0, 10);
  const prospekte = []; const angebote = [];
  for (const id of leafIds) {
    const d = await captureJson(p, `${BASE}/leaflets/${id}/page/0`, new RegExp(`/leaflets/${id}\\?as=mobiledetailed`));
    if (!d) continue;
    const info = { id, name: d.name, von: (d.validFrom || '').slice(0, 10), bis: (d.validTo || '').slice(0, 10) };
    info.relevant = KATEGORIEN.test(d.name || '') && info.bis >= today;
    info.kuenftig = info.von > today;
    prospekte.push(info);
    if (!info.relevant) continue;
    for (const c of d.children || []) {
      const oid = String(c.id).split('/')[1];
      const o = await captureJson(p, `${BASE}/offers/${oid}`, new RegExp(`/api/v1/offers/${oid}(\\?|$)`));
      if (!o) { angebote.push({ id: oid, prospekt: info.name, fehler: 'keine Daten' }); continue; }
      angebote.push({
        id: oid, prospekt: info.name, kuenftig: info.kuenftig, seite: c.pageIndex,
        marke: o.brand && o.brand.name, produkt: o.product && o.product.name, beschreibung: o.description,
        netto: o.price, netto_alt: o.oldPrice, grundpreis_netto: o.referencePrice, einheit: o.unit && o.unit.shortName,
        menge: o.volume, kategorie: (o.categories || []).map((k) => k.name).join(', '),
        von: info.von, bis: info.bis,
        bild: `https://cdn.marktguru.at/api/v1/offers/${oid}/images/default/0/medium.webp`,
      });
    }
  }
  const out = { prospekte, anzahl: angebote.length };
  const qs = process.argv.slice(2);
  if (!qs.length) out.angebote = angebote;
  for (const q of qs) {
    const w = q.toLowerCase().split(/\s+/);
    out[q] = angebote.filter((a) => w.every((x) => `${a.marke} ${a.produkt} ${a.beschreibung}`.toLowerCase().includes(x)));
  }
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();
