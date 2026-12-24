#!/usr/bin/env python3
"""Build the website: content/ + photos/ + films/ + src/  ->  docs/

    python3 tools/build.py              public site in docs/
    python3 tools/build.py --private    local preview in preview/, includes photos/private/

Needs Python 3.12+ and Pillow 11.3+ (AVIF):  pip install --upgrade pillow

Every page is plain HTML that also works without JavaScript. src/site.js adds the movement on all pages,
src/journey.js the walk on the nature page. Photos can be replaced by larger ones under the same name at any
time: all positions in content/ and tools/layers.py are shares of the picture, not pixels.
"""
from __future__ import annotations

import argparse
import base64
import calendar
import datetime as dt
import hashlib
import html
import io
import json
import re
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw, features

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
import layers  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SRC, PHOTOS, FILMS, CACHE = ROOT / "src", ROOT / "photos", ROOT / "films", ROOT / ".cache"
WIDTHS = (640, 1080, 1440, 2160, 2880)  # never larger than the original
AVIF_QUALITY, LAYER_QUALITY, JPEG_QUALITY, JPEG_WIDTH = 60, 66, 82, 1200
PAPER = "#f4f2f7"
MONTHS = "Januar Februar März April Mai Juni Juli August September Oktober November Dezember".split()
# the only inline script, allowed by its hash: tells the styles that scripts run, and whether the visitor wants less movement
START = ('{let c=document.documentElement.classList,s;try{s=sessionStorage.still}catch{}c.add("js");'
         'if(s?s=="1":matchMedia("(prefers-reduced-motion:reduce)").matches)c.add("still")}')
FONT = "https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@300;400&family=Barlow:wght@400;500&display=swap"
FONTS = {"barlow-condensed-300": ("Barlow Condensed", 300), "barlow-condensed-400": ("Barlow Condensed", 400), "barlow-400": ("Barlow", 400), "barlow-500": ("Barlow", 500)}
WHITE = "#f8f7f5"  # the wall behind the three tiles
esc = html.escape


# ---------------------------------------------------------------- colour

def rgb(h):
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))


def hexa(c):
    return "#" + "".join(f"{max(0, min(255, round(v))):02x}" for v in c)


def to_oklab(h):
    r, g, b = ((v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4) for v in (c / 255 for c in rgb(h)))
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
    gam = lambda v: 255 * (12.92 * v if v <= .0031308 else 1.055 * v ** (1 / 2.4) - .055)
    return hexa(gam(max(0, min(1, v))) for v in (4.0767416621 * l - 3.3077115913 * m + .2309699292 * s,
                                                 -1.2684380046 * l + 2.6097574011 * m - .3413193965 * s,
                                                 -.0041960863 * l - .7034186147 * m + 1.7076147010 * s))


def mix(a, b, t):
    """Perceptually even mix of two colours, t = share of b."""
    return from_oklab([p + (q - p) * t for p, q in zip(to_oklab(a), to_oklab(b))])


# ---------------------------------------------------------------- photos

def widths_for(w):
    return sorted({min(x, w) for x in WIDTHS})


def tint(im):
    """The most colourful of six even bands: the light of the photo, for the wall it hangs on."""
    small = im.resize((1, 6), Image.Resampling.BOX)
    return max((hexa(small.getpixel((0, y))) for y in range(6)), key=lambda h: abs(to_oklab(h)[1]) + abs(to_oklab(h)[2]))


def signed(credit):
    exif = Image.Exif()
    exif[0x013B], exif[0x8298] = credit, f"(c) {credit}"  # Artist, Copyright
    return exif


def cache_key(*parts):
    return hashlib.sha1(b"|".join(p if isinstance(p, bytes) else repr(p).encode() for p in parts)).hexdigest()[:16]


def export(job):
    """Write all web sizes of one photo. Cached, so an unchanged photo is not encoded again."""
    source, name, credit = job
    source = Path(source)
    store = CACHE / f"{name}-{cache_key(source.read_bytes(), WIDTHS, AVIF_QUALITY, JPEG_QUALITY, JPEG_WIDTH, credit)}"
    im = Image.open(source).convert("RGB")
    w, h = im.size
    if not (store / "done").exists():
        store.mkdir(parents=True, exist_ok=True)
        for x in widths_for(w):
            small = im if x == w else im.resize((x, round(h * x / w)), Image.Resampling.LANCZOS)
            small.save(store / f"{name}-{x}.avif", quality=AVIF_QUALITY, speed=5, exif=signed(credit))
        x = min(JPEG_WIDTH, w)
        im.resize((x, round(h * x / w)), Image.Resampling.LANCZOS).save(
            store / f"{name}.jpg", quality=JPEG_QUALITY, optimize=True, progressive=True, exif=signed(credit))
        (store / "done").touch()
    return name, str(store), {"w": w, "h": h, "tint": tint(im)}


