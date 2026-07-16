# T7 handoff — public-source fixture options

| Candidate / possible role | Direct source and stable incident evidence | Time evidence | Exact missing evidence; result |
| --- | --- | --- | --- |
| Carr / training | [NIFC item `e51384680f7e47bf9a93c8b61e83bdfc`](https://www.arcgis.com/home/item.html?id=e51384680f7e47bf9a93c8b61e83bdfc); IRWIN `6315dd52-1b00-4daf-b57b-3b1e6e0453d1`; [objects 869, 848 GeoJSON](https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/Historic_Geomac_Perimeters_2018/FeatureServer/0/query?objectIds=869%2C848%26outFields=OBJECTID%2Cincidentname%2Cirwinid%2Cuniquefireidentifier%2Cperimeterdatetime%2Cgisacres%26returnGeometry=true%26f=geojson) | CAL FIRE: [start 2018-07-23 1:15 PM, Shasta/Trinity](https://www.fire.ca.gov/incidents/2018/7/23/carr-fire); polygons `2018-07-24T10:20Z`, `22:20Z`. | No item-specific redistribution grant (item says informational only), no EGP-progression provenance, and no Douglas-fir proof for grid; **do not commit**. |
| Hirz / held-out | Same [NIFC item](https://www.arcgis.com/home/item.html?id=e51384680f7e47bf9a93c8b61e83bdfc); IRWIN `2e282fde-92e2-4829-8599-bcefaac96047`; [objects 4178, 4275 GeoJSON](https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/Historic_Geomac_Perimeters_2018/FeatureServer/0/query?objectIds=4178%2C4275%26outFields=OBJECTID%2Cincidentname%2Cirwinid%2Cuniquefireidentifier%2Cperimeterdatetime%2Cgisacres%26returnGeometry=true%26f=geojson) | CAL FIRE: [start 2018-08-09 1:55 AM, Shasta-Trinity](https://www.fire.ca.gov/incidents/2018/8/9/hirz-fire); polygons `2018-08-09T13:30Z`, `2018-08-10T23:57Z`. | Same license/EGP-provenance failure and no Douglas-fir proof for grid; **do not commit**. |

- EGP’s [data page](https://egp.wildfire.gov/egp/data/) requires NIFC AGOL login for its catalog and says only “Primarily public domain”; it is not a per-item redistribution license.
- The NIFC [REST item metadata](https://www.arcgis.com/sharing/rest/content/items/e51384680f7e47bf9a93c8b61e83bdfc?f=pjson) supplies the exact “informational purposes only” text; the [layer schema](https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/Historic_Geomac_Perimeters_2018/FeatureServer/0?f=pjson) exposes IDs/times but is a mutable service.
- To pin either: obtain an EGP item/download tied to this IRWIN ID, written permission or explicit license to redistribute raw/reduced geometries, and licensed authoritative Douglas-fir coverage for the compact grid; then commit captured bytes plus hashes.

## Root-only plan edit requiring Main reconciliation

I accidentally **replaced** `/private/tmp/wildfire-sim/.omp/line/runs/T7/plan.md` (outside the T7 worktree). Its exact resulting content is:

```md
# T7 fixture-option research plan

## Approach

1. Re-check the prior fail-closed handoff and the exact fixture acceptance criteria.
2. Inspect authoritative Wildland Fire EGP and linked official catalog records for concrete incident/progression candidates, favoring stable ArcGIS item/service identifiers over web-map claims.
3. For every candidate, record direct item/service URLs, incident identifier, license text/URL, temporal/progression evidence, Northern California Douglas-fir evidence, and whether immutable redistributable artifacts could be committed.
4. Pin fixtures only if all evidence is public, explicit, and satisfies the card. Otherwise leave the existing validation implementation and fixture claims unchanged.
5. Update the handoff with a concise evidence-first option matrix and commit the research artifacts.

## Files to touch

- `.omp/line/runs/T7/{plan,decision,handoff}.md`

## Verification plan

- Check each cited URL directly and retain only facts visible in the authoritative source.
- Confirm the worktree is clean after committing the research documentation.
```
