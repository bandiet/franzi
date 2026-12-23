"""Take a photo apart into layers for the journey on the nature page: a dark shape in front, the sky behind it.

All positions are shares of the width and height, so the same numbers work when a photo comes back in a higher resolution.
Used by tools/build.py. Nothing is painted into a photo: at rest the layers add up to the picture Franziska took.
"""
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageMath


def brightness(im):
    r, g, b = im.convert("RGB").split()
    return ImageChops.lighter(ImageChops.lighter(r, g), b)


def odd(n):
    return max(3, int(n) | 1)


def area(size, points, soft=0):
    """A mask from a polygon given in shares."""
    m = Image.new("L", size)
    ImageDraw.Draw(m).polygon([(x * size[0], y * size[1]) for x, y in points], fill=255)
    return m.filter(ImageFilter.GaussianBlur(soft * size[0])) if soft else m


def averages(im, known, radius):
    """Average colour of the known pixels around every pixel, and how much of them there was."""
    seen = Image.merge("RGB", [ImageChops.multiply(c, known) for c in im.split()]).filter(ImageFilter.GaussianBlur(radius))
    share = known.filter(ImageFilter.GaussianBlur(radius))
    out = [ImageMath.lambda_eval(lambda a: a["convert"](a["min"](a["n"] * 255 / a["max"](a["d"], 1), 255), "L"), n=c, d=share) for c in seen.split()]
    return Image.merge("RGB", out), share


def fill(im, hole):
    """Close a hole with the colours around it, near neighbours first."""
    known, w, result = ImageChops.invert(hole), im.width, None
    for radius in (.1, .045, .02, .009, .004):
        level, share = averages(im, known, w * radius)
        result = level if result is None else Image.composite(level, result, share.point(lambda v: max(0, min(255, (v - 46) * 4))))
    return Image.composite(result, im, hole.filter(ImageFilter.GaussianBlur(w * .0012)))


