#!/usr/bin/env python3
"""Metro DE: einzelne Angebote (Produkt + Preis) aus den Prospektseiten-Bildern erkennen.

Die Metro-Prospekte (angebot-prospekt.de, über metro_de.js geladen) sind reine Bilder. Jede Angebotskachel hat ein
gelbes Preisfeld (Staffelpreise „ab … je kg 14,99* (16,04)“) oder ein rotes „ANGEBOT“-Feld. Ablauf je Seite:
  1. Preisfelder über ihre Farbe finden (gelb bzw. rot), zusammenhängende Flächen = ein Feld
  2. Feld vergrößert per OCR lesen -> Bruttopreise (Wert in Klammern); maßgeblich ist die letzte Zeile
     (kleinste Abnahmemenge = Preis für Einzelkauf), zusätzlich günstigste Staffel
  3. Kachel = Spalte des Feldes, von der Unterkante des vorigen Feldes bis zur Unterkante dieses Feldes;
     Text links/oberhalb des Feldes per OCR -> Produktname (Zeilen vor der ersten Aufzählung) und Details
  4. Bildausschnitt der Kachel als Vorschau (URL#x,y,w,h,W,H)
Aufruf: python3 metro_de_angebote.py <ordner mit pNN.png> <bild_basis-URL> <typ> <von> <bis>  -> JSON-Liste auf stdout
"""
import json, re, subprocess, sys, tempfile
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage

PREIS = re.compile(r'(\d{1,3}[,.]\d{2})\s*\*?\s*[\(\[{]\s*(\d{1,3}[,.]\d{2})\s*[\)\]}]?')
BULLET = re.compile(r'^\s*[•·\-–‧*»>]\s*')


def ocr(img, psm=6):
    with tempfile.NamedTemporaryFile(suffix='.png') as f:
        img.save(f.name)
        return subprocess.run(['tesseract', f.name, '-', '-l', 'deu', '--psm', str(psm)], capture_output=True, text=True).stdout


def felder(im):
    a = np.asarray(im.convert('RGB')).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    gelb = (r > 200) & (g > 180) & (b < 170) & (r - b > 80)
    rot = (r > 140) & (g < 70) & (b < 80)
    out = []
    for maske, art in ((gelb, 'gelb'), (rot, 'rot')):
        m = ndimage.binary_closing(maske, structure=np.ones((9, 9)))
        lab, n = ndimage.label(m)
        for sl in ndimage.find_objects(lab):
            y0, y1, x0, x1 = sl[0].start, sl[0].stop, sl[1].start, sl[1].stop
            w, h = x1 - x0, y1 - y0
            if w < 250 or h < 60 or y0 < 250 or w > im.width * 0.6:
                continue
            fill = maske[y0:y1, x0:x1].mean()
            if fill < 0.25 or (art == 'rot' and (fill < 0.3 or w < 1.3 * h)):  # rote Fotos (Zwiebeln, Fleisch) ausschließen
                continue
            # Tabelle nach unten bis zum dunkelblauen Sockel verlängern (untere Zeilen sind blasser gelb)
            xs = slice(x0 + 10, x1 - 10)
            for yy in range(y1, min(im.height, y1 + 260)):
                row = a[yy, xs]
                if ((row[:, 2] > 90) & (row[:, 0] < 60)).mean() > 0.5:
                    y1 = yy
                    break
            out.append({'x0': x0, 'y0': y0, 'x1': x1, 'y1': y1, 'art': art})
    return out


def preis_aus_zeile(line):
    """„je kg 16,99* (18,18)“ -> (netto, brutto); fehlendes Komma im Klammerwert wird ergänzt, Plausibilität über MwSt."""
    line = re.sub(r'(?<=je)\s*[lI|](?=[,.]?\d)', '1', line)
    m = re.search(r'(\d{1,3})[,.](\d{2})\s*[*"”\'’]', line) or re.search(r'(\d{1,3})[,.](\d{2})', line)
    if not m:
        return None
    netto = float(f'{m.group(1)}.{m.group(2)}')
    rest = line[m.end():]
    k = re.search(r'\(?\s*(\d{1,3})[,.]?(\d{2})\s*\)?', rest)
    if k:
        brutto = float(f'{k.group(1)}.{k.group(2)}')
        if 1.0 <= brutto / netto <= 1.25:
            return netto, brutto, False
    return netto, round(netto * 1.07, 2), True  # Lebensmittel 7 %


