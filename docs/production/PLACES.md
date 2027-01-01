# Places by name

«على فين؟» can be written. While a customer types a street, a village, a mosque, a school, a clinic or a shop, the places with that name show under the field; the chosen one goes on the map, where the pin can still be moved. Owner, 1 January 2027.

There is no outside service behind it. The names come from two open sources, asked once for a whole area and kept in one file on our own server. What a customer types and where they point goes to our API only, is a POST so that it is never part of an address, and is neither stored nor logged.

## What is searched

| Source | What it gives | Licence |
|---|---|---|
| OpenStreetMap | Streets with their lines, towns, villages, stations, landmarks | ODbL |
| Overture Maps, places | Schools, clinics, pharmacies, mosques, shops | CDLA-Permissive-2.0, Apache-2.0 and CC0, by source |
| A list of our own (`--own`) | What neither knows, such as the microbus stand everybody meets at | ours |
| The open shops of the region | Read from the database, kept for a minute | ours |

No telephone number, address or link is taken from any of them. The app names the two open sources under the results, and the map itself carries its OpenStreetMap credit.

How a name is matched (`apps/api/src/maps/place-index.ts`):

- One spelling for the ways people type the same Arabic: «الجمهورية», «جمهوريه» and «ش الجمهورية» are one street. Latin letters work where the map has a Latin name.
- From two letters on, each word may be only begun. When nothing fits as it is written, one wrong letter is forgiven.
- «صيدلية», «مدرسة» or «محطة» alone is a question for the nearest of that kind, whatever it is called; streets of that name come after.
- The better fit first, and the nearer before the farther. Nothing outside the region's boundary is shown, because the ride would be refused.
- A place found by another of its names says both: «شارع الجيش», under it «شارع المحطة».

## Routes

Both are for a signed-in customer, answer 200, and are never cached.

| Route | Body | Answer |
|---|---|---|
| `POST /api/map/places` | `{ regionId, text, lat?, lng? }` | `{ places: [{ name, other, kind, lat, lng, meters }] }`, at most eight. `meters` is the straight distance from the point that was sent, or null |
| `POST /api/map/places/near` | `{ regionId, lat, lng }` | `{ place }`: what the point stands on, or the street beside it, within 120 metres; otherwise null |

One customer may search 120 times a minute and ask for 60 names of points.

Without the file the shops are still found. On a service without these routes the app says that the search is not available, and the map chooses the place as before. So the service may go out before or after the app.

## Making the file

On any computer with Python 3.10 or newer; `--overture` also needs `pip install duckdb`.

```bash
python scripts/map_places.py --box=30.70,27.40,30.95,27.70 --out=places.jsonl --overture=2026-12-16.0 --own=own.csv
```

- `--box` is west, south, east, north: the area we serve and a little around it, at most about a governorate. Both sources are asked once. `--reuse` makes the file again from the answers it kept beside it.
- Overture publishes a release about every month, and old ones are taken down. The current name is on [docs.overturemaps.org](https://docs.overturemaps.org/release-calendar/).
- `own.csv` has the heading `name,other,kind,lat,lng`. `kind` is one of the words in `KINDS` in the script, and `other` may hold several names with `|` between them:

  ```csv
  name,other,kind,lat,lng
  موقف الميكروباص,الموقف|موقف القوصية,STATION,27.5570,30.8100
  ```

The pilot town (box above) gave 825 places, 417 of them streets, on 1 January 2027. Open data is thin for a small town, and some of it is old: a name that is missing is added to `own.csv`, and a wrong one is corrected at the source (openstreetmap.org takes corrections from anybody).

## On the server

1. Copy the file to `deploy/places/places.jsonl`, or to another folder named in `PLACES_DIR`. Where every release has its own folder, as on staging, it must be one outside them: `PLACES_DIR=/opt/tayarak/shared/places`. The folder is mounted read-only at `/data/places`; Git ignores it.
2. Set `PLACES_FILE=/data/places/places.jsonl` in `.env.prod` and start the API again. It says how many places it read, or why it could not read them; a bad file never stops the API.

The file is read into memory once: about 1 MB for the pilot town. A search there takes about 2 ms.

## Checks

`apps/api/test/places.test.mjs` (spelling, typing, one wrong letter, order, names of points, a good and a bad file, then the two routes against a real test database: who may ask, shops, the boundary, the limit), `packages/tayarak_api/test/places_test.dart` (what is sent, and a bad answer) and `apps/customer/test/ride_place_test.dart` (the page, in both languages and nine sizes).
