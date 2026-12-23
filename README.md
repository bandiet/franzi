# Franziska Adriana, photographer in Freiburg

The website of Franziska Adriana: her photos, bookable photo sessions and her wall calendar. In German.

A static site without a framework, cookies, trackers or anything loaded from other servers. A small Python script turns `content/`, `photos/` and `src/` into the finished site in `docs/`.

## The design idea

**Every photo lights the page around it.** The build reads the colours at the edge of each photo from top to bottom and turns them into a gradient. The sky, the horizon and the ground run on across the whole screen, while the photo itself stays complete and sharp.

- In the gallery all photos of a chapter hang so that their horizons form one line.
- In "Auf Augenhöhe" (photo sessions) the eyes of the people are on one line.
- In the large view each photo stands in its own light. Titles and buttons never cover it.

## Folders

| Folder | What is in it |
| --- | --- |
| `content/site.json` | All texts, the order and size of the photos, services, calendar, contact details |
| `content/photos.json` | Title, description (`alt`) and horizon or eye line of every photo |
| `photos/` | The original photos |
| `photos/private/` | Photos that must not be published yet. Ignored by git |
| `src/` | Page templates, `style.css`, `script.js`, fonts |
| `tools/build.py` | Builds the site |
| `docs/` | The finished site. Do not edit it by hand, the build overwrites it |

## Build and look at it

Needs Python 3.10 or newer and Pillow 11.3 or newer.

```bash
pip install --upgrade pillow
```

```bash
python3 tools/build.py
```

```bash
python3 -m http.server 8822 --directory docs
```

Then open <http://localhost:8822>. The first build encodes all photos and takes about half a minute, later ones less than a second. Commit `docs/` together with your change.

## Common changes

**Change a text:** edit `content/site.json`, build, commit.

**Add a photo:**

1. Save it as `photos/NAME.jpg`. About 2000 pixels wide is ideal. Remove location data first, because this folder is part of the repository.
2. Add it to `content/photos.json`. `line` is the height of the horizon, `eyes` the height of the eyes: 0 is the top edge, 1 the bottom edge.
3. Add the name to a chapter in `content/site.json`. The number behind it is the height of the photo compared to the screen.

**Next year's calendar:** change `year`, `cover` and `months` under `calendar` in `content/site.json`. Weekdays and the public holidays in Baden-Württemberg are calculated.

## The wedding photo

`photos/private/hochzeit.jpg` is not published until the couple agrees. Until then the public site shows another photo under "Hochzeit" (`fallback` in `site.json`). To see the version with the photo on your own computer:

```bash
python3 tools/build.py --private
```

This writes to `preview/`, which git ignores. After the couple has agreed: move the file to `photos/`, delete `"private": true` in `photos.json`, build and commit.

## Before going live

- [ ] `contact` in `site.json`: e-mail, street and city (required for the Impressum in Germany) and the hosting provider. Missing details are marked in orange on the legal pages, and the build lists them. As soon as an e-mail address is there, the form also offers "Per E-Mail senden".
- [ ] `domain` in `site.json`, for example `https://www.example.de` without a slash at the end. This adds the preview picture for links, the canonical address and the sitemap.
- [ ] Franziska has approved all texts. They are drafts in her name.
- [ ] People who can be recognised agree to be shown.
- [ ] Impressum and Datenschutz have been checked. They are drafts, not legal advice.
- [ ] `searchable` in `site.json`: change it to `true` as the last step. Until then the site asks search engines not to list it or its photos. Anyone with the link can still open it.

## Hosting

`wrangler.jsonc` is ready for Cloudflare Workers: connect this repository in the Cloudflare dashboard under *Workers & Pages*, leave the build command empty. Every push to `main` then goes live. Add the domain under *Settings > Domains & Routes*.

Any other web space works too: upload the content of `docs/`.

## Rights

All photos © Franziska Adriana, all rights reserved. They may not be used without her permission.

The fonts are based on Selawik (Microsoft) and Gelasio, both under the SIL Open Font License. The licences are in `src/fonts/`. `tools/fonts.py` made the small versions used here and the outlines of the wordmark.