def preise(im, f):
    """Preisfeld in mehreren Varianten lesen und die stimmigste nehmen (meiste per MwSt. bestätigte Zeilen)."""
    beste = ([], '')
    varianten = [(0.0, 2), (0.0, 3)] if f['art'] == 'rot' else [(0.28, 2), (0.28, 3), (0.0, 2)]
    for frac, sc in varianten:
        x0 = int(f['x0'] + (f['x1'] - f['x0']) * frac)  # 0.28 = nur Preisspalte (ohne „ab 10 kg“)
        y0 = f['y0'] + int((f['y1'] - f['y0']) * 0.35) if f['art'] == 'rot' else f['y0']  # rot: Preis unter dem „ANGEBOT“-Balken
        box = im.crop((x0, y0, f['x1'], f['y1'])).convert('L')
        box = box.point(lambda v: 0 if v < 160 else 255)
        txt = ocr(box.resize((box.width * sc, box.height * sc)))
        zeilen = []
        for line in txt.splitlines():
            p = preis_aus_zeile(line)
            if p:
                zeilen.append({'netto': p[0], 'brutto': p[1], 'geschaetzt': p[2], 'text': line.strip()})
        wert = lambda z: (sum(not x['geschaetzt'] for x in z), len(z), not (z and z[-1]['geschaetzt']))
        if wert(zeilen) > wert(beste[0]):
            beste = (zeilen, txt)
        if zeilen and all(not x['geschaetzt'] for x in zeilen):
            break
    return beste


def main():
    ordner, basis, typ, von, bis = sys.argv[1:6]
    ergebnis = []
    for png in sorted(Path(ordner).glob('p*.png')):
        n = int(png.stem[1:])
        im = Image.open(png).convert('RGB')
        W, H = im.size
        fs = felder(im)
        for f in fs:
            zeilen, roh = preise(im, f)
            if not zeilen:
                continue
            einzel = zeilen[-1]                      # letzte Zeile = Einzelkauf
            staffel = min(zeilen, key=lambda z: z['brutto'])
            mitte = (f['x0'] + f['x1']) / 2
            sx0, sx1 = (0, W // 2) if mitte < W / 2 else (W // 2, W)
            # Oberkante der Kachel: Unterkante des nächsten Preisfelds darüber in derselben Spalte
            oben = max([g['y1'] + 70 for g in fs if g is not f and g['y1'] <= f['y0'] + 5 and sx0 <= (g['x0'] + g['x1']) / 2 < sx1] + [200])
            kachel = im.crop((sx0, oben, sx1, f['y1'])).copy()
            for g in fs:  # alle Preisfelder in der Kachel weiß übermalen
                if g['y1'] > oben and g['y0'] < f['y1']:
                    kachel.paste((255, 255, 255), (max(0, g['x0'] - sx0 - 5), max(0, g['y0'] - oben - 5), g['x1'] - sx0 + 5, g['y1'] - oben + 5))
            text = ocr(kachel, psm=4)
            lines = [l.strip() for l in text.splitlines() if l.strip()]
            wort = lambda l: len(re.findall(r'[A-Za-zÄÖÜäöüß]', l)) >= 3 and len(re.findall(r'[A-Za-zÄÖÜäöüß\- ]', l)) / max(1, len(l)) > 0.75
            erste_bullet = next((i for i, l in enumerate(lines) if BULLET.match(l) and wort(BULLET.sub('', l))), len(lines))
            fremd = re.compile(r'ANGEBOT|^ab\b|^ca\.|TRACE|^PRO\b|SMART|CHEF|^NEU$|Stücke?$|-kg-|Prüfsystem|Lebensmittel\W*$|^QS\b|:$', re.I)
            titel = [l for l in lines[max(0, erste_bullet - 4):erste_bullet] if wort(l) and not fremd.search(l)]
            details = [BULLET.sub('', l) for l in lines[erste_bullet:] if wort(BULLET.sub('', l)) or re.search(r'\d.*(kg|g|l|Stück|Packung|Beutel|Karton|Eimer|Becher|Glas|Dose)', l)]
            titel = [re.sub(r'^.*(?:Lebensmittel|Prüfsystem)\W*', '', l) for l in titel]
            name = ' '.join(t for t in titel if t).replace('- ', '-').replace(' -', '-')
            name = re.sub(r'-(?=[a-zäöü])', '', name)  # Trennstrich am Zeilenende
            name = re.sub(r'[®©™!|»«>]+\d*', ' ', name)
            name = re.sub(r'^(?:(?:[A-ZÄÖÜ&][A-ZÄÖÜ&.,!]{1,}|[a-zäöü]{1,4}|\W+)\s+)+(?=[A-ZÄÖÜ][a-zäöü])', '', name)  # Logo-Reste davor
            name = re.sub(r'\s+', ' ', name).strip(' -·,')
            if not name:
                continue
            einheit = 'kg' if any(re.search(r'kg', z['text']) for z in zeilen) else ''
            ergebnis.append({
                'markt': 'Metro', 'typ': typ, 'von': von, 'bis': bis, 'seite': n,
                'produkt': name, 'details': ' · '.join(details)[:160],
                'brutto': einzel['brutto'], 'netto': einzel['netto'], 'einheit': einheit, 'geschaetzt': einzel['geschaetzt'],
                'staffel_brutto': staffel['brutto'] if staffel is not einzel else None,
                'bild': f"{basis}page_{n:03d}.webp#{sx0},{oben},{sx1 - sx0},{f['y1'] - oben},{W},{H}",
            })
    print(json.dumps(ergebnis, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
