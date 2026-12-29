# Fallline for iPhone

This Xcode project for iOS 17 and later uses the iPhone’s built-in GPS to record a ski day. The recorder works independently of the bundled Whistler Blackcomb map. Your recordings stay on your phone. No Fallline account, map key or server is required.

**Start with [iPhone Setup](iPhone%20Setup.html)** for the installation and short outdoor test. This project needs a signed build and a physical iPhone test. The automated checks use simulated locations.

## Put your own Fallline on your iPhone

1. On the Mac, install [Xcode](https://apps.apple.com/ca/app/xcode/id497799835) with iOS support. Use Xcode 16 or newer with support for your phone’s iOS version. Open it once to finish setup. Add your Apple Account in **Xcode → Settings → Accounts** or **Apple Accounts**.
2. Keep the whole project folder together. If you downloaded the ZIP, double-click it on the Mac first. Open **Fallline.xcodeproj**. No packages, server or map key are needed.
3. Select the blue **Fallline** project in the left sidebar. Under **Targets**, choose **Fallline → Signing & Capabilities**. Leave automatic signing on and select your team. A free **Personal Team** can install on your own device. If Xcode reports the bundle identifier is taken, change its last component to a unique string. Keep it the same for future installs.
4. Connect and unlock your iPhone, pair it with your Mac and select it as the run destination next to the Fallline scheme. If prompted, read [Apple’s Developer Mode guidance](https://developer.apple.com/documentation/xcode/enabling-developer-mode-on-a-device) and decide whether to enable it in **Settings → Privacy & Security → Developer Mode**. This is required for a local development build. It reduces device security and involves a restart and confirmation.
5. Choose **Product → Run** (⌘R). After installation, stop the debugging session, unplug the cable and reopen Fallline from your iPhone Home Screen. The Mac can stay home. [Apple’s device instructions](https://developer.apple.com/documentation/xcode/running-your-app-on-simulated-or-physical-devices).

**Before your trip** check that Fallline opens. [Free Personal Team signing expires after seven days](https://developer.apple.com/help/account/basics/about-your-developer-account/). Rebuild and install again with the same team and identifier. Export important days before deleting the app or changing its identity.

## Switch map views

Drag the map with one finger. Spread two fingers to zoom in or pinch to zoom out. Lift one finger to keep panning. You can start on a weather, snow or camera pin. Tap a pin to open it. Use the same gestures on **Slopes**. On a Mac, pinch or scroll over the map to zoom and drag to pan.

In portrait, **Map**, **Guide**, **Record**, **Plan** and **My day** sit in one floating bar. While viewing a map, tap the first button or the stacked layers icon. Choose **Trails**, **Snow**, **Weather**, **Cams** or **Slopes**. The first button shows the current view. In the wide layout, the five maps stay in the header.

Tap the Whistler clock or the daylight row in **Guide** for sunrise, sunset, civil twilight and the time to the next sunrise or sunset. The sky and base map follow Whistler time, even if you’re planning for another hour or viewing a saved report. Status markers and the slope scale keep their colors.

The app calculates sunlight times on the device for Whistler Village (50.11285° N, 122.95333° W) using [solar position equations](https://gml.noaa.gov/grad/solcalc/calcdetails.html) and [standard horizon definitions](https://aa.usno.navy.mil/faq/RST_defs). It uses the Vancouver calendar and accounts for [BC’s March 2026 time change](https://news.gov.bc.ca/releases/2026AG0013-000209). It needs an accurate device clock and no GPS permission. Times assume a clear, level horizon. Ridgelines and clouds can shorten direct sunlight. Check reported operating hours separately.

**Guide** shows resort snow totals, freezing level, available weather, reported openings and links to the map layers. Check the report time and status. Counts use reported openings even when planning with **Assume all open**. Tap **Map** to return to your previous spot. A layer link keeps your selected run or pinned point. Selecting a lift, trail or bowl list resets the search and shows both mountains.

Tap the account icon to manage the blue dot and your ski day. **Data & privacy** and **Sign in or create account** open the Fallline web account in your browser. Use a username and a password with at least 15 characters. Save your one-time recovery code privately. Opening these links doesn't upload recordings. Browser settings apply to the web session.

- Tap **Locate me** once. While the map is following you, tap **Snow**, **Weather** or **Cams** to check your area. Pan to browse elsewhere. Tap **Recenter** to follow again or **Stop** to clear the location. Recording and sharing have separate controls.
- In **Trails**, search or tap the heart for saved items. Tap the sliders to filter by status, sort lifts or choose a difficulty. Tap them again to collapse the filters. The number on the button counts active choices. **Clear filters** resets them.
- On the trail map, tap the stacked layers and choose **Map details**. In the wide layout, the icon opens these controls directly. On phones the panel includes zoom and fit controls. On short screens it also holds the map key. Use the expand button to give the map more space.

Select a run in **Trails**, tap **Snow** and choose **Lower** where available. Switch to **Weather** to see hourly readings for that section. In **Cams**, open the nearby camera and choose **Back to pin**. The tilted map keeps your zoom and location. **Slopes** uses an overhead map and carries the same terrain point. Selecting a new point replaces the old pin.

Open **Snow report** for resort totals and the forecast freezing level. In **Weather**, the Whistler list shows resort stations. Pins marked with ~ show Blackcomb model estimates when recent data is available. A camera image loads when you select a camera.

## Snow quality estimates

Tap **Snow** in the map picker. Compare Whistler Peak, Roundhouse, Pig Alley, Whistler Village, Rendezvous, Glacier Creek and Blackcomb Base. Tap the terrain for a local estimate, including off marked runs. From a run, open **Snow here** to switch between **Upper**, **Middle** and **Lower** where available. These sample 10%, 50% and 90% of the longest mapped section. It must span at least 180 m with at least 75 m of fall between the samples.

Expand **How we estimated this** to see which observations support the estimate and what is uncertain. Blackcomb combines Whistler station temperatures with local model estimates when available. Local wind, tree cover, crowds, clouds and overnight freezing can change how snow skis. The estimates have not been verified against on-slope texture observations. Check posted signs and closures separately.

The estimate is calculated on the phone. It uses the resort surface and snowfall reports, air temperature by elevation, wind, potential sun and confirmed grooming where available. The weather feed checks every five minutes while this panel is visible and needs an internet connection. The phone does not send your selected points to the weather service.

## Hourly weather and observations

Tap a location in **Snow**, then choose **Hourly weather**. Drag the slider to check an hour in the past day. The snow estimate and closures stay on the latest report. Under **Weather**, open **Check the model** to compare recorded and modelled valley temperatures. Each series has its own timestamps. Hourly totals cover the preceding hour.

- **Observed** comes from [Whistler Nesters, 662 m](https://api.weather.gc.ca/collections/swob-realtime). These valley readings include air temperature, relative humidity, wet bulb, rain, precipitation and snow depth as available. The precipitation and rain gauges are independent. Contains information licenced under the [Data Server End-use Licence of Environment and Climate Change Canada](https://eccc-msc.github.io/open-data/en/licence/).
- **Model** uses the experimental 1 km GEM HRDPS West model through [Open-Meteo](https://open-meteo.com/en/docs/gem-api), adapted under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Twenty fixed locations cover both mountains and the valley. Model values are hourly, with new model runs typically twice daily. They can miss local wind, precipitation phase and cloud. The public app uses the [free non-commercial API](https://open-meteo.com/en/terms). If the service returns readings without the model, the app can query Open-Meteo directly with the same fixed points. The provider sees the connecting IP address. No selected location, account, cookies or GPS track is sent.
- **Snow quality** is a conditional estimate wherever there is snow. Matching air temperature at a station does not establish the accuracy of a snow texture estimate. The app has no direct measurements of surface hardness or liquid water on each slope.

## Check snow and cameras

Open **Weather** or **Cams** in the map picker. Select a temperature pin for the reading at that station or a camera pin for a mountain view. Check the report and image timestamps. Cameras may update less often than the report.

The panel requests public conditions when you open it and checks again every five minutes while open. Snow updates and camera images need internet access. Neither requires location permission. If a camera is unavailable, check the [resort’s camera page](https://www.whistlerblackcomb.com/the-mountain/mountain-conditions/mountain-cams.aspx).

## Find yourself without recording

Open **Trails** or **Slopes** and tap **Locate me**. When iOS asks, allow location while using the app. Precise Location gives a better estimate. If permission was denied, check **Settings → Privacy & Security → Location Services → Fallline**. Try this outdoors while stopped. The map only covers Whistler Blackcomb.

Your live map position stays on the phone. This action creates no recording, sends no location to the resort, and stops requesting position while Fallline is in the background. Returning to the app can resume the map locator. A separate recording that you started with **Record** can continue while locked.

## Try a short walk with the screen locked

1. Outdoors, open **Record → Start recording**. Choose **While Using the App** with **Precise Location** on. If needed, check [Location Services](https://support.apple.com/en-us/102647) in **Settings → Privacy & Security**. The app does not request Always access.
2. Wait for **Ready to lock** and a displayed accuracy estimate. Walk a few metres to get a fix if needed. Press the side button to lock your iPhone. Keep the app running. Walk for two or three minutes, ideally around a corner. The test needs movement because stationary fixes are filtered.
3. Unlock, return to **Record** and check that the background point count is above zero and distance increased. The count measures points written while the app was in the background, which includes switching apps. **Done** returns to the map while recording continues. The top bar reopens the recorder.
4. Try **Pause**, walk a little, and **Resume**. Wait for a new fix. Use **Finish → Finish & save** while stopped. The green dot is your start, orange is your finish and the pause should leave a gap. Confirm that the saved day reopens after quitting and relaunching the app.
5. Tap **Share GPX** to AirDrop the file to your Mac or **Save GPX to Files**. Open it on the Mac in **My day → Import GPX**. A GPX file contains precise coordinates and times. Only send it to people or devices you trust.

If the background point count stays at zero, check the permission, confirm you opened the installed app from the Home Screen, get a good fix outdoors, and repeat the walk. In the target settings verify **Background Modes → Location updates**. Use a tested alternative until the walk passes. Never use a simulator as proof of locked-screen behavior.

## Read your stats

The recorder shows current, average and peak GPS speed in km/h. Speed is estimated from the horizontal distance between accepted points and can spike with poor reception. A dash means a reading is unavailable. Distance and speed include lift rides. Average speed includes stops between points in the same segment.

**Pause** stops GPS. **Resume** begins a separate segment and rejects old fixes from before you resumed. A signal interruption or a gap of 30 seconds between usable location readings also starts a new segment. Distance, speed, track time and vertical exclude the jump between segments. The recording timer shows all time when recording was on, including periods spent waiting for GPS.

Each descent of at least 30 m counts as one run after a 12 m climb or the end of a segment. Ground elevation places the route on the map. Measured altitude determines recorded vertical.

## Review a day or move it to the web

Choose **Record → Saved days**. Pick a day and use **Open in My day** for local replay. In Whistler, drag the slider and tap the terrain angle at any map-covered point. **Slopes** also lets you inspect unmarked terrain. Terrain comes from a 25 m grid. It can miss small features and cliffs. Check status, posted signs and patrol instructions before skiing.

To review your recording in the web app, choose **Save GPX to Files**. Open Fallline in your browser, choose **My day → Import GPX**, then select the file. Review the day before saving any account summary. There is no automatic upload or account sync from the native recorder. The GPX contains your precise route and times.

**Trails → Refresh** requests the public resort report when you have internet. Check its timestamp. **Demo** is historical data. **Plan a lap** supports time previews and an all-open scenario. Preview routes can include closed terrain. The [resort report](https://www.whistlerblackcomb.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx), official signs and patrol instructions take precedence.

## Privacy and limits

The recorder uses [Apple’s background location API](https://developer.apple.com/documentation/corelocation/cllocationmanager/allowsbackgroundlocationupdates) only after you start or resume in the foreground. iOS may show a location indicator. A locked screen is fine. Force-quitting, restarting, running out of battery or iOS terminating the app stops recording. Start a new recording manually after an interruption. A partial recording with saved points can be found under Saved days. There is a 60,000-point limit per recording.

Points are written to a local app folder excluded from device backups. The file protection setting allows writes while the phone is locked after the first unlock. No location is sent to the resort. There is no automatic Mac sync. Opening Snow, Weather or Cams contacts the Fallline snow service. Selecting a camera requests the image from its host. The snow request uses a fixed public address with no credentials, GPS coordinates or recording data. Resort report refreshes and external links also use the internet. Reports, favourites and line times may persist locally. Use **Delete recording** to remove the app’s saved copy. Close any open replay in My day separately. Exported copies remain where you put them.

## Offline verification

The Mac Swift checks validate the recorder, recovery, GPX export, speed, pauses and simulated background points. A physical iPhone is still needed to verify permissions, real background delivery, battery usage and sharing.

The optional offline test runs with the Mac Swift compiler from this directory. It checks fix filtering, pauses, incomplete writes, deletion, GPX segments and the same three-run sample used by the Mac demo. Verification/Example.gpx uses synthetic times and contains no personal route.

    swiftc Fallline/Trip.swift Verification/main.swift -o "$TMPDIR/FalllineCheck"
    "$TMPDIR/FalllineCheck"

The second offline test supplies generated Core Location points to the recording logic for eight simulated hours. It also checks permission denial, loss of precise access, pausing and recovery. It never starts the phone or Mac GPS. The exported synthetic track imported into the original Mac interface with 7,203 points, 24 runs and 14,400 m of descent.

    swiftc -parse-as-library Fallline/Trip.swift Fallline/Recorder.swift Verification/RecorderCheck.swift -o "$TMPDIR/FalllineRecorderCheck"
    "$TMPDIR/FalllineRecorderCheck"

The snow test uses a local JSON fixture. It checks the public request, malformed responses, repeated taps, reload interruption and offline errors without accessing the network.

    swiftc -parse-as-library Fallline/Trip.swift Fallline/Recorder.swift Fallline/RecorderView.swift Fallline/MapBridge.swift Verification/SnowCheck.swift -o "$TMPDIR/FalllineSnowCheck"
    "$TMPDIR/FalllineSnowCheck"

The foreground map locator has a separate offline test. It uses a synthetic location feed and checks permission transitions, stale fixes, request identifiers, stopping in the background, and errors.

    swiftc -parse-as-library Fallline/Trip.swift Fallline/Recorder.swift Fallline/RecorderView.swift Fallline/MapBridge.swift Verification/LocatorCheck.swift -o "$TMPDIR/FalllineLocatorCheck"
    "$TMPDIR/FalllineLocatorCheck"

## Attribution

The [OpenSkiData](https://www.openskidata.org/) extract from December 27, 2026 is included in the map resource and can be saved via Map & sources. Its coordinates are metres in a rotated local plane. The file includes the inverse projection and the adapted database under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). Data from OpenSkiData / [OpenSkiMap.org](https://openskimap.org/), © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL), Skimap.org, Who’s On First, © Mapterhorn.

The rendered relief and elevation grid use [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) accessed December 27, 2026. Canada terrain data contains information licensed under the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada). See [terrain attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). The resort status snapshot is separate from this open geographic dataset.
