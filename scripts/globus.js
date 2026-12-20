// Globus Mühldorf (Markt-Kürzel "mue"): liest die Angebote aus dem Online-Faltblatt (strukturierte JSON-Daten).
// Aufruf: node globus.js "bananen" "milch" ...   -> JSON je Suchbegriff
//         ALL=1 node globus.js                   -> alle Artikel
// Felder: titel, menge, preis, statt, mgPreis (= Preis mit "mein GLOBUS"-Mitgliedschaft), von, bis, seite, seitenbild, box
// Produktfoto: seitenbild laden (1535 px breit) und den Bereich um das Produkt mit PIL ausschneiden (siehe ANLEITUNG.md).
const URLS = [
  'https://www.globus.de/faltblatt_online/aktuelle_woche/mue/pageitems.json',
  'https://www.globus.de/faltblatt_online/naechste_woche/mue/pageitems.json',
];
const clean = (s) => String(s || '').replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/\s+/g, ' ').trim();
(async () => {
  const arts = [];
  for (const url of URLS) {
    // curl statt fetch, weil curl den HTTPS-Proxy der Umgebung nutzt
    let d = null;
    // Wiederholen: Beim Wochenwechsel (So) ist das Faltblatt kurz nicht abrufbar.
    try { d = JSON.parse(require('child_process').execFileSync('curl', ['-sSf', '--retry', '4', '--retry-delay', '30', ...(url.includes('naechste') ? [] : ['--retry-all-errors']), '--max-time', '120', url], { maxBuffer: 50e6 }).toString()); }
    catch (e) { d = null; if (!url.includes('naechste')) console.error('Globus: Abruf fehlgeschlagen', url, String(e.stderr || e.message).trim()); }
    if (!d || !d.pages) continue;
    for (const pg of d.pages) for (const a of pg.articles || []) {
      const dsp = clean(a.dsp);
      arts.push({
        titel: clean(a.title), untertitel: clean(a.subtitle), menge: clean(a.menge),
        preis: clean(a.price), statt: (dsp.match(/statt ([\d,]+)/) || [])[1] || '', mgPreis: clean(a.mgprice),
        von: a.begin, bis: a.end, seite: pg.page, seitenbild: pg['zoom-image'],
        box: { top: +a.top, left: +a.left, width: +a.width, height: +a.height, basewidth: pg.basewidth, baseheight: pg.baseheight },
        quelle: url.includes('naechste') ? 'nächste Woche' : 'aktuell',
      });
    }
  }
  // Dubletten (gleicher Titel + Preis + Zeitraum) entfernen
  const uniq = [...new Map(arts.map((a) => [a.titel + a.preis + a.von, a])).values()];
  const out = {};
  if (process.env.ALL) out._alle = uniq;
  for (const q of process.argv.slice(2)) {
    const words = q.toLowerCase().split(/\s+/);
    out[q] = uniq.filter((a) => words.every((w) => (a.titel + ' ' + a.untertitel).toLowerCase().includes(w)));
  }
  console.log(JSON.stringify(out, null, 1));
})();
