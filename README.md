# IMDb Ratings for Netflix
<img width="1100" height="814" alt="image" src="https://github.com/user-attachments/assets/e4efd86a-d45a-4f5f-a7ab-90a258636d18" />

A Microsoft Edge / Google Chrome extension (Manifest V3) that shows IMDb ratings for films and series on [netflix.com](https://www.netflix.com):

- an IMDb badge on every title card: rows, Top 10, Continue Watching, search results and "More Like This"
- the rating, vote count and a link to IMDb in the title details and on the featured title (billboard)
- optionally, a **Play on TV** button that starts the title on an Android TV or Google TV through Home Assistant

No API key or account is needed.

## Install in Edge

1. Clone this repository (or download it as a ZIP and extract it).
2. Open `edge://extensions`, turn on **Developer mode** and click **Load unpacked**.
3. Select the `extension` folder.
4. Open Netflix. On first use the extension downloads IMDb's ratings dataset (about 9 MB) and the Netflix-to-IMDb id list (about 0.3 MB) in the background; ratings appear a few seconds later. Netflix tabs that are already open are updated automatically.

Chrome works the same way via `chrome://extensions`.

The toolbar popup can turn card badges and detail ratings on or off, shows the state of both datasets, forces an update and clears cached title-search matches.

## Play on TV (optional)

With [Home Assistant](https://www.home-assistant.io/), the extension adds a **Play on TV** button to Netflix title details. It starts the title in the Netflix app of an Android TV or Google TV.

1. In Home Assistant, set up the [Android TV Remote](https://www.home-assistant.io/integrations/androidtv_remote/) integration for the TV.
2. Add this automation, replacing the webhook id with a long random string and the entity with your TV's remote entity:

   ```yaml
   alias: Netflix - play title on TV
   description: Called by the IMDb Ratings for Netflix browser extension.
   mode: queued
   triggers:
     - trigger: webhook
       webhook_id: REPLACE-WITH-A-LONG-RANDOM-ID
       allowed_methods: [POST]
       local_only: true
   conditions:
     - condition: template
       value_template: "{{ trigger.json is defined and trigger.json.netflix_id | string is match('^[0-9]{4,12}$') }}"
   actions:
     - action: remote.turn_on
       target:
         entity_id: remote.living_room_tv
       data:
         activity: >-
           https://www.netflix.com/{{ 'title' if trigger.json.action | default('play') == 'open' else 'watch' }}/{{ trigger.json.netflix_id }}?source=30
   ```

3. In the extension popup, enter `http://<home-assistant>:8123/api/webhook/<webhook id>` under **Play on TV**, press **Save** and allow access to Home Assistant.

The button sends only the Netflix title id and name to that webhook. To let it wake the TV from standby, turn on the TV's network standby setting (on Sony TVs: Settings > Network & Internet > Remote start).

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
| your Home Assistant (optional) | Play on TV | the Netflix title id and name |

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
- Browser extensions run only in desktop browsers, not in the Netflix apps on TVs, phones or consoles. Play on TV hands the chosen title over to the TV's own Netflix app instead.

## Disclaimer

This is an independent hobby project, not affiliated with or endorsed by IMDb or Netflix. IMDb and Netflix are trademarks of their respective owners.