# The photos of the walk that move in layers: photo -> function that returns {layer: picture}
MOON = {"centre": (.4986, .4786), "radius": (.0601, .0824)}
LAYERS = {
    "feuerbaum": lambda im: dict(zip(("himmel", "vorn"), layers.tree(im))),
    "nebel-schwarzwald": lambda im: {"tannen": layers.firs(im)},
    "mondaufgang": lambda im: dict(zip(("himmel", "mond", "berg"), layers.moon(im, **MOON))),
    "gluehwuermchen": lambda im: dict(zip(("nacht", "spur"), layers.firefly(im))),
}


def export_layers(job):
    source, name, credit = job
    source = Path(source)
    store = CACHE / f"{name}-ebenen-{cache_key(source.read_bytes(), (ROOT / 'tools/layers.py').read_bytes(), WIDTHS, LAYER_QUALITY, MOON, credit)}"
    if not (store / "done").exists():
        store.mkdir(parents=True, exist_ok=True)
        im = Image.open(source).convert("RGB")
        sizes = {}
        for part, layer in LAYERS[name](im).items():
            sizes[part] = layer.size
            for x in widths_for(im.width)[-2:]:
                small = layer if x == im.width else layer.resize((round(layer.width * x / im.width), round(layer.height * x / im.width)), Image.Resampling.LANCZOS)
                small.save(store / f"{name}-{part}-{x}.avif", quality=LAYER_QUALITY, speed=5, exif=signed(credit))
        (store / "done").write_text(json.dumps(sizes))
    return name, str(store), json.loads((store / "done").read_text())


# ---------------------------------------------------------------- the pages

