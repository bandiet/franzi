#!/usr/bin/env python3
"""Prepare the web fonts and the wordmark (only needed when fonts or the name change).

    python3 tools/fonts.py <folder with selawkl/selawk/selawksb.woff2 and Gelasio[wght].ttf>

Writes src/fonts/*.woff2 (subset for German) and src/wordmark.json (outlines of the name).
Selawik is a Reserved Font Name under its OFL licence, so the modified subset is renamed to "FA Sans".
Needs: pip install fonttools brotli
"""
import json, sys
from pathlib import Path

from fontTools import subset
from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "src" / "fonts"
CHARS = "".join(map(chr, [*range(0x20, 0x7F), *range(0xA0, 0x100)])) + "ıœŒ–—‘’‚“”„•…‹›€−"
NAME = ("franziska", "adriana")
SUN = (1, 3)  # word index, letter index: this i carries the sun


def make_subset(source, target, family=None, style="Regular"):
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["kern", "mark", "mkmk", "liga", "tnum", "lnum"]
    options.name_IDs = ["*"]
    font = subset.load_font(str(source), options)
    tool = subset.Subsetter(options)
    tool.populate(text=CHARS)
    tool.subset(font)
    if family:
        names = font["name"]
        full = f"{family} {style}"
        for rec in list(names.names):
            new = {1: full, 3: f"{full}; subset", 4: full, 6: full.replace(" ", "-"), 16: family, 17: style, 2: "Regular"}
            if rec.nameID == 7:
                names.names.remove(rec)
            elif rec.nameID in new:
                names.setName(new[rec.nameID], rec.nameID, rec.platformID, rec.platEncID, rec.langID)
    subset.save_font(font, str(target), options)
    print(f"{target.relative_to(ROOT)}  {target.stat().st_size / 1024:.1f} KB")


def make_wordmark(source):
    font = TTFont(str(source))
    glyphs, cmap = font.getGlyphSet(), font.getBestCmap()
    x_height, tracking = font["OS/2"].sxHeight, -14
    words = []
    for w, word in enumerate(NAME):
        pen, x, sun = SVGPathPen(glyphs, ntos=lambda v: f"{v:.0f}"), 0, None
        for i, char in enumerate(word):
            glyph = glyphs[cmap[ord("ı") if (w, i) == SUN else ord(char)]]
            glyph.draw(TransformPen(pen, (1, 0, 0, -1, x, 0)))
            if (w, i) == SUN:
                whole, stem = BoundsPen(glyphs), BoundsPen(glyphs)
                glyphs[cmap[ord("i")]].draw(whole)
                glyph.draw(stem)
                sun = [round(x + (stem.bounds[0] + stem.bounds[2]) / 2), -round((whole.bounds[3] + x_height) / 2)]
            x += glyph.width + tracking
        words.append({"text": word, "path": pen.getCommands(), "width": round(x - tracking), "sun": sun})
    ascent = BoundsPen(glyphs)
    glyphs[cmap[ord("d")]].draw(ascent)
    data = {"unitsPerEm": font["head"].unitsPerEm, "xHeight": x_height, "ascender": round(ascent.bounds[3]),
            "space": glyphs[cmap[32]].width, "words": words}
    (ROOT / "src" / "wordmark.json").write_text(json.dumps(data, indent=1))
    print("src/wordmark.json", [(w["text"], w["width"], w["sun"]) for w in words], "asc", data["ascender"])


if __name__ == "__main__":
    src = Path(sys.argv[1])
    OUT.mkdir(parents=True, exist_ok=True)
    make_subset(src / "selawkl.woff2", OUT / "fa-sans-light.woff2", "FA Sans", "Light")
    make_subset(src / "selawk.woff2", OUT / "fa-sans-regular.woff2", "FA Sans", "Regular")
    make_subset(src / "selawksb.woff2", OUT / "fa-sans-semibold.woff2", "FA Sans", "Semibold")
    make_subset(src / "Gelasio[wght].ttf", OUT / "gelasio.woff2")
    make_wordmark(src / "selawkl.woff2")
