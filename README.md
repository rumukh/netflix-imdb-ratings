# IMDb Ratings for Netflix

A Microsoft Edge / Google Chrome extension (Manifest V3) that shows IMDb ratings for films and series on [netflix.com](https://www.netflix.com):

- an IMDb badge on every title card: rows, Top 10, Continue Watching, search results and "More Like This"
- the rating, vote count and a link to IMDb in the title details and on the featured title (billboard)

No API key or account is needed.

## Install in Edge

1. Clone this repository (or download it as a ZIP and extract it).
2. Open `edge://extensions`, turn on **Developer mode** and click **Load unpacked**.
3. Select the `extension` folder.
4. Open Netflix. On first use the extension downloads IMDb's ratings dataset (about 9 MB) in the background; ratings appear a few seconds later.

Chrome works the same way via `chrome://extensions`.

The toolbar popup can turn card badges and detail ratings on or off, shows the dataset date, forces an update and clears cached title matches.

## How it works

**Ratings** come from IMDb's official [non-commercial dataset](https://developer.imdb.com/non-commercial-datasets/) `title.ratings.tsv.gz` (about 1.7 million titles, updated daily). The service worker downloads it, keeps it in IndexedDB as compact typed arrays (about 15 MB), and checks for a new version every 12 hours using its ETag, so unchanged data is not downloaded again.

**Matching Netflix titles to IMDb:**

1. When Netflix exposes the title id (the title details view, `?jbv=…` or `/title/…`), Wikidata's [Netflix ID property (P1874)](https://www.wikidata.org/wiki/Property:P1874) gives the exact IMDb id.
2. Otherwise, because Netflix's current card markup carries only the title name, the extension uses IMDb's title search. IMDb resolves localized titles (for example "Dom z papieru" to *Money Heist*). The year and film/series type shown by Netflix are used to choose between titles with the same name.

Matches are cached in `chrome.storage.local` (Wikidata matches for 60 days, search matches for 30 days). A search match is redone when Netflix later shows a different title or more details for it.

## Privacy

The extension only contacts:

| Host | Purpose | Data sent |
| --- | --- | --- |
| `datasets.imdbws.com` | ratings dataset | none |
| `v3.sg.media-imdb.com` | IMDb title search | the Netflix title name |
| `query.wikidata.org` | Netflix id to IMDb id | Netflix title ids |

There are no analytics and nothing is read from your Netflix account.

## Development

Requires Node.js 20 or newer.

```sh
npm test          # unit tests
npm run smoke     # live check: downloads the dataset and resolves sample titles
npm run icons     # regenerate icons (needs Python with Pillow)
```

| Path | Contents |
| --- | --- |
| `extension/manifest.json` | extension manifest |
| `extension/background.js` | service worker: lookups, dataset refresh alarm, popup messages |
| `extension/lib/` | dataset parser and store, Netflix-to-IMDb resolver, matching helpers |
| `extension/content/` | Netflix page integration (selectors live in `content.js`) |
| `extension/popup/` | toolbar popup |

## Limitations

- Netflix changes its web markup from time to time; the selectors are at the top of `extension/content/content.js`.
- Card badges rely on title search, so a rare title that shares its name with a more popular one can be mismatched. Opening the title's details re-checks it with the exact Netflix id, year and type.
- IMDb datasets are licensed for personal and non-commercial use only.
- Browser extensions run only in desktop browsers, not in the Netflix apps on TVs, phones or consoles.