class Site:
    def __init__(self, private):
        self.private = private
        self.out = ROOT / ("preview" if private else "docs")
        read = lambda f: json.loads((ROOT / "content" / f).read_text("utf-8"))
        self.text, self.meta, self.walk = read("site.json"), read("photos.json"), read("walk.json")
        self.info, self.parts, self.written, self.warnings = {}, {}, set(), []
        self.own_font = [f for f in (SRC / "fonts" / f"{n}.woff2" for n in FONTS) if f.exists()]

    # files -------------------------------------------------------

    def put(self, path, data):
        """Write one file of the site, only if it changed."""
        target = self.out / path
        target.parent.mkdir(parents=True, exist_ok=True)
        data = data.encode() if isinstance(data, str) else data
        if not target.exists() or target.read_bytes() != data:
            target.write_bytes(data)
        self.written.add(target)

    def allowed(self, item):
        return self.private or not self.meta.get(item.get("photo"), {}).get("private")

    def used(self):
        t = self.text
        names = [n for s in t["start"]["slides"] for n in s.values()] + [x["photo"] for x in t["work"]["tiles"]] + [t["form"]["photo"], t["lost"]["photo"]]
        for part in (t["shootings"], t["portraits"], t["events"]):
            names += [x["photo"] for x in part["wall"] if "photo" in x and self.allowed(x)]
        names += [t["portraits"]["open"], *t["portraits"]["fire"], t["events"]["open"], *t["events"]["dance"]]
        for p in t["shop"]["products"]:
            names += [p["cover"], *p["months"]] if p["type"] == "calendar" else p["photos"]
        return list(dict.fromkeys(names + self.walk["photos"]))

    def export_photos(self):
        path = lambda n: str((PHOTOS / "private" if self.meta[n].get("private") else PHOTOS) / f"{n}.jpg")
        credit = self.text["name"]
        with ProcessPoolExecutor(max_workers=8) as pool:
            photos = pool.map(export, [(path(n), n, credit) for n in self.used()])
            parts = pool.map(export_layers, [(path(n), n, credit) for n in LAYERS])
            for found, results in ((self.info, photos), (self.parts, parts)):
                for name, store, info in results:
                    found[name] = info
                    for f in Path(store).glob(f"{name}*"):
                        self.put(f"fotos/{f.name}", f.read_bytes())

    def asset(self, name, part=None):
        """What a script needs to choose the size of a photo by itself: width, height, files with their weight."""
        i = self.info[name]
        w, h = self.parts[name][part] if part else (i["w"], i["h"])
        stem, sizes = (f"{name}-{part}", widths_for(i["w"])[-2:]) if part else (name, widths_for(i["w"]))
        files = [[x, f"fotos/{stem}-{x}.avif", (self.out / f"fotos/{stem}-{x}.avif").stat().st_size] for x in sizes]
        return {"w": w, "h": h, "files": files} | ({} if part else {"jpg": f"fotos/{name}.jpg"})

    # small parts -------------------------------------------------

    def focus(self, wide, tall=None):
        """The point of a photo that stays in view: --fx/--fy on wide screens, --tx/--ty on tall ones."""
        a = self.meta[wide].get("focus", [.5, .5])
        m = self.meta[tall or wide]
        b = m.get("tall", m.get("focus", [.5, .5]))
        return f"--fx:{a[0] * 100:g}%;--fy:{a[1] * 100:g}%;--tx:{b[0] * 100:g}%;--ty:{b[1] * 100:g}%"

    def picture(self, name, sizes, eager=False, alt=None):
        i = self.info[name]
        srcset = ", ".join(f"fotos/{name}-{x}.avif {x}w" for x in widths_for(i["w"]))
        load = 'fetchpriority="high"' if eager else 'loading="lazy"'
        text = self.meta[name]["alt"] if alt is None else alt
        return (f'<picture><source type="image/avif" srcset="{srcset}" sizes="{sizes}">'
                f'<img src="fotos/{name}.jpg" width="{i["w"]}" height="{i["h"]}" alt="{esc(text)}" {load} decoding="async"></picture>')

    def cover(self, name, wide, tall):
        """The sizes attribute for a photo that covers a frame. Frames are ((width, height) on wide, (width, height) on tall screens) in vw or vh."""
        ratio = self.info[name]["w"] / self.info[name]["h"]

        def need(box):
            number, unit = re.fullmatch(r"([\d.]+)(\D+)", box[1]).groups()
            return f"max({box[0]}, {float(number) * ratio * 1.16:.0f}{unit})"
        return f"(min-aspect-ratio: 1/1) {need(wide)}, {need(tall)}"

    PLACES = {  # size of every frame on wide and on tall screens, only used to choose the file
        "left": (("48vw", "60vw"), ("92vw", "115vw")), "right": (("38vw", "50vw"), ("74vw", "98vw")), "small": (("31vw", "41vw"), ("60vw", "80vw")),
        "tall": (("31vw", "55vw"), ("68vw", "120vw")), "full": (("100vw", "100vh"), ("100vw", "125vw")), "wide": (("75vw", "50vw"), ("100vw", "67vw")), "shift": (("63vw", "42vw"), ("100vw", "67vw")),
        }

    def frame(self, item):
        if "film" in item:
            return f'<figure class="frame at-{item["place"]}">{self.film(item["film"])}</figure>'
        name, place = item["photo"], item["place"]
        return (f'<figure class="frame at-{place}" data-move style="{self.focus(name)}">'
                f'{self.picture(name, self.cover(name, *self.PLACES[place]))}</figure>')

    def film(self, name):
        note = json.loads((FILMS / "films.json").read_text("utf-8"))[name]
        for end in ("mp4", "jpg"):
            self.put(f"film/{name}.{end}", (FILMS / f"{name}.{end}").read_bytes())
        return (f'<video data-film src="film/{name}.mp4" poster="film/{name}.jpg" width="{note["size"][0]}" height="{note["size"][1]}" '
                f'muted loop playsinline preload="none" disablepictureinpicture aria-label="{esc(note["alt"])}"></video>')

    def story(self, keys, place):
        """Quotes in one box. They give way to each other like a story on Instagram: one bar for each, tap for the next."""
        cards = []
        for key in keys:
            q = self.text["quotes"][key]
            if q.get("placeholder"):
                self.warnings.append(f'quote "{key}" is invented and marked as a placeholder')
            cards.append(f'<blockquote class="quote"><p>„{esc(q["text"])}“</p><footer>{esc(q["from"])}</footer></blockquote>')
        return (f'<section class="story at-{place}" data-story aria-label="Stimmen"><p class="story__bars" aria-hidden="true">{"<i></i>" * len(keys)}</p>'
                f'<div class="story__cards">{"".join(cards)}</div><button type="button" data-step="-1" aria-label="Voriges Zitat"></button><button type="button" data-step="1" aria-label="Nächstes Zitat"></button></section>')

    def wall(self, items):
        out = []
        for item in items:
            if "quotes" in item:
                out.append(self.story(item["quotes"], item["place"]))
            elif self.allowed(item):
                out.append(self.frame(item))
        return f'<div class="wall">{"".join(out)}</div>' if out else ""

    def chat(self):
        return f'https://ig.me/m/{esc(self.text["contact"]["instagram"])}'

    def ask(self, label, message="", cls="pill"):
        """Opens the contact panel. Without JavaScript it is a link to the chat."""
        extra = f' data-message="{esc(message)}"' if message else ""
        return f'<a{f" class={chr(34)}{cls}{chr(34)}" if cls else ""} href="{self.chat()}" rel="noopener" data-contact{extra}>{esc(label)}</a>'

    # both are on one page, but the law wants each of them to be easy to find from everywhere
    LEGAL = ('<a href="impressum.html">Impressum</a>', '<a href="impressum.html#datenschutz">Datenschutz</a>')

    def first(self, wide, tall=None):
        """The first photo of a page: loaded by src/site.js with a progress bar, by the browser itself without JavaScript."""
        tall = tall or wide
        data = json.dumps({"wide": self.asset(wide) | {"alt": self.meta[wide]["alt"]}, "tall": self.asset(tall) | {"alt": self.meta[tall]["alt"]}},
                          separators=(",", ":"), ensure_ascii=False)
        return f'data-photo="{esc(data)}" style="{self.focus(wide, tall)}"'

    # home --------------------------------------------------------

    def home(self):
        t = self.text
        slides = []
        for n, s in enumerate(t["start"]["slides"]):
            plain = f'<noscript>{self.picture(s["wide"], "100vw", eager=True)}</noscript>' if n == 0 else ""
            slides.append(f'<div class="slide" {self.first(s["wide"], s.get("tall"))}>{plain}</div>')
        links = "".join(f'<li><a href="{href}">{esc(label)}</a></li>' for label, href in t["start"]["links"])
        tiles = "".join(
            f'<li><a class="tile" href="{x["page"]}.html"><span class="frame" data-move style="{self.focus(x["photo"])}">'
            f'{self.picture(x["photo"], self.cover(x["photo"], ("31vw", "74vh"), ("92vw", "27vh")), alt="")}</span>'
            f'<span class="tile__name">{esc(x["title"])}</span></a></li>' for x in t["work"]["tiles"])
        s = t["shootings"]
        # The three words lie on the start photo, stop at the top of the screen and become the heading of the part below them, see src/site.js.
        # The headings in the sections are for screen readers, and for everybody when nothing moves.
        body = f'''
<section class="hero" id="start" data-hero>
  <div class="hero__slides">{"".join(slides)}</div>
  <h1 class="sr">{esc(t["name"])}, {esc(t["role"])}</h1>
</section>
<nav class="words" aria-label="Bereiche" data-words><ul role="list">{links}</ul></nav>
<section class="work" id="fotos" data-ground="{WHITE}" style="--wall:{WHITE}">
  <h2>{esc(t["work"]["title"])}</h2>
  <ul class="tiles" role="list">{tiles}</ul>
</section>
<section class="shootings" id="shootings" data-ground="#000000">
  <header class="head"><h2>{esc(s["title"])}</h2><p>{esc(s["text"])}</p></header>
  {self.wall(s["wall"])}
  <p class="stay">{self.ask(s["action"])}</p>
</section>{self.shop()}'''
        return self.page("index.html", t["seo"]["title"], t["seo"]["description"], body, extra=self.structured_data(), load=True)

    # shop --------------------------------------------------------

    def shop(self):
        s = self.text["shop"]
        makers = {"calendar": self.calendar, "cards": self.cards}
        items, parts = s["products"], []
        for p in items:
            parts.append(f'''
    <article class="product product--{p["type"]}" id="{p["id"]}">
      <div class="product__show">{makers[p["type"]](p)}</div>
      <div class="product__text"><h3>{esc(p["title"])}</h3><p>{esc(p["text"])}</p><p>{self.ask(p["action"], p["message"], "pill pill--dark")}</p></div>
    </article>''')
        go = "".join(f'<button class="go" type="button" data-go="{n}">{ICON["left"]}<span>{esc(p["short"])}</span>{ICON["right"]}</button>' for n, p in enumerate(items))
        wall = self.wall_colour(items[0]["cover"])
        return f'''
<section class="shop" id="shop" data-shop data-ground="{wall}" style="--wall:{wall}">
  <h2>{esc(s["title"])}</h2>
  <div class="shelf" data-shelf>{"".join(parts)}</div>
  <p class="turn">{go}</p>
</section>'''

    def wall_colour(self, name):
        """A light wall, tinted by the photo that hangs on it."""
        return mix(PAPER, self.info[name]["tint"], .2)

    def calendar(self, p):
        year, free = p["year"], holidays(p["year"])
        size = "(min-aspect-ratio: 1/1) 58vh, 80vw"
        sheets = [f'''<li class="sheet sheet--cover" data-wall="{self.wall_colour(p["cover"])}" style="{self.focus(p["cover"])}">{self.picture(p["cover"], size)}
          <p class="sheet__title">{esc(p["place"])}<br>{year}</p><p class="sheet__by">{esc(self.text["name"])}</p></li>''']
        for n, name in enumerate(p["months"], 1):
            first, count = calendar.monthrange(year, n)
            days = []
            for d in range(count):
                cls = ' class="free"' if (first + d) % 7 == 6 or (n, d + 1) in free else ""
                days.append(f'<i{cls}{f" style={chr(34)}grid-column:{first + 1}{chr(34)}" if d == 0 else ""}>{d + 1}</i>')
            feasts = " | ".join(f"{d} {label}" for (m, d), label in sorted(free.items()) if m == n)
            sheets.append(f'''<li class="sheet" data-wall="{self.wall_colour(name)}" style="{self.focus(name)}">{self.picture(name, size)}
          <div class="sheet__foot"><p class="sheet__month">{MONTHS[n - 1]}</p><p class="sheet__year">{year}</p><p class="sheet__feasts">{esc(feasts)}</p><p class="sheet__days" aria-hidden="true">{"".join(days)}</p></div></li>''')
        return f'<div class="cal" data-calendar><ol class="cal__sheets" role="list">{"".join(sheets)}</ol>{WIRE}</div>'

    def cards(self, p):
        cards = []
        for name in p["photos"]:
            tall = self.info[name]["h"] > self.info[name]["w"]
            cards.append(f'''<li class="card{" card--tall" if tall else ""}" style="{self.focus(name)}"><div class="card__turn"><div class="card__front">{self.picture(name, "(min-aspect-ratio: 1/1) 40vh, 60vw")}</div>
          <div class="card__back" aria-hidden="true"><i></i><b></b><b></b><b></b><small>{esc(self.text["name"])}</small></div></div></li>''')
        return f'<div class="line"><ol class="cards" data-cards role="list">{"".join(cards)}</ol></div>'

    # work pages --------------------------------------------------

    def end(self, action=True):
        """The end of a work page: the button for a shooting and the way back."""
        ask = self.ask(self.text["shootings"]["action"]) if action else ""
        return f'<footer class="end">{ask}<a class="end__back" href="./#fotos" data-back>{ICON["left"]}<span>Zurück</span></a><p class="tiny">{" ".join(self.LEGAL)}</p></footer>'

    def opening(self, name, title, cls=""):
        return f'''
<section class="through{cls}" data-through>
  <div class="through__stage"><div class="through__photo" {self.first(name)}><noscript>{self.picture(name, "100vw", eager=True)}</noscript></div><h1>{esc(title)}</h1></div>
</section>'''

    def portraits(self):
        p = self.text["portraits"]
        column = lambda names, way: f'<div class="column" data-column="{way}">' + "".join(
            f'<figure>{self.picture(n, "(min-aspect-ratio: 1/1) 38vw, 90vw")}</figure>' for n in names) + "</div>"
        body = f'''{self.opening(p["open"], p["title"])}
<section class="columns" data-columns>{column(p["fire"][0::2], "up")}{column(p["fire"][1::2], "down")}</section>
{self.wall(p["wall"])}
{self.end()}'''
        return self.page("portraets.html", f'{p["title"]} – {self.text["name"]}', p["description"], body, back=True, load=True)

    def events(self):
        p = self.text["events"]
        dance = "".join(f'<figure>{self.picture(n, "(min-aspect-ratio: 1/1) 75vh, 100vw")}</figure>' for n in p["dance"])
        body = f'''{self.opening(p["open"], p["title"], " through--still")}
<section class="dance" data-dance><div class="dance__stage"><div class="dance__line">{dance}</div></div></section>
{self.wall(p["wall"])}
{self.end()}'''
        return self.page("events.html", f'{p["title"]} – {self.text["name"]}', p["description"], body, back=True, load=True)

    def nature(self):
        w, folder = self.walk, self.walk["frames"]
        frames = sorted((PHOTOS / folder).glob("*.webp"))
        for f in frames:
            self.put(f"film/{folder}/{f.name}", f.read_bytes())
        size = Image.open(frames[0]).size
        seeds = io.BytesIO()
        layers.tufts(frames).save(seeds, "WEBP", quality=80, method=6)
        self.put(f"film/{folder}/fliegend.webp", seeds.getvalue())
        data = {"photos": {n: self.asset(n) | {"alt": self.meta[n]["alt"]} for n in w["photos"]}, "parts": {n: {part: self.asset(n, part) for part in parts} for n, parts in self.parts.items()},
                "moon": MOON, "trail": w["trail"], "frames": {"w": size[0], "h": size[1], "alt": self.meta[folder]["alt"], "seeds": f"film/{folder}/fliegend.webp", "files": [f"film/{folder}/{f.name}" for f in frames]}}
        plain = [f'<figure>{self.picture(n, "100vw")}</figure>' for n in w["photos"]]
        plain.insert(3, f'<figure><img src="film/{folder}/{frames[0].name}" width="{size[0]}" height="{size[1]}" alt="{esc(self.meta[folder]["alt"])}" loading="lazy"></figure>')
        body = f'''
<h1 class="sr">{esc(w["title"])}</h1>
<section class="walk" data-walk></section>
<div class="walk-plain">{"".join(plain)}</div>
<script type="application/json" id="walk">{json.dumps(data, separators=(",", ":"))}</script>
{self.end(False)}'''
        return self.page("natur.html", f'{w["title"]} – {self.text["name"]}', w["description"], body, back=True, load=True, scripts=("journey.js",))

    # frame of every page -----------------------------------------

    def contact(self):
        f, c = self.text["form"], self.text["contact"]
        left, top, width = f["crop"]  # the part of the photo that is shown, 4:5
        tall = self.info[f["photo"]]["h"] / self.info[f["photo"]]["w"]
        crop = f"--w:{100 / width:.1f}%;--x:{-100 * left / width:.1f}%;--y:{-100 * top * tall / width:.1f}%"
        return f'''
<dialog class="contact" id="kontakt" aria-labelledby="kontakt-titel" data-email="{esc(c["email"])}" data-endpoint="{esc(c["endpoint"])}">
  <button class="close" type="button" data-close aria-label="Schließen">{ICON["close"]}</button>
  <div class="contact__body">
    <h2 id="kontakt-titel" tabindex="-1">{esc(f["title"])}</h2>
    <p><a class="pill pill--dark" href="{self.chat()}" target="_blank" rel="noopener">{esc(f["chat"])}</a></p>
    <form novalidate>
      <label><span>{esc(f["message"])}</span><textarea name="message" rows="5" required></textarea></label>
      <label><span>{esc(f["mail"])}</span><input name="mail" type="email" autocomplete="email" inputmode="email" required></label>
      <input class="trap" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
      <button class="pill pill--line" type="submit">{esc(f["send"])}</button>
      <p class="contact__status" role="status"></p>
    </form>
    <div class="contact__who"><div class="face" style="{crop}">{self.picture(f["photo"], "18rem")}</div><p>{esc(f["text"])}</p></div>
  </div>
</dialog>'''

    def menu(self):
        t = self.text
        work = "".join(f'<li><a href="{x["page"]}.html">{esc(x["title"])}</a></li>' for x in t["work"]["tiles"])
        return f'''
<dialog class="menu" id="menu" aria-label="Menü">
  <button class="close" type="button" data-close aria-label="Menü schließen">{ICON["close"]}</button>
  <ul role="list" class="menu__main">{work}<li class="menu__gap"><a href="./#shootings">Shootings</a></li><li><a href="./#shop">Shop</a></li><li>{self.ask("Kontakt", cls="")}</li></ul>
  <ul role="list" class="menu__small"><li><a href="https://www.instagram.com/{esc(t["contact"]["instagram"])}/" rel="noopener">Instagram</a></li>{"".join(f"<li>{a}</li>" for a in self.LEGAL)}</ul>
</dialog>'''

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

    def page(self, file, title, description, body, extra="", back=False, load=False, scripts=()):
        t, c = self.text, self.text["contact"]
        social = ""
        if t["domain"]:
            url = t["domain"] + ("/" if file == "index.html" else "/" + file.removesuffix(".html"))
            social = (f'<link rel="canonical" href="{url}"><meta property="og:url" content="{url}">'
                      f'<meta property="og:image" content="{t["domain"]}/bild/vorschau.jpg"><meta property="og:image:width" content="1200">'
                      f'<meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">')
        remote = self.private and not self.own_font  # only the local preview may ask Google for the font, the public site never does
        font = f'<link rel="stylesheet" href="{esc(FONT)}">' if remote else "".join(
            f'<link rel="preload" href="schrift/{f.name}" as="font" type="font/woff2" crossorigin>' for f in self.own_font[:3])
        policy = {"default-src": "'self'", "script-src": f"'self' 'sha256-{base64.b64encode(hashlib.sha256(START.encode()).digest()).decode()}'",
                  "style-src": "'self' 'unsafe-inline'" + (" https://fonts.googleapis.com" if remote else ""),
                  "font-src": "'self'" + (" https://fonts.gstatic.com" if remote else ""), "img-src": "'self' data: blob:",
                  "connect-src": " ".join(["'self'", *re.findall(r"https://[^/]+", c["endpoint"])]), "base-uri": "'self'", "form-action": "'self'"}
        if back:
            top = f'<a class="back" href="./#fotos" data-back>{ICON["left"]}<span>Zurück</span></a>'
            foot = ""
        else:
            top = (f'<a class="logo" href="./"><b>{esc(t["name"])}</b></a>'
                   f'<button class="burger" type="button" data-menu aria-label="Menü" aria-haspopup="dialog">{ICON["menu"]}</button>')
            foot = (f'<footer class="foot"><p>© {dt.date.today().year} {esc(t["name"])}</p><ul role="list"><li><a href="https://www.instagram.com/{esc(c["instagram"])}/" rel="noopener">Instagram</a></li>'
                    f'{"".join(f"<li>{a}</li>" for a in self.LEGAL)}</ul></footer>')
        values = {
            "title": esc(title), "description": esc(description), "social": social, "extra": extra, "start": START, "font": font, "name": esc(t["name"]),
            "policy": "; ".join(f"{k} {v}" for k, v in policy.items()), "file": file.removesuffix(".html"),
            "load": '<div class="load" aria-hidden="true"><i></i></div>' if load else "", "top": top, "body": body, "foot": foot,
            "menu": "" if back else self.menu(), "contact": "" if file == "natur.html" else self.contact(), "css": self.stamp("style.css"),
            # the page waits for site.js before it appears: Chrome only fades from page to page when the script was there first
            "js": f'<script src="{self.stamp("site.js")}" defer blocking="render"></script>' + "".join(f'<script src="{self.stamp(s)}" defer></script>' for s in scripts),
            "robots": '<meta name="robots" content="noindex">' if file == "impressum.html" or not t["searchable"] else ""}
        return re.sub(r"\{\{(\w+)\}\}", lambda m: values[m.group(1)], (SRC / "page.html").read_text("utf-8"))

    def css(self):
        faces = "".join(f'@font-face {{ font-family: "{FONTS[f.stem][0]}"; font-weight: {FONTS[f.stem][1]}; font-display: swap; '
                        f'src: url(schrift/{f.name}) format("woff2"); }}\n' for f in self.own_font)
        return faces + (SRC / "style.css").read_text("utf-8")

    def stamp(self, file):
        text = self.css() if file == "style.css" else (SRC / file).read_text("utf-8")
        return f"{file}?v={hashlib.sha1(text.encode()).hexdigest()[:8]}"

    def legal(self):
        c, t = self.text["contact"], self.text
        todo = lambda value, label: esc(value) if value else f"<mark>[{label}]</mark>"
        if c["endpoint"]:
            form = "Was du in das Formular schreibst, geht verschlüsselt als E-Mail an Franziska. Auf dieser Website wird es nicht gespeichert."
            self.warnings.append(f'the form sends to {c["endpoint"]}: if that is not this website itself, name the service in src/impressum.html')
        elif c["email"]:
            form = "Das Formular sendet nichts an diese Website. Dein Text wird nur in deinem Browser zusammengesetzt und an dein Mailprogramm übergeben."
        else:
            form = "Das Formular ist noch nicht angeschlossen: Was du hineinschreibst, bleibt in deinem Browser."
        values = {"name": esc(t["name"]), "street": todo(c["street"], "Straße und Hausnummer"), "city": todo(c["city"], "PLZ und Ort"),
                  "email": f'<a href="mailto:{esc(c["email"])}">{esc(c["email"])}</a>' if c["email"] else todo("", "E-Mail-Adresse"),
                  "form": form, "hosting": todo(c["hosting"], "Hosting-Anbieter"), "transfer": esc(c["transfer"]), "phone": f'<br>Telefon: {esc(c["phone"])}' if c["phone"] else "", "instagram": esc(c["instagram"])}
        text = re.sub(r"\{\{(\w+)\}\}", lambda m: values[m.group(1)], (SRC / "impressum.html").read_text("utf-8"))
        return self.page("impressum.html", f'Impressum & Datenschutz – {t["name"]}', f'Impressum und Datenschutz von {t["name"]}, Fotografin in Freiburg.', f'<div class="plain">{text}</div>')

    def pictures(self):
        """Preview picture for links in chats (1200 x 630) and the icon for the home screen of a phone."""
        name = self.text["start"]["slides"][0]["wide"]
        im = Image.open(PHOTOS / f"{name}.jpg").convert("RGB")
        fx, fy = self.meta[name].get("focus", [.5, .5])
        w = min(im.width, round(im.height * 1200 / 630))
        h = round(w * 630 / 1200)
        x, y = round((im.width - w) * fx), round((im.height - h) * fy)
        store = CACHE / "bild"
        store.mkdir(parents=True, exist_ok=True)
        im.crop((x, y, x + w, y + h)).resize((1200, 630), Image.Resampling.LANCZOS).save(store / "vorschau.jpg", quality=86, optimize=True)
        sky = Image.open(PHOTOS / "nebel-abendrot.jpg").convert("RGB")
        icon = sky.crop((0, 200, sky.width, 200 + sky.width)).resize((1, 24), Image.Resampling.BOX).resize((720, 720), Image.Resampling.BICUBIC)
        ImageDraw.Draw(icon).ellipse((220, 190, 500, 470), fill="#fff4e2")
        icon.resize((180, 180), Image.Resampling.LANCZOS).save(store / "apple-touch-icon.png", optimize=True)
        for f in ("vorschau.jpg", "apple-touch-icon.png"):
            self.put(f"bild/{f}", (store / f).read_bytes())

    def write(self):
        t = self.text
        self.out.mkdir(exist_ok=True)
        self.export_photos()
        for f in (*self.own_font, *(SRC / "fonts").glob("OFL*.txt")):
            self.put(f"schrift/{f.name}", f.read_bytes())
        self.put("style.css", self.css())
        for f in ("site.js", "journey.js", "icon.svg"):
            self.put(f, (SRC / f).read_bytes())
        headers = (SRC / "_headers").read_text("utf-8")
        if not t["searchable"]:  # also covers the photos; robots.txt must keep allowing visits, or nobody reads this
            headers = headers.replace("/*\n", "/*\n  X-Robots-Tag: noindex\n", 1)
        self.put("_headers", headers)
        for file, make in (("index.html", self.home), ("natur.html", self.nature), ("portraets.html", self.portraits), ("events.html", self.events), ("impressum.html", self.legal)):
            self.put(file, make())
        lost = (SRC / "404.html").read_text("utf-8")
        for key, value in {"name": esc(t["name"]), "photo": t["lost"]["photo"], "css": self.stamp("style.css")}.items():
            lost = lost.replace("{{" + key + "}}", value)
        self.put("404.html", lost)
        self.put("robots.txt", "User-agent: *\nAllow: /\n" + (f'Sitemap: {t["domain"]}/sitemap.xml\n' if t["domain"] else ""))
        self.put(".nojekyll", "")  # GitHub Pages: serve the files as they are
        if t["domain"]:
            urls = "".join(f'<url><loc>{t["domain"]}/{p}</loc></url>' for p in ("", "natur", "portraets", "events"))
            self.put("sitemap.xml", f'<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">{urls}</urlset>\n')
        self.pictures()
        # files of an earlier build stay where they are; they are only listed, see main()
        self.old = sorted(f for f in self.out.rglob("*") if f.is_file() and f not in self.written and f.name != ".DS_Store")


