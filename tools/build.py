#!/usr/bin/env python3
"""Build the website: content/ + photos/ + src/  ->  docs/

    python3 tools/build.py              public site in docs/
    python3 tools/build.py --private    local preview in preview/, includes photos/private/

Needs Python 3.10+ and Pillow 11.3+ (AVIF):  pip install --upgrade pillow

The design idea: every photo lights the page around it. The build samples the outer edge of a photo from
top to bottom and turns it into a CSS gradient, so the sky, the horizon and the ground of the photo run on
across the whole screen while the photo itself stays complete and sharp.
"""
from __future__ import annotations

import argparse
import calendar
import datetime as dt
import hashlib
import html
import json
import re
import shutil
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont, features

ROOT = Path(__file__).resolve().parent.parent
SRC, PHOTOS, CACHE = ROOT / "src", ROOT / "photos", ROOT / ".cache"
WIDTHS = (480, 900, 1440, 2048)  # never larger than the original
AVIF_QUALITY, JPEG_QUALITY, JPEG_WIDTH = 62, 82, 1200
PAPER, INK, NIGHT = "#f4f2f7", "#15172d", "#000000"
MONTHS = "Januar Februar März April Mai Juni Juli August September Oktober November Dezember".split()
esc = html.escape


# ---------------------------------------------------------------- colour

def rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def hexa(c):
    return "#" + "".join(f"{max(0, min(255, round(v))):02x}" for v in c)


def _lin(v):
    v /= 255
    return v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4


def _gam(v):
    v = max(0, min(1, v))
    return 255 * (12.92 * v if v <= .0031308 else 1.055 * v ** (1 / 2.4) - .055)


def luminance(h):
    r, g, b = map(_lin, rgb(h))
    return .2126 * r + .7152 * g + .0722 * b


def contrast(a, b):
    x, y = sorted((luminance(a), luminance(b)), reverse=True)
    return (x + .05) / (y + .05)


def to_oklab(h):
    r, g, b = map(_lin, rgb(h))
    l = (.4122214708 * r + .5363325363 * g + .0514459929 * b) ** (1 / 3)
    m = (.2119034982 * r + .6806995451 * g + .1073969566 * b) ** (1 / 3)
    s = (.0883024619 * r + .2817188376 * g + .6299787005 * b) ** (1 / 3)
    return (.2104542553 * l + .7936177850 * m - .0040720468 * s,
            1.9779984951 * l - 2.4285922050 * m + .4505937099 * s,
            .0259040371 * l + .7827717662 * m - .8086757660 * s)


def from_oklab(c):
    L, a, b = c
    l, m, s = ((L + .3963377774 * a + .2158037573 * b) ** 3, (L - .1055613458 * a - .0638541728 * b) ** 3,
               (L - .0894841775 * a - 1.2914855480 * b) ** 3)
    return hexa(map(_gam, (4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
                           -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
                           -.0041960863 * l - .7034186147 * m + 1.7076147010 * s)))


def mix(a, b, t):
    """Perceptually even mix of two colours, t = share of b."""
    x, y = to_oklab(a), to_oklab(b)
    return from_oklab([p + (q - p) * t for p, q in zip(x, y)])


def blend(*colours, steps=7):
    """Smooth gradient through several colours: a Catmull-Rom curve in OKLab, so nothing turns grey or shows a seam."""
    p = [to_oklab(c) for c in colours]
    p = [p[0], *p, p[-1]]
    out = []
    for a, b, c, d in zip(p, p[1:], p[2:], p[3:]):
        for i in range(steps):
            u = i / steps
            out.append(from_oklab([.5 * (2 * y + (z - x) * u + (2 * x - 5 * y + 4 * z - w) * u * u + (3 * y - x - 3 * z + w) * u ** 3)
                                   for x, y, z, w in zip(a, b, c, d)]))
    return "linear-gradient(" + ",".join(out + [colours[-1]]) + ")"


def silhouette(h, light=.2):
    """A near-black that keeps a trace of the colour behind it."""
    L, a, b = to_oklab(h)
    return from_oklab((light, a * .45, b * .45))


def readable(bg, *options, least=4.5):
    """First option that is readable on every colour in bg, otherwise the one with the most contrast."""
    worst = {c: min(contrast(c, b) for b in bg) for c in options}
    return next((c for c in options if worst[c] >= least), max(worst, key=worst.get))


# ---------------------------------------------------------------- photos

ROWS = 240


