#!/usr/bin/env python3
"""Make the small web fonts in src/fonts/ (only needed once, or when the font changes).

    python3 tools/fonts.py <folder with BarlowCondensed-Light.ttf, BarlowCondensed-Regular.ttf, Barlow-Regular.ttf, Barlow-Medium.ttf and OFL.txt>

The files come from https://github.com/google/fonts, folders ofl/barlowcondensed and ofl/barlow (SIL Open Font License).
The names of the small files are listed in FONTS in tools/build.py.
Needs: pip install fonttools brotli
"""
import shutil
import sys
from pathlib import Path

from fontTools import subset

OUT = Path(__file__).resolve().parent.parent / "src" / "fonts"
CHARS = "".join(map(chr, [*range(0x20, 0x7F), *range(0xA0, 0x180)])) + "ẞ–—‘’‚“”„•…‹›€−→←"  # German and its neighbours


def small(source, target):
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["ccmp", "locl", "kern", "mark", "mkmk", "liga", "calt", "case", "lnum", "tnum"]
    options.name_IDs = ["*"]  # keeps the names, the copyright and the licence
    font = subset.load_font(str(source), options)
    tool = subset.Subsetter(options)
    tool.populate(text=CHARS)
    tool.subset(font)
    subset.save_font(font, str(target), options)
    print(f"{target.name}  {target.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    folder = Path(sys.argv[1])
    OUT.mkdir(parents=True, exist_ok=True)
    for source, target in {"BarlowCondensed-Light": "barlow-condensed-300", "BarlowCondensed-Regular": "barlow-condensed-400", "Barlow-Regular": "barlow-400", "Barlow-Medium": "barlow-500"}.items():
        small(folder / f"{source}.ttf", OUT / f"{target}.woff2")
    shutil.copy(folder / "OFL.txt", OUT / "OFL-Barlow.txt")
