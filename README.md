# Franziska Adriana, photographer in Freiburg

The website of Franziska Adriana: her photos, photo sessions, her wall calendar and postcards. In German.

A static site without a framework, cookies, trackers or anything loaded from other servers. A small Python script turns `content/`, `photos/`, `films/` and `src/` into the finished site in `docs/`.

## The design idea

**White and black walls in turn, on which only the photos shine.** As large as possible, few words, and hardly any controls. The light changes while you scroll from one part to the next.

**Three words are everything there is to steer.** Fotos, Shootings and Shop lie on the first photo, move up with it and stop at the top of the screen. The word of the part you are in is a little larger, the other two take you there. Their size does not change otherwise, so that the top of the screen stays calm. Only the shootings have a title of their own. Each letter is white where a photo is behind it and takes the colour that suits the wall elsewhere (`src/site.js`, "three words").

| Page | What happens there |
| --- | --- |
| `index.html` | A black screen with a loading bar, then one large photo that slowly gives way to the next. Below it: three tiles (Fotos), example photos with quotes in a box that change like a story on Instagram (Shootings), and the Shop |
| `natur.html` | A walk through nature in ten photos and films. Every step moves in its own way |
| `portraets.html`, `events.html` | Open in the middle of a photo, scrolling leads through it. Then the other photos. On the events page the fire dance moves past in one long row |
| `impressum.html` | Impressum and Datenschutz on one page |
| `404.html` | For addresses that do not exist |

The button "Shooting anfragen" stays in place while the examples pass by. It pushes the page aside, and a letter comes in from the right.

All pages also work without JavaScript, and calmly for visitors whose device is set to less movement. The first two stops of the Tab key are "Zum Inhalt springen" and "Animationen anhalten".

## Folders

| Folder | What is in it |
| --- | --- |
| `content/site.json` | All texts, which photo goes where, quotes, products, contact details |
| `content/photos.json` | Description (`alt`) and the most important point (`focus`, on tall screens `tall`) of every photo |
| `content/walk.json` | The photos of the walk and the path of the firefly |
| `photos/` | The original photos. `photos/originale.md` lists where each one is on Instagram |
| `photos/private/` | Photos that must not be published yet. Ignored by git |
| `films/` | Short clips without sound |
| `src/` | Page templates, `style.css`, `site.js` (all pages), `journey.js` (the walk), fonts |
| `tools/build.py` | Builds the site |
| `tools/layers.py` | Takes the photos of the walk apart into layers |
| `tools/film.swift`, `tools/panorama.swift` | Make a loop, single frames or a wide photo from a video (macOS only) |
| `docs/` | The finished site. Do not edit it by hand, the build overwrites it |

## Build and look at it

Needs Python 3.12 or newer and Pillow 11.3 or newer.

```bash
pip install --upgrade pillow
```

```bash
python3 tools/build.py
```

```bash
python3 -m http.server 8822 --directory docs
```

Then open <http://localhost:8822>. The first build encodes all photos and takes a minute or more, later ones a few seconds. The build lists what is still missing. Commit `docs/` together with your change.

## Common changes

**Change a text:** edit `content/site.json`, build, commit.

**Replace a photo with the original in full size:** save it under the same name in `photos/`, build, commit. Nothing else has to change as long as it shows the same part of the picture as before, because all positions are shares of the picture. If the original shows more, crop it the same way first. Remove location data, because this folder is part of the repository.

**Add a photo:**

1. Save it as `photos/NAME.jpg`, 2880 pixels wide or more is ideal.
2. Add it to `content/photos.json` with `alt` and `focus` (`[0.5, 0.5]` is the middle).
3. Add it to a `wall` in `content/site.json`. `place` is its spot: `left`, `right`, `high`, `wide`, `shift` or `full`.

**Quotes:** under `quotes` in `site.json`. `{"quotes": [...], "place": "box"}` in the wall of the shootings puts them in the box, one bar for each. Three to five work best. An invented one has `"placeholder": true` and is marked on the page. The build refuses to open the site for search engines while there is one.

**Next year's calendar:** change `title`, `year`, `cover` and `months` in `site.json`. Weekdays and the public holidays in Baden-Württemberg are calculated.

**One more product:** add it to `products` in `site.json`, with `type` `calendar` (sheets that turn) or `cards` (photos on a line). The arrows between the products appear by themselves.

## The walk

`src/journey.js` shows one stage that stays in place. The scroll position is its clock, from 0 to `LENGTH`, and every scene reads from it where its layers have to be. Some of what you see there is made from her photos rather than being one photo:

- The first scene and the wide view of Freiburg on the start page were put together from the frames of her own videos.
- The forest, the burning sky and the moon are taken apart into layers, so that they can move against each other. The sky behind the moon is filled in.
- The flying seeds are cut out of her film of the dandelion. The snowflakes are drawn.

## Phones

On an iPhone the photos go on behind the bars of Safari. Two things make that work, both explained in `src/style.css`: `--full` is a little higher than what Safari calls the full screen, and photos that stay in place are held by the scroll position (`pin`) instead of `position: sticky`, because Safari paints a plain strip under sticky things. The strips themselves take the colour of the page background, which `src/site.js` keeps up to date. Test changes there in Safari in the iOS Simulator, a small browser window on a computer does not show any of this.

## The message form

It shows two ways: Instagram, and a message with an e-mail address. To send the message, the page needs one of these in `contact` in `site.json`:

- `endpoint`: the address of a small service that receives `{"message": …, "mail": …}` as JSON and sends it on as an e-mail. This is the good way.
- `email`: opens the visitor's own mail program with the finished text.

While both are empty, the form says so and points to Instagram.

## The wedding photo

`photos/private/hochzeit.jpg` is not published until the couple agrees. Until then the public site leaves it out. To see the version with the photo on your own computer:

```bash
python3 tools/build.py --private
```

This writes to `preview/`, which git ignores. After the couple has agreed: move the file to `photos/`, delete `"private": true` in `photos.json`, build and commit.

## Older versions

`versions/` (not in git) keeps every released version as a folder and a zip that opens without a server: double-click `index.html`. The source of each version is the git tag with the same name, for example `v1`.

## Before going live

- [ ] `contact` in `site.json`: `email`, `street` and `city`. The Impressum needs all three (§ 5 DDG). Missing details are marked in orange there, and the build lists them.
- [ ] The message form can send, see above.
- [ ] `domain` in `site.json`, for example `https://www.example.de` without a slash at the end. This adds the preview picture for links, the canonical address and the sitemap.
- [ ] The placeholder quote is replaced by a real one, and the people who are quoted agree.
- [ ] Franziska has approved the texts and what the walk does with her photos.
- [ ] People who can be recognised agree to be shown.
- [ ] Impressum and Datenschutz have been checked. They are drafts, not legal advice.
- [ ] `searchable` in `site.json`: change it to `true` as the last step. Until then the site asks search engines not to list it or its photos. Anyone with the link can still open it.

## Hosting

`wrangler.jsonc` is ready for Cloudflare Workers: connect this repository in the Cloudflare dashboard under *Workers & Pages*, leave the build command empty. Every push to `main` then goes live. Add the domain under *Settings > Domains & Routes*.

Any other web space works too: upload the content of `docs/`.

## Rights

All photos and films © Franziska Adriana, all rights reserved. They may not be used without her permission.

The fonts are Barlow and Barlow Condensed by Jeremy Tribby, under the SIL Open Font License. `tools/fonts.py` makes the small versions for the site. Without them in `src/fonts/` the public site uses a font of the visitor's own system, only the local preview asks Google for them.