def without_twigs(im, size):
    """A first guess of the sky as if thin dark branches were not there (a little too bright, only used to find the branches)."""
    small = im.resize((im.width // 2, im.height // 2), Image.Resampling.BOX)
    n = odd(size * small.width)
    return small.filter(ImageFilter.MaxFilter(n)).filter(ImageFilter.MinFilter(n)).filter(ImageFilter.GaussianBlur(n * .22)).resize(im.size, Image.Resampling.BICUBIC)


def in_front(im, sky, lo=.16, hi=.72):
    """How much of each pixel belongs to the dark shape: 1 - brightness of the photo / brightness of the sky behind it."""
    part = ImageMath.lambda_eval(lambda a: a["convert"](a["min"](a["max"](255 - a["i"] * 255 / a["max"](a["s"], 1), 0), 255), "L"), i=brightness(im), s=brightness(sky))
    return part.point(lambda v: round(255 * max(0, min(1, (v / 255 - lo) / (hi - lo)))))


def tree(im):
    """Tree and bushes in front of a burning sky: (sky, front)."""
    w, h = im.size
    where = area(im.size, [(.33, .72), (.34, .52), (.40, .36), (.45, .30), (.62, .26), (.72, .25), (.80, .32), (1, .36), (1, 1), (0, 1), (0, .66), (.07, .66), (.30, .655)], .006)
    ground = area(im.size, [(0, .765), (.035, .757), (.07, .73), (.125, .716), (.165, .713), (.23, .735), (.32, .745), (.39, .755), (.47, .77), (.555, .795), (.60, .80), (.66, .785), (.75, .78), (.80, .80), (1, .798), (1, 1), (0, 1)], .0012)
    dark = ImageChops.multiply(brightness(im).point(lambda v: round(255 * max(0, min(1, (46 - v) / 26)))), where)
    solid = ImageChops.lighter(dark.filter(ImageFilter.MaxFilter(odd(w * .003))), ground)
    guess = without_twigs(fill(im, solid), .016)
    twigs = ImageChops.multiply(in_front(im, guess, .10, .30), where)
    plain = fill(im, ImageChops.lighter(solid, twigs))              # the sky, from the real colours between the branches
    front = ImageChops.lighter(ImageChops.lighter(ImageChops.multiply(in_front(im, plain, .10, .78), where), dark), ground)
    trace = ImageChops.lighter(solid, twigs).filter(ImageFilter.MaxFilter(odd(w * .012))).filter(ImageFilter.GaussianBlur(w * .008))
    plain = Image.composite(plain.filter(ImageFilter.GaussianBlur(w * .013)), plain, trace)   # no trace of the twigs once the tree moves away
    line = round(h * .70)                                           # below the horizon the sky goes on as its own reflection
    sky = plain.copy()
    sky.paste(plain.crop((0, 2 * line - h, w, line)).transpose(Image.Transpose.FLIP_TOP_BOTTOM), (0, line))
    layer = Image.composite(im, Image.new("RGB", im.size, (6, 3, 3)), ground)
    layer.putalpha(front)
    return sky, layer


def firs(im):
    """The firs at the bottom of the photo above the clouds, without the slope behind them."""
    outline = [(0, .625), (.02, .632), (.045, .66), (.07, .65), (.095, .634), (.115, .65), (.14, .665), (.165, .69), (.185, .655), (.2, .636), (.212, .652), (.226, .643), (.24, .657), (.258, .648), (.276, .69), (.282, .73), (.325, .765), (.347, .74),
               (.39, .715), (.41, .64), (.445, .64), (.46, .69), (.485, .672), (.52, .672), (.55, .72), (.57, .73), (.6, .672), (.618, .653), (.636, .665), (.655, .68), (.68, .72), (.694, .79),
               (.728, .79), (.745, .75), (.758, .727), (.772, .745), (.785, .762), (.8, .745), (.82, .715), (.833, .675), (.882, .655), (.923, .672), (.958, .642), (1, .67), (1, 1), (0, 1)]
    dark = brightness(im).point(lambda v: round(255 * max(0, min(1, (58 - v) / 34))))
    solid = area(im.size, [(0, .80), (1, .80), (1, 1), (0, 1)], .02)
    front = ImageChops.lighter(ImageChops.multiply(dark, area(im.size, outline, .004)), solid)
    layer = im.point(lambda v: min(v, 30))  # half transparent twigs must not carry light from the clouds behind them
    layer.putalpha(front.filter(ImageFilter.GaussianBlur(.5)))
    return layer


def moon(im, centre, radius):
    """A night photo as (sky without the moon, the moon alone, the black hill). radius = (across, up): near the horizon the moon is not quite round."""
    w, h = im.size
    x, y, rx, ry = centre[0] * w, centre[1] * h, radius[0] * w, radius[1] * h
    def oval(grow=1.0):
        big = Image.new("L", (w * 2, h * 2))
        ImageDraw.Draw(big).ellipse([2 * v for v in (x - rx * grow, y - ry * grow, x + rx * grow, y + ry * grow)], fill=255)
        return big.resize(im.size, Image.Resampling.BOX)
    hill = brightness(im).point(lambda v: round(255 * max(0, min(1, (34 - v) / 22))))
    hill = ImageChops.multiply(hill, area(im.size, [(0, .60), (.2, .55), (.35, .5), (1, .5), (1, 1), (0, 1)], .004))
    hidden = ImageChops.lighter(oval(1.9), hill.filter(ImageFilter.MaxFilter(odd(w * .008))))  # with the darker ring around the moon
    calm = fill(im, hidden).filter(ImageFilter.GaussianBlur(w * .03))
    other = Image.composite(calm, im, oval(1.5).filter(ImageFilter.GaussianBlur(w * .01)))  # without the moon, or it would come along
    other = ImageChops.offset(other, -round(.22 * w), round(.28 * h))  # the grain comes from another piece of the same sky
    grain = ImageChops.subtract(other, other.filter(ImageFilter.GaussianBlur(w * .012)), 1, 128)
    sky = Image.composite(ImageChops.add(calm, grain, 1, -128), im, hidden.filter(ImageFilter.GaussianBlur(w * .02)))
    below = round(h * .76)                                          # nothing to see down there, but no odd colours either
    sky.paste(calm.crop((0, below - 2, w, below)).resize((12, 1), Image.Resampling.BOX).resize((w, h - below), Image.Resampling.BICUBIC), (0, below))
    front = Image.new("RGB", im.size)
    front.putalpha(hill.filter(ImageFilter.GaussianBlur(.6)))
    box = tuple(round(v) for v in (x - rx * 1.05, y - ry * 1.05, x + rx * 1.05, y + ry * 1.05))
    alone = im.crop(box)
    alone.putalpha(oval(.985).filter(ImageFilter.GaussianBlur(1)).crop(box))
    return sky, alone, front


TUFT = 76
TUFTS = ((13, 295, 515), (16, 381, 498), (16, 271, 513), (15, 367, 493), (15, 151, 687), (17, 259, 493),
         (17, 392, 493), (18, 164, 689), (19, 291, 512), (19, 365, 536), (20, 359, 525), (21, 257, 479))


def tufts(frames):
    """Twelve flying seeds, cut out of the film of the dandelion (frame, x, y), side by side on one transparent strip."""
    strip = Image.new("RGBA", (TUFT * len(TUFTS), TUFT))
    fade = Image.new("L", (TUFT, TUFT))
    ImageDraw.Draw(fade).ellipse((TUFT * .13, TUFT * .13, TUFT * .87, TUFT * .87), fill=255)
    fade = fade.filter(ImageFilter.GaussianBlur(6))
    for i, (n, x, y) in enumerate(TUFTS):
        im = Image.open(frames[n]).convert("RGB")
        r, g, b = im.split()                                        # the seeds are white; grass and buttercups have little blue
        white = ImageChops.subtract(b, b.filter(ImageFilter.GaussianBlur(26)).point(lambda v: round(v * .62 + 34))).point(lambda v: min(255, v * 3))
        plain = ImageChops.subtract(ImageChops.lighter(r, g), b).point(lambda v: 255 - min(255, max(0, v - 26) * 7))
        box = (x - TUFT // 2, y - TUFT // 2, x + TUFT // 2, y + TUFT // 2)
        one = im.crop(box).convert("L").point(lambda v: min(255, v + 34)).convert("RGB")
        one.putalpha(ImageChops.multiply(ImageChops.multiply(white, plain).crop(box), fade))
        strip.paste(one, (i * TUFT, 0))
    return strip


def firefly(im):
    """The night without the green trails, and the trails alone (for "lighten" on top of it)."""
    w, h = im.size
    low = area(im.size, [(0, .50), (1, .50), (1, 1), (0, 1)], .012)
    r, g, b = im.split()
    green = ImageChops.subtract(g, ImageChops.lighter(r, b)).point(lambda v: min(255, max(0, v - 8) * 5)).filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(w * .0012))
    trail = Image.composite(im, Image.new("RGB", im.size), ImageChops.multiply(green, low))
    night = Image.composite(Image.new("RGB", im.size), im, low)
    return night, trail