def edge_rows(im, side):
    """The outer edge of a photo as 240 rows: (average colour, colour of the brighter part)."""
    w, h = im.size
    share = .10
    box = {"left": (0, 0, round(w * share), h), "right": (round(w * (1 - share)), 0, w, h), "all": (0, 0, w, h)}[side]
    n = 24
    small = im.crop(box).resize((n, ROWS), Image.Resampling.BOX)
    pixels, rows = list(small.getdata()), []
    for y in range(ROWS):
        row = sorted(pixels[y * n:(y + 1) * n], key=lambda p: .21 * p[0] + .72 * p[1] + .07 * p[2])
        rows.append((average(row), average(row[round(n * .55):round(n * .9)])))
    return rows


def average(colours):
    return tuple(sum(c[k] for c in colours) / len(colours) for k in range(3))


def even_light(rows, stops, which=0):
    """Evenly spaced colours from top to bottom, close to the photo."""
    reach = max(1, ROWS // stops // 2)
    centres = [i * (ROWS - 1) / (stops - 1) for i in range(stops)]
    return [hexa(average([rows[y][which] for y in range(max(0, round(c - reach)), min(ROWS, round(c + reach) + 1))])) for c in centres]


def near_light(rows, line=0, stops=40):
    """The detailed light right beside a photo. Above the horizon it ignores leaves and branches."""
    cut = round(line * ROWS)
    return even_light([(r[1], r[1]) if y < cut else (r[0], r[0]) for y, r in enumerate(rows)], stops)


def calm_light(rows, line, top=None, bottom=None, sky=7, ground=7):
    """The same light without the streaks: wide averages above and below the horizon that never mix across it.

    Returns [(position 0..1, colour)]. The sky uses the brighter part of each row, so leaves in front of it do not count."""
    out = []
    for start, end, stops, which in ((0, line - .008, sky, 1), (line + .014, 1, ground, 0)):
        step = (end - start) / (stops - 1)
        for i in range(stops):
            c = start + step * i
            lo, hi = max(start, c - step * .8), min(end, c + step * .8)
            part = rows[round(lo * (ROWS - 1)):round(hi * (ROWS - 1)) + 1]
            out.append((c, hexa(average([r[which] for r in part]))))
    if top:
        out[0] = (0, top)
    if bottom:
        out[-1] = (1, bottom)
    return out


def at(light, lo, hi, n=8):
    """Colours of a calm light between two positions, for contrast checks."""
    found = []
    for i in range(n):
        p = lo + (hi - lo) * i / (n - 1)
        after = next((k for k, (x, _) in enumerate(light) if x >= p), len(light) - 1)
        (x0, c0), (x1, c1) = light[max(0, after - 1)], light[after]
        found.append(mix(c0, c1, 0 if x1 == x0 else max(0, min(1, (p - x0) / (x1 - x0)))))
    return found


def placed(light):
    return "linear-gradient(" + ",".join(f"{c} {p * 100:.1f}%" for p, c in light) + ")"


def gradient(colours, angle=""):
    return f"linear-gradient({angle}{',' if angle else ''}{','.join(colours)})"


def measure(im):
    left, right, whole = edge_rows(im, "left"), edge_rows(im, "right"), edge_rows(im, "all")
    band = lambda a, b, which: hexa(average([r[which] for r in whole[round(a * ROWS):round(b * ROWS)]]))
    pixels = sorted(im.resize((48, 64), Image.Resampling.BOX).getdata(), key=lambda p: .21 * p[0] + .72 * p[1] + .07 * p[2])
    return {"rowsLeft": left, "rowsRight": right, "mean": even_light(whole, 6), "left": even_light(left, 22), "right": even_light(right, 22),
            "top": band(0, .05, 1), "bottom": band(.95, 1, 0), "glow": hexa(average(pixels[-92:]))}


def export(job):
    """Write all web sizes of one photo. Cached, so an unchanged photo is not encoded again."""
    source, name, credit = job
    source = Path(source)
    key = hashlib.sha1(source.read_bytes() + repr((WIDTHS, AVIF_QUALITY, JPEG_QUALITY, JPEG_WIDTH, credit)).encode()).hexdigest()[:16]
    store = CACHE / f"{name}-{key}"
    im = Image.open(source).convert("RGB")
    w, h = im.size
    widths = sorted({min(x, w) for x in WIDTHS})
    if not (store / "done").exists():
        store.mkdir(parents=True, exist_ok=True)
        exif = Image.Exif()
        exif[0x013B], exif[0x8298] = credit, f"(c) {credit}"  # Artist, Copyright
        for x in widths:
            small = im if x == w else im.resize((x, round(h * x / w)), Image.Resampling.LANCZOS)
            small.save(store / f"{name}-{x}.avif", quality=AVIF_QUALITY, speed=5, exif=exif)
        x = min(JPEG_WIDTH, w)
        im.resize((x, round(h * x / w)), Image.Resampling.LANCZOS).save(
            store / f"{name}.jpg", quality=JPEG_QUALITY, optimize=True, progressive=True, exif=exif)
        (store / "done").touch()
    return name, str(store), {"w": w, "h": h, "widths": widths, **measure(im)}


# ---------------------------------------------------------------- html parts

class Site:
    def __init__(self, private):
        self.private = private
        self.out = ROOT / ("preview" if private else "docs")
        self.text = json.loads((ROOT / "content/site.json").read_text("utf-8"))
        self.meta = json.loads((ROOT / "content/photos.json").read_text("utf-8"))
        self.mark = json.loads((SRC / "wordmark.json").read_text())
        self.info = {}

    # photos ------------------------------------------------------

    def allowed(self, name):
        return self.private or not self.meta[name].get("private")

    def service_photo(self, s):
        return s["photo"] if self.allowed(s["photo"]) else s["fallback"]

    def used(self):
        t = self.text
        names = [t["hero"]["photo"], t["about"]["photo"], t["form"]["photo"], t["calendar"]["cover"], *t["calendar"]["months"]]
        for c in t["chapters"]:
            names += [c["lead"], *(n for n, _ in c["photos"])]
        names += [self.service_photo(s) for s in t["people"]["services"]]
        return list(dict.fromkeys(names))

    def export_photos(self):
        jobs = []
        for name in self.used():
            folder = PHOTOS / "private" if self.meta[name].get("private") else PHOTOS
            jobs.append((str(folder / f"{name}.jpg"), name, self.text["name"]))
        target = self.out / "fotos"
        target.mkdir(parents=True, exist_ok=True)
        keep = set()
        with ProcessPoolExecutor(max_workers=8) as pool:
            for name, store, info in pool.map(export, jobs):
                self.info[name] = info
                for f in Path(store).glob(f"{name}*"):
                    keep.add(f.name)
                    if not (target / f.name).exists() or (target / f.name).read_bytes() != f.read_bytes():
                        shutil.copyfile(f, target / f.name)
        for f in target.iterdir():
            if f.name not in keep:
                f.unlink()

    def picture(self, name, sizes, eager=False, alt=None):
        i = self.info[name]
        srcset = ", ".join(f"fotos/{name}-{x}.avif {x}w" for x in i["widths"])
        load = 'fetchpriority="high"' if eager else 'loading="lazy"'
        text = self.meta[name]["alt"] if alt is None else alt
        return (f'<picture><source type="image/avif" srcset="{srcset}" sizes="{sizes}">'
                f'<img src="fotos/{name}.jpg" width="{i["w"]}" height="{i["h"]}" alt="{esc(text)}" {load} decoding="async"></picture>')

    def photo_link(self, name, sizes, eager=False):
        """A photo that opens large. Works without JavaScript because it links to the image itself."""
        i, m = self.info[name], self.meta[name]
        return (f'<a class="photo" href="fotos/{name}.jpg" data-photo="{name}" data-title="{esc(m["title"])}" '
                f'style="--l:{gradient(i["left"])};--r:{gradient(i["right"])}">{self.picture(name, sizes, eager)}</a>')

    # wordmark ----------------------------------------------------

    def word(self, i):
        w, up, down = self.mark["words"][i], self.mark["ascender"] + 20, 40
        sun = f'<circle class="sun" cx="{w["sun"][0]}" cy="{w["sun"][1]}" r="190"/>' if w["sun"] else ""
        return (f'<svg viewBox="0 {-up} {w["width"]} {up + down}" aria-hidden="true" focusable="false">'
                f'<path d="{w["path"]}"/>{sun}</svg>')

    def wordmark(self):
        return self.word(0) + self.word(1)

    # sections ----------------------------------------------------

    def chapter(self, c):
        lead, i = c["lead"], self.info[c["lead"]]
        line = self.meta[lead]["line"]
        light = calm_light(i["rowsRight"], line, i["top"], i["bottom"])
        dark = silhouette(at(light, line - .1, line - .03)[0])
        bright = mix(i["glow"], "#ffffff", .5)
        c["top"], c["bottom"] = i["top"], i["bottom"]
        sky, ground = at(light, line - .24, line - .02), at(light, line + .04, line + .34)
        title = readable(sky, dark, bright, least=4)
        text = readable(ground, bright, "#ffffff", dark)
        head = readable([i["top"]], dark, bright, "#ffffff", "#000000")
        self.report += [(c["id"], "title", title, round(min(contrast(title, x) for x in sky), 2)),
                        (c["id"], "text", text, round(min(contrast(text, x) for x in ground), 2)),
                        (c["id"], "head", head, round(contrast(head, i["top"]), 2))]
        photos = []
        for name, size in c["photos"]:
            p, m = self.info[name], self.meta[name]
            ratio = p["w"] / p["h"]
            sizes = f"(min-aspect-ratio: 5/4) {size * ratio * 100:.0f}vh, {size * 1.2 * ratio * 133:.0f}vw"
            small = round(min(size, .86 / (1.174 * 1.2 * ratio)), 3)
            photos.append(f'<li style="--k:{m["line"]};--s:{size};--sm:{small};--ar:{ratio:.4f}">{self.photo_link(name, sizes)}'
                          f'<p class="cap">{esc(m["title"])}</p></li>')
        heading = " ".join(f"<span>{esc(w)}</span>" for w in c["title"])
        return f'''
<section class="chapter" id="{c["id"]}" data-bar="{light[1][1]}" style="--h:{line};--top:{i["top"]};--bottom:{i["bottom"]};--title:{title};--text:{text};--head:{head};--glow:{bright}">
  <div class="strip" data-strip>
    <div class="light" style="background-image:{placed(light)}"></div>
    <div class="chapter__text">
      <h2>{heading}</h2>
      <p>{esc(c["text"])}</p>
    </div>
    <div class="lead" style="--near:{gradient(near_light(i["rowsRight"], line))}">{self.photo_link(lead, "(min-aspect-ratio: 5/4) 75vh, 100vw")}</div>
    <ul class="hang" role="list">{"".join(photos)}</ul>
  </div>
  {self.arrows(" ".join(c["title"]))}
</section>'''

    def arrows(self, label):
        return (f'<div class="arrows"><button type="button" data-go="-1" aria-label="{esc(label)}: zurück">{ICON["left"]}</button>'
                f'<button type="button" data-go="1" aria-label="{esc(label)}: weiter">{ICON["right"]}</button></div>')

    def people(self):
        p = self.text["people"]
        cards, index = [], []
        for s in p["services"]:
            name = self.service_photo(s)
            i, m = self.info[name], self.meta[name]
            ratio = i["w"] / i["h"]
            sizes = f"(min-aspect-ratio: 5/4) {s['size'] * ratio * 62:.0f}vh, {s['size'] * ratio * 125:.0f}vw"
            line = m["eyes"]
            small = round(min(s["size"], .84 / (1.18 * ratio)), 3)
            cards.append(f'''<li id="{s["id"]}" style="--k:{line};--s:{s["size"]};--sm:{small};--ar:{ratio:.4f}">{self.photo_link(name, sizes)}
      <h3>{esc(s["title"])}</h3>
      <p>{esc(s["text"])}</p>
      <a class="more" href="#kontakt" data-topic="{esc(s.get("topic", s["title"]))}">{esc(s["title"])} anfragen</a></li>''')
            index.append(f'<li><a href="#{s["id"]}" data-card="{s["id"]}">{esc(s["title"])}</a></li>')
        return f'''
<section class="people" id="{p["id"]}" data-bar="{PAPER}">
  <div class="people__head">
    <h2>{esc(p["title"])}</h2>
    <div>
      <p>{esc(p["text"])}</p>
      <ul class="index" role="list">{"".join(index)}</ul>
    </div>
  </div>
  <div class="strip strip--people" data-strip>
    <ul class="hang" role="list">{"".join(cards)}</ul>
  </div>
  <p class="people__other">{esc(p["other"])} <a href="#kontakt" data-topic="Etwas anderes">Schreib mir</a></p>
</section>'''

    def calendar(self):
        c, year = self.text["calendar"], self.text["calendar"]["year"]
        free = holidays(year)
        size = "(min-aspect-ratio: 5/4) 52vh, 88vw"
        sheets = [f'''<li class="sheet sheet--cover" data-wall="{self.wall(c["cover"])}" data-name="Titelblatt">{self.picture(c["cover"], size)}
        <div class="days"><p class="days__month">{esc(c["title"])}</p><p class="days__year">{year}</p></div></li>''']
        for n, name in enumerate(c["months"], 1):
            first, count = calendar.monthrange(year, n)
            days = "".join(
                f'<i{" class=" + chr(34) + "free" + chr(34) if (first + d) % 7 == 6 or (n, d + 1) in free else ""}>'
                f'<b>{"MDMDFSS"[(first + d) % 7]}</b>{d + 1}</i>' for d in range(count))
            sheets.append(f'''<li class="sheet" data-wall="{self.wall(name)}" data-name="{MONTHS[n - 1]} {year}">{self.picture(name, size)}
        <div class="days"><p class="days__month">{MONTHS[n - 1]}</p><p class="days__row" aria-hidden="true">{days}</p></div></li>''')
        return f'''
<section class="year" id="{c["id"]}" data-bar="{PAPER}" style="--wall:{self.wall(c["cover"])}">
  <div class="cal" data-calendar>
    <ol class="cal__sheets" role="list">{"".join(sheets)}</ol>
  </div>
  <div class="year__text">
    <h2>{esc(c["title"])}</h2>
    <p>{esc(c["text"])}</p>
    <div class="cal__nav" hidden>
      <button type="button" data-turn="-1" aria-label="Monat zurückblättern">{ICON["left"]}</button>
      <button type="button" data-turn="1" aria-label="Monat weiterblättern">{ICON["right"]}</button>
      <p aria-live="polite" data-month>Titelblatt</p>
    </div>
    <p><a class="btn" href="#kontakt" data-topic="Kalender">{esc(c["action"])}</a></p>
    <p class="small">{esc(c["extra"])}</p>
  </div>
</section>'''

    def wall(self, name):
        """A wall tinted by the light of the photo that hangs on it."""
        mean = self.info[name]["mean"]
        return mix(PAPER, max(mean, key=lambda h: abs(to_oklab(h)[1]) + abs(to_oklab(h)[2])), .22)

    def about(self):
        a = self.text["about"]
        i = self.info[a["photo"]]
        light = calm_light([(r[0], r[0]) for r in i["rowsLeft"]], .5, i["top"], i["bottom"], sky=4, ground=4)
        a["top"], a["bottom"] = i["top"], i["bottom"]
        text = "".join(f"<p>{esc(p)}</p>" for p in a["text"])
        return f'''
<section class="about" id="{a["id"]}" data-bar="{light[1][1]}" style="--bottom:{i["bottom"]}">
  <div class="light" style="background-image:{placed(light)}"></div>
  <div class="about__photo" style="--near:{gradient(near_light(i["rowsLeft"]))}">{self.photo_link(a["photo"], "(min-aspect-ratio: 5/4) 75vh, 100vw")}</div>
  <div class="about__text"><h2>{esc(a["title"])}</h2>{text}</div>
</section>'''

    def form(self):
        f, c = self.text["form"], self.text["contact"]
        topics = "".join(f'<label><input type="radio" name="topic" value="{esc(t)}"><span>{esc(t)}</span></label>' for t in f["topics"])
        direct = f'<a href="https://www.instagram.com/{esc(c["instagram"])}/" rel="noopener">Instagram</a>'
        if c["email"]:
            direct = f'<a href="mailto:{esc(c["email"])}">{esc(c["email"])}</a> oder {direct}'
        mail = f'<button class="btn" type="submit" value="mail">Per E-Mail senden</button>' if c["email"] else ""
        insta = f'<button class="btn{" btn--line" if mail else ""}" type="submit" value="instagram">Auf Instagram schreiben</button>'
        return f'''
<section class="contact" id="{f["id"]}" data-bar="{NIGHT}">
  <div class="contact__moon">{self.picture(f["photo"], "(min-aspect-ratio: 5/4) 70vh, 100vw")}</div>
  <div class="contact__body">
    <h2>{esc(f["title"])}</h2>
    <p>{esc(f["text"])}</p>
    <form data-form data-email="{esc(c["email"])}" data-instagram="{esc(c["instagram"])}" data-name="{esc(self.text["name"].split()[0])}" hidden>
      <fieldset><legend>Worum geht es?</legend><div class="chips">{topics}</div></fieldset>
      <div class="pair">
        <label>Wann ungefähr?<input name="when" autocomplete="off"></label>
        <label>Wo?<input name="where" autocomplete="off"></label>
      </div>
      <label>Deine Nachricht<textarea name="message" rows="4"></textarea></label>
      <label>Dein Name<input name="name" autocomplete="name"></label>
      <div class="actions">{mail}{insta}</div>
      <p class="small" data-status role="status">{"" if mail else "Dein Text wird kopiert. Im Chat fügst du ihn ein."}</p>
    </form>
    <p class="contact__direct">Direkt schreiben: {direct}</p>
  </div>
</section>'''

    def hero(self):
        h = self.text["hero"]
        i = self.info[h["photo"]]
        first, second = h["actions"]
        line = self.meta[h["photo"]]["line"]
        left, right = calm_light(i["rowsLeft"], line, sky=8, ground=9), calm_light(i["rowsRight"], line, sky=8, ground=9)
        h["bottom"] = mix(left[-1][1], right[-1][1], .5)
        return f'''
<section class="hero" id="top" data-bar="{left[1][1]}" style="--h:{line}">
  <div class="hero__light" style="--l:{placed(left)};--r:{placed(right)}"></div>
  <div class="hero__photo" style="--l:{gradient(near_light(i["rowsLeft"], line))};--r:{gradient(near_light(i["rowsRight"], line))}">{self.picture(h["photo"], "(min-aspect-ratio: 5/4) max(80vh, 48vw), max(80vh, 100vw)", eager=True)}</div>
  <h1 class="hero__name"><span class="sr">{esc(self.text["name"])}, Fotografin in Freiburg</span>{self.wordmark()}</h1>
  <div class="hero__foot">
    <p>{esc(h["text"])}</p>
    <div class="actions"><a class="btn" href="{first[1]}">{esc(first[0])}</a><a class="btn btn--line" href="{second[1]}">{esc(second[0])}</a></div>
  </div>
</section>'''

    # pages -------------------------------------------------------

    def main(self):
        t = self.text
        self.report = []
        hero = self.hero()
        chapters = [self.chapter(c) for c in t["chapters"]]
        about = self.about()
        cs, hero_end = t["chapters"], t["hero"]["bottom"]
        gap = lambda *c, size="": f'<div class="blend{size}" style="background-image:{blend(*c)}" aria-hidden="true"></div>'
        body = [hero, gap(hero_end, cs[0]["top"])]
        for n, part in enumerate(chapters):
            body.append(part)
            if n + 1 < len(chapters):
                body.append(gap(cs[n]["bottom"], cs[n + 1]["top"]))
        body.append(gap(cs[-1]["bottom"], "#231d47", "#735687", "#e98f78", "#fbd8b5", PAPER, size=" blend--dawn"))
        body += [self.people(), self.calendar(), gap(PAPER, "#b9a9c4", "#5b4a6f", t["about"]["top"], size=" blend--dusk"),
                 about, gap(t["about"]["bottom"], NIGHT), self.form()]
        return self.page("index.html", t["seo"]["title"], t["seo"]["description"], "".join(body), self.structured_data())

    def structured_data(self):
        t = self.text
        data = {"@context": "https://schema.org", "@type": "ProfessionalService", "name": f'{t["name"]} Fotografie',
                "description": t["seo"]["description"], "areaServed": "Freiburg im Breisgau",
                "founder": {"@type": "Person", "name": t["name"], "jobTitle": "Fotografin"},
                "sameAs": [f'https://www.instagram.com/{t["contact"]["instagram"]}/']}
        if t["contact"]["street"] and t["contact"]["city"]:
            data["address"] = {"@type": "PostalAddress", "streetAddress": t["contact"]["street"], "addressLocality": t["contact"]["city"], "addressCountry": "DE"}
        if t["contact"]["email"]:
            data["email"] = t["contact"]["email"]
        if t["domain"]:
            data["url"], data["image"] = t["domain"] + "/", t["domain"] + "/bild/vorschau.jpg"
        return '<script type="application/ld+json">' + json.dumps(data, ensure_ascii=False).replace("</", "<\\/") + "</script>"

    def page(self, file, title, description, body, extra=""):
        t = self.text
        home = "" if file == "index.html" else "./"
        nav = "".join(f'<li><a href="{home}{href}">{esc(label)}</a></li>' for label, href in t["nav"])
        social = ""
        if t["domain"]:
            url = t["domain"] + ("/" if file == "index.html" else "/" + file)
            social = (f'<link rel="canonical" href="{url}"><meta property="og:url" content="{url}">'
                      f'<meta property="og:image" content="{t["domain"]}/bild/vorschau.jpg"><meta property="og:image:width" content="1200">'
                      f'<meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">')
        values = {
            "title": esc(title), "description": esc(description), "social": social, "extra": extra, "nav": nav, "home": home or "#top",
            "wordmark": self.wordmark(), "body": body, "name": esc(t["name"]), "year": str(dt.date.today().year), "file": file.removesuffix(".html"),
            "instagram": esc(t["contact"]["instagram"]), "css": self.stamp("style.css"), "js": self.stamp("script.js"),
            "theme": self.info[t["hero"]["photo"]]["top"] if file == "index.html" else PAPER,
            "robots": '<meta name="robots" content="noindex">' if file != "index.html" or not t["searchable"] else ""}
        page = (SRC / "page.html").read_text("utf-8")
        return re.sub(r"\{\{(\w+)\}\}", lambda m: values[m.group(1)], page)

    def stamp(self, file):
        return f"{file}?v={hashlib.sha1((SRC / file).read_bytes()).hexdigest()[:8]}"

    def legal(self, file, title):
        c, t = self.text["contact"], self.text
        todo = lambda value, label: esc(value) if value else f'<mark>[{label}]</mark>'
        values = {"name": esc(t["name"]), "street": todo(c["street"], "Straße und Hausnummer"), "city": todo(c["city"], "PLZ und Ort"),
                  "email": f'<a href="mailto:{esc(c["email"])}">{esc(c["email"])}</a>' if c["email"] else todo("", "E-Mail-Adresse"),
                  "hosting": todo(c.get("hosting"), "Hosting-Anbieter"), "phone": f'<br>Telefon: {esc(c["phone"])}' if c["phone"] else "", "instagram": esc(c["instagram"])}
        text = re.sub(r"\{\{(\w+)\}\}", lambda m: values[m.group(1)], (SRC / file).read_text("utf-8"))
        return self.page(file, f'{title} – {t["name"]}', f'{title} von {t["name"]}, Fotografin in Freiburg.', f'<div class="plain">{text}</div>')

    def social_image(self):
        """Preview picture for links in chats and social networks: the hero, 1200 x 630."""
        h = self.text["hero"]["photo"]
        im, i, line = Image.open(PHOTOS / f"{h}.jpg").convert("RGB"), self.info[h], self.meta[h]["line"]
        W, H, scale = 1200, 630, 2
        W, H = W * scale, H * scale
        ph = round(H * 1.34)
        pw, top = round(im.width * ph / im.height), round(-H * .12)
        def side(colours):
            strip = Image.new("RGB", (1, len(colours)))
            strip.putdata([rgb(x) for x in colours])
            return strip.resize((W // 2, ph), Image.Resampling.BICUBIC)
        card = Image.new("RGB", (W, H))
        for rows, x in ((i["rowsLeft"], 0), (i["rowsRight"], W // 2)):
            card.paste(side(at(calm_light(rows, line, sky=8, ground=9), 0, 1, 200)), (x, top))
        fade = Image.new("L", (pw, 1))
        fade.putdata([round(255 * min(1, x / (pw * .2), (pw - 1 - x) / (pw * .2))) for x in range(pw)])
        card.paste(im.resize((pw, ph), Image.Resampling.LANCZOS), ((W - pw) // 2, top), fade.resize((pw, ph)))
        words, em = self.mark["words"], W * .8 / (sum(w["width"] for w in self.mark["words"]) + self.mark["space"])
        base, x = top + ph * (line + .012), W * .1
        for w in words:
            draw_path(card, w["path"], x, base, em, INK)
            if w["sun"]:
                cx, cy, r = x + w["sun"][0] * em, base + w["sun"][1] * em, 190 * em
                ImageDraw.Draw(card).ellipse((cx - r, cy - r, cx + r, cy + r), fill="#ff7a5c")
            x += (w["width"] + self.mark["space"]) * em
        (self.out / "bild").mkdir(exist_ok=True)
        card.resize((1200, 630), Image.Resampling.LANCZOS).save(self.out / "bild/vorschau.jpg", quality=86, optimize=True)
        icon = Image.new("RGB", (720, 720))
        colours = even_light(i["rowsLeft"], 20, 1)[2:13]
        strip = Image.new("RGB", (1, len(colours)))
        strip.putdata([rgb(c) for c in colours])
        icon.paste(strip.resize((720, 720), Image.Resampling.BICUBIC))
        ImageDraw.Draw(icon).ellipse((220, 170, 500, 450), fill="#ff7a5c")
        icon.resize((180, 180), Image.Resampling.LANCZOS).save(self.out / "bild/apple-touch-icon.png", optimize=True)

    def write(self):
        self.out.mkdir(exist_ok=True)
        self.export_photos()
        (self.out / "schrift").mkdir(exist_ok=True)
        for f in (SRC / "fonts").iterdir():
            shutil.copyfile(f, self.out / "schrift" / f.name)
        for f in ("style.css", "script.js", "icon.svg"):
            shutil.copyfile(SRC / f, self.out / f)
        headers = (SRC / "_headers").read_text("utf-8")
        if not self.text["searchable"]:  # also covers the photos; robots.txt must keep allowing visits, or nobody reads this
            headers = headers.replace("/*\n", "/*\n  X-Robots-Tag: noindex\n", 1)
        (self.out / "_headers").write_text(headers, "utf-8")
        (self.out / "index.html").write_text(self.main(), "utf-8")
        (self.out / "impressum.html").write_text(self.legal("impressum.html", "Impressum"), "utf-8")
        (self.out / "datenschutz.html").write_text(self.legal("datenschutz.html", "Datenschutz"), "utf-8")
        lost = (SRC / "404.html").read_text("utf-8").replace("{{name}}", esc(self.text["name"]))
        (self.out / "404.html").write_text(lost.replace("{{light}}", gradient(even_light(self.info[self.text["hero"]["photo"]]["rowsLeft"], 16, 1))), "utf-8")
        (self.out / "robots.txt").write_text("User-agent: *\nAllow: /\n" + (f'Sitemap: {self.text["domain"]}/sitemap.xml\n' if self.text["domain"] else ""))
        (self.out / ".nojekyll").touch()  # GitHub Pages: serve the files as they are
        if self.text["domain"]:
            (self.out / "sitemap.xml").write_text(f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>{self.text["domain"]}/</loc></url></urlset>\n')
        self.social_image()


def draw_path(card, path, x0, y0, scale, colour):
    """Fill an SVG path (M, L, H, V, Q, Z as fontTools writes it) with Pillow, even-odd."""
    mask = Image.new("1", card.size)
    contour, contours, pos = [], [], (0, 0)
    for cmd, args in re.findall(r"([MLHVQZ])([^MLHVQZ]*)", path):
        v = [float(n) for n in re.findall(r"-?\d+(?:\.\d+)?", args)]
        if cmd == "M":
            pos = (v[0], v[1]); contour = [pos]
            v = v[2:]
            cmd = "L"
        if cmd == "L":
            for i in range(0, len(v), 2):
                pos = (v[i], v[i + 1]); contour.append(pos)
        elif cmd == "H":
            pos = (v[-1], pos[1]); contour.append(pos)
        elif cmd == "V":
            pos = (pos[0], v[-1]); contour.append(pos)
        elif cmd == "Q":
            for i in range(0, len(v), 4):
                a, b, c = pos, (v[i], v[i + 1]), (v[i + 2], v[i + 3])
                for k in range(1, 13):
                    u = k / 12
                    contour.append(tuple((1 - u) ** 2 * a[j] + 2 * u * (1 - u) * b[j] + u * u * c[j] for j in (0, 1)))
                pos = c
        elif cmd == "Z":
            contours.append(contour)
    from PIL import ImageChops
    for c in contours:
        one = Image.new("1", card.size)
        ImageDraw.Draw(one).polygon([(x0 + x * scale, y0 + y * scale) for x, y in c], fill=1)
        mask = ImageChops.logical_xor(mask, one)
    card.paste(Image.new("RGB", card.size, colour), mask=mask)


def holidays(year):
    """Public holidays in Baden-Württemberg as (month, day)."""
    a, b, c = year % 19, year // 100, year % 100
    d = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    e = (32 + 2 * (b % 4) + 2 * (c // 4) - d - c % 4) % 7
    f = d + e - 7 * ((a + 11 * d + 22 * e) // 451) + 114
    easter = dt.date(year, f // 31, f % 31 + 1)
    moving = [easter + dt.timedelta(n) for n in (-2, 1, 39, 50, 60)]
    return {(1, 1), (1, 6), (5, 1), (10, 3), (11, 1), (12, 25), (12, 26), *((x.month, x.day) for x in moving)}


ICON = {
    "left": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m6-6-6 6 6 6"/></svg>',
    "right": '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16m-6-6 6 6-6 6"/></svg>',
}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--private", action="store_true", help="build preview/ with the photos in photos/private/")
    args = ap.parse_args()
    if not features.check("avif"):
        sys.exit("Pillow has no AVIF support. Update it: pip install --upgrade pillow")
    site = Site(args.private)
    site.write()
    size = sum(f.stat().st_size for f in site.out.rglob("*") if f.is_file())
    print(f"{site.out.name}/  {len(site.info)} photos, {size / 1e6:.1f} MB")
    for name, part, colour, value in site.report:
        if value < 4.5:
            print(f"  contrast {value}: {name} {part} {colour}")
    c = site.text["contact"]
    missing = [k for k in ("email", "street", "city", "hosting") if not c.get(k)] + ([] if site.text["domain"] else ["domain"])
    if missing:
        print("  still empty in content/site.json:", ", ".join(missing))
    if not site.text["searchable"]:
        print('  hidden from search engines, set "searchable" to true in content/site.json to change that')


if __name__ == "__main__":
    main()
