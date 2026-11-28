# IMDb Ratings for Netflix

A Microsoft Edge / Google Chrome extension (Manifest V3) that shows IMDb ratings for films and series on [netflix.com](https://www.netflix.com):

- an IMDb badge on every title card: rows, Top 10, Continue Watching, search results and "More Like This"
- the rating, vote count and a link to IMDb in the title details and on the featured title (billboard)

No API key or account is needed.

## Install in Edge

1. Clone this repository (or download it as a ZIP and extract it).
2. Open `edge://extensions`, turn on **Developer mode** and click **Load unpacked**.
3. Select the `extension` folder.
4. Open Netflix. On first use the extension downloads IMDb's ratings dataset (about 9 MB) and the Netflix-to-IMDb id list (about 0.3 MB) in the background; ratings appear a few seconds later. Netflix tabs that are already open are updated automatically.

Chrome works the same way via `chrome://extensions`.

The toolbar popup can turn card badges and detail ratings on or off, shows the state of both datasets, forces an update and clears cached title-search matches.

## How it works

**Ratings** come from IMDb's official [non-commercial dataset](https://developer.imdb.com/non-commercial-datasets/) `title.ratings.tsv.gz` (about 1.7 million titles, updated daily). The service worker downloads it, keeps it in IndexedDB as compact typed arrays (about 15 MB), and checks for a new version every 12 hours using its ETag, so unchanged data is not downloaded again.

**Matching Netflix titles to IMDb:**

1. The extension reads each title's Netflix id from the page: card links (`?jbv=…`), the tracking data of "More Like This" cards, and the details view URL.
2. Wikidata's [Netflix ID property (P1874)](https://www.wikidata.org/wiki/Property:P1874) links about 32,000 Netflix titles to their IMDb ids. The whole list is downloaded with a single query once a week (from the Wikidata Query Service, or its [QLever](https://qlever.dev) mirror if that fails) and looked up locally, so most titles are matched exactly and instantly.
3. Titles that are not in Wikidata yet are matched with IMDb's title search. Only an exact title match or IMDb's top hit is accepted. IMDb's top hit covers localized titles, for example "Dom z papieru" to *Money Heist*. The year and film/series type shown by Netflix must agree. When the match is uncertain, no badge is shown rather than a possibly wrong rating.

Search matches are cached in `chrome.storage.local` for 30 days and redone when Netflix later shows a different title or more details for them.

## Privacy

The extension only contacts:

| Host | Purpose | Data sent |
| --- | --- | --- |
| `datasets.imdbws.com` | ratings dataset | none |
| `query.wikidata.org`, `qlever.dev` | weekly Netflix id to IMDb id list | none |
| `v3.sg.media-imdb.com` | IMDb title search for titles missing from Wikidata | the Netflix title name |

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
| `extension/lib/` | dataset downloads and storage, Netflix-to-IMDb resolver, matching helpers |
| `extension/content/` | Netflix page integration (selectors live in `content.js`) |
| `extension/popup/` | toolbar popup |

## Limitations

- Netflix changes its web markup from time to time; the selectors are at the top of `extension/content/content.js`.
- Titles that are missing from both Wikidata and IMDb's search, or not yet rated on IMDb, get no badge. The details view then links to an IMDb search.
- IMDb datasets are licensed for personal and non-commercial use only.
- Browser extensions run only in desktop browsers, not in the Netflix apps on TVs, phones or consoles.
