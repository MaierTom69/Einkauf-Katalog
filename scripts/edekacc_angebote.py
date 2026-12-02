#!/usr/bin/env python3
"""Edeka C+C: einzelne Angebote (Produkt + Bruttopreis) aus den Flugblatt-PDFs (Textebene) lesen.

Aufbau einer Kachel im PDF: Artikelnummer (7–10 Ziffern), darunter Produktname und Details (frisch, ca. 2,5 kg …),
weiter unten Einheit („kg“, „Packung“, „Stück“ …) und „brutto 18.18“ (dazu Netto- und Streichpreise ohne Kennzeichnung).
Ablauf: Wörter mit Position lesen (pdftotext -bbox), jedem „brutto“-Preis die nächste Artikelnummer links oberhalb
zuordnen, Name = Zeilen unter der Artikelnummer in dieser Spalte bis zur ersten Detailzeile.
Aufruf: python3 edekacc_angebote.py <pdf> <titel> <von YYYY-MM-DD> <bis YYYY-MM-DD> <pdf-url>  -> JSON-Liste
"""
import html, json, re, subprocess, sys

DETAIL = re.compile(r'^(frisch|gefroren|tiefgefroren|ca\.?|\d|EU|ohne|mit|Schale|rosa|Abb|je|aus|vom|in|gek|geschnitten|gegart|verschiedene|versch|Packung|Stück|Beutel|Glas|Dose|Flasche|Karton|Kiste|Netz|Becher|Eimer|Kanister|zzgl|\(|Pfand|Herkunft|Klasse|Kal\.)', re.I)
EINHEIT = re.compile(r'^(kg|Packung|Pack|Stück|Stk|Beutel|Glas|Dose|Flasche|Fl\.|Karton|Kiste|Netz|Becher|Eimer|Kanister|Liter|l|Schale|Bund|Tray|Kasten|Kiste)$', re.I)


def woerter(pdf):
    out = subprocess.run(['pdftotext', '-bbox', pdf, '-'], capture_output=True, text=True).stdout
    seiten = []
    for pg in re.findall(r'<page[^>]*>(.*?)</page>', out, re.S):
        ws = []
        for m in re.finditer(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)</word>', pg):
            t = html.unescape(m[5]).replace('ﬂ', 'fl').replace('ﬁ', 'fi').replace('ﬀ', 'ff')
            ws.append({'x': float(m[1]), 'y': float(m[2]), 'x2': float(m[3]), 'y2': float(m[4]), 't': t})
        seiten.append(ws)
    return seiten


def zeilen(ws, tol=3):
    ws = sorted(ws, key=lambda w: (round(w['y'] / tol), w['x']))
    out = []
    for w in ws:
        if out and abs(out[-1][0]['y'] - w['y']) <= tol and w['x'] - out[-1][-1]['x2'] < 25:
            if w['x'] - out[-1][-1]['x2'] < 1.5 and re.search(r'(fl|fi|ff)$', out[-1][-1]['t']):  # Ligatur-Lücke: „Rinderhackfl eisch“
                out[-1][-1] = {**out[-1][-1], 't': out[-1][-1]['t'] + w['t'], 'x2': w['x2']}
                continue
            out[-1].append(w)
        else:
            out.append([w])
    return [(' '.join(x['t'] for x in z), z[0]['x'], z[0]['y']) for z in out]


def main():
    pdf, titel, von, bis, url = sys.argv[1:6]
    erg = []
    for n, ws in enumerate(woerter(pdf), 1):
        artikel = [w for w in ws if re.fullmatch(r'\d{7,10}', w['t'])]
        for i, w in enumerate(ws):
            if not re.fullmatch(r'\(?brutto:?', w['t'], re.I) or i + 1 >= len(ws):
                continue
            m = re.fullmatch(r'(\d+)[.,](\d{2})', ws[i + 1]['t'])
            if not m:
                continue
            preis = float(f'{m[1]}.{m[2]}')
            # Artikelnummer: oberhalb, links von (bzw. knapp rechts) dem Preis, möglichst nah
            kand = [a for a in artikel if a['y'] < w['y'] and a['x'] <= w['x'] + 30 and w['y'] - a['y'] < 450]
            if not kand:
                continue
            a = min(kand, key=lambda a: (w['y'] - a['y']) + 0.6 * (w['x'] - a['x']) if a['x'] <= w['x'] + 30 else 9e9)
            rechts = min([b['x'] for b in artikel if b['x'] > a['x'] + 40 and abs(b['y'] - a['y']) < 40] + [a['x'] + 260])
            spalte = [v for v in ws if v is not a and a['x'] - 5 <= v['x'] < rechts - 5 and a['y'] + 0.5 * (a['y2'] - a['y']) < v['y'] < w['y'] - 5]
            name, details = [], []
            for text, _, _ in zeilen(spalte):
                if re.fullmatch(r'[„"“].*[“"”]', text) or EINHEIT.match(text) or re.fullmatch(r'[\d.,\s]+', text):
                    continue
                if not details and not DETAIL.match(text) and len(name) < 3:
                    name.append(text)
                else:
                    details.append(text)
            if not name:
                continue
            einh = [v['t'] for v in ws if EINHEIT.match(v['t']) and 0 < w['y'] - v['y'] < 40 and abs(v['x'] - w['x']) < 120]
            nm = re.sub(r'-\s+(?=[a-zäöüß])', '', ' '.join(name))  # Trennstrich am Zeilenende
            erg.append({'markt': 'Edeka C+C', 'titel': titel, 'von': von, 'bis': bis, 'seite': n, 'artikel': a['t'],
                        'produkt': nm, 'details': ' · '.join(details)[:160], 'brutto': preis,
                        'einheit': (einh[0] if einh else ''), 'url': f'{url}#page={n}'})
    # Dubletten (gleiche Artikelnummer + Preis) entfernen
    seen, uniq = set(), []
    for o in erg:
        k = (o['artikel'], o['brutto'])
        if k not in seen:
            seen.add(k); uniq.append(o)
    print(json.dumps(uniq, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
