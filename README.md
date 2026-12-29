# Fallline · Whistler Blackcomb

**[Open Fallline](https://lilyzhang183.github.io/fallline-whistler/)** · [Plan with everything open](https://lilyzhang183.github.io/fallline-whistler/#plan) · [Explore slope angles](https://lilyzhang183.github.io/fallline-whistler/#slopes)

An independent ski planner for Whistler and Blackcomb. Open the link in Safari on iPhone or in a desktop browser. No sign-in is required.

## Checking conditions

Fallline checks the [Whistler Blackcomb terrain and lift report](https://www.whistlerblackcomb.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx) at launch and every five minutes while the tab is visible. It checks again on return if an update is due. The resort publishes on its own schedule. Tap the timestamp beside **Mountain status** to see the last successful check, refresh now or open the official sources.

| Status | Meaning |
| --- | --- |
| Live | The resort report has been verified this session and its timestamp is at most 15 minutes old. |
| Stale | The resort timestamp is more than 15 minutes old. A successful download alone cannot make it fresh. |
| Offline | The latest check failed or the device lost connectivity. The last available report stays on screen. |
| Saved | A cached or imported report awaits verification. |
| Demo | Historical example only. Use it to explore the app. |

The report covers lift operations, available wait times, trail status and grooming. A dash means a wait is unknown. Check the [snow and weather report](https://www.whistlerblackcomb.com/the-mountain/mountain-conditions/snow-and-weather-report.aspx) separately. Always follow posted signs, closures and patrol instructions.

## Reading the map

Open runs have a continuous light blue line with a dark edge. Groomed open runs have a striped teal line. Closed runs use dashed red lines. Closed areas use red hatching. **Map layers → Difficulty colors** switches the trails back to difficulty colors. A closure takes priority over grooming.

**Explore → Bowls** groups reports by bowl. Tap an outline to see median slope, the slope reached by the steepest 10% of samples and the sampled elevation range. Tap again within the area, or use **Inspect bowl slopes**, to check an individual spot. The 25 m terrain grid can miss abrupt changes. Estimates describe the ground, and the pitch along a particular ski line may differ.

The map includes 16 bowls linked to the resort report and six more under **No report**. These six have geographic outlines only and do not count toward reported totals or routing. Ego and Lakeside have location pins only. Bean and T-Bar have report entries without reliable map locations. Outlines from [OpenSkiData](https://www.openskidata.org/) and [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) are approximate. They do not establish access or an official boundary. A route through a bowl is one example. The credits menu includes an adapted map data download.

## Routes and recording

**Plan a lap → Resort report** checks current departures against Pacific time each minute and recalculates when conditions change. The planner uses reported lift hours as an estimated operating window, checks last exits and warns when it cannot find a mapped return to the valley under your settings. Check the status and timestamp before relying on a preview. For a planning example, choose **Assume all open** and go from Roundhouse Lodge to 7th Heaven summit. This mode ignores closures, operating hours and reported waits.

Saved plans stay in the browser. **Plan a lap → Saved → Export plans** exports all saved plans together. The browser needs the screen awake and the tab visible for GPS recording. A hidden tab or a gap of 30 seconds without reliable GPS starts a new segment so the missing section does not count as a run. Export your GPX before closing the tab. A GPX can include private location data.

## Hosting

GitHub Pages serves the map and planner from `index.html` on the `gh-pages` branch. A separate Fallline service reads the resort's public status page and returns just the report data. The browser requests the same URL for everyone, without including GPS tracks, saved plans or cookies. The service may reuse a response for up to a minute. See the app for terrain and map credits.

The `main` branch also includes the conditions adapter and the offline tests. The hosted worker calls `conditions(request)` from `service/conditions.mjs` at `/api/conditions`. It accepts no user-configured upstream URL. To run the tests with Node.js 20 or newer, use `node --test tests/*test.cjs` from the repository root.