def holidays(year):
    """Public holidays in Baden-Württemberg: {(month, day): name}."""
    a, b, c = year % 19, year // 100, year % 100
    d = (19 * a + b - b // 4 - (b - (b + 8) // 25 + 1) // 3 + 15) % 30
    e = (32 + 2 * (b % 4) + 2 * (c // 4) - d - c % 4) % 7
    f = d + e - 7 * ((a + 11 * d + 22 * e) // 451) + 114
    easter = dt.date(year, f // 31, f % 31 + 1)
    days = {(1, 1): "Neujahr", (1, 6): "Heilige Drei Könige", (5, 1): "Tag der Arbeit", (10, 3): "Tag der Deutschen Einheit",
            (11, 1): "Allerheiligen", (12, 25): "1. Weihnachtstag", (12, 26): "2. Weihnachtstag"}
    for n, name in ((-2, "Karfreitag"), (1, "Ostermontag"), (39, "Christi Himmelfahrt"), (50, "Pfingstmontag"), (60, "Fronleichnam")):
        x = easter + dt.timedelta(n)
        days[x.month, x.day] = name
    return days


def icon(path, box="0 0 24 24"):
    return f'<svg viewBox="{box}" aria-hidden="true" focusable="false"><path d="{path}"/></svg>'


ICON = {"left": icon("M21 12H3m7-7-7 7 7 7"), "right": icon("M3 12h18m-7-7 7 7-7 7"), "close": icon("m5 5 14 14M19 5 5 19"), "menu": icon("M1 4h30M1 12h30M1 20h30", "0 0 32 24")}

# The wire binding of the calendar: double loops and the hanger in the middle
WIRE = '''<svg class="wire" viewBox="0 0 600 40" aria-hidden="true" focusable="false"><defs><pattern id="loop" width="15" height="40" patternUnits="userSpaceOnUse"><ellipse cx="7.5" cy="31.5" rx="3.5" ry="2.7" fill="#15131f" opacity=".5"/><path d="M5 32V15.5a2.7 2.7 0 0 1 5.4 0V30" fill="none" stroke="#7d7b87" stroke-width="2.4"/><path d="M4.5 31V15.5a2.7 2.7 0 0 1 2.7-2.8" fill="none" stroke="#f3f2f6" stroke-width="1"/></pattern></defs><path d="M0 0h255v40H0zM345 0h255v40H345z" fill="url(#loop)"/><path d="M255 20h22a23 18 0 0 1 46 0h22" fill="none" stroke="#7d7b87" stroke-width="2.6" stroke-linecap="round"/></svg>'''


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--private", action="store_true", help="build preview/ with the photos in photos/private/")
    args = ap.parse_args()
    if not features.check("avif"):
        sys.exit("Pillow has no AVIF support. Update it: pip install --upgrade pillow")
    site = Site(args.private)
    if site.text["searchable"] and any(q.get("placeholder") for q in site.text["quotes"].values()):
        sys.exit("content/site.json still has an invented quote. Replace it with a real one before search engines may find the site.")
    site.write()
    size = sum(f.stat().st_size for f in site.out.rglob("*") if f.is_file())
    print(f"{site.out.name}/  {len(site.info)} photos, {size / 1e6:.1f} MB")
    if site.old:
        print(f"  {len(site.old)} files of an earlier build are no longer used:", ", ".join(str(f.relative_to(site.out)) for f in site.old[:6]) + (" …" if len(site.old) > 6 else ""))
    c = site.text["contact"]
    missing = [k for k in ("email", "street", "city", "hosting") if not c.get(k)] + ([] if site.text["domain"] else ["domain"])
    if missing:
        print("  still empty in content/site.json:", ", ".join(missing))
    if not c["email"] and not c["endpoint"]:
        print("  the message form cannot send yet, it needs contact.email or contact.endpoint")
    if not site.own_font:
        print("  no src/fonts/barlow-*.woff2:", "this preview loads the font from Google" if args.private else "visitors see a font of their own system")
    for w in dict.fromkeys(site.warnings):
        print("  " + w)
    if not site.text["searchable"]:
        print('  hidden from search engines, set "searchable" to true in content/site.json to change that')


if __name__ == "__main__":
    main()
