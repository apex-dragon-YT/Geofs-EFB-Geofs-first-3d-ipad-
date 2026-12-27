# Apexdragon_YT EFB for GeoFS

A cockpit tablet for GeoFS with a moving map, weather, radar, airport info and autopilot.

For flight simulation only. Never use it for real-world flying.

## Install

1. Install the **Tampermonkey** extension in your browser.
2. Create a new script, delete what's there, paste in `geofs-efb-tablet.user.js` and save.
3. If it doesn't run, allow user scripts for Tampermonkey in your browser's extension settings.
4. Reload GeoFS. The tablet appears on screen.

## Basics

- **Move it:** drag the top bar.
- **Zoom:** **+** and **−**.
- **Look ahead:** drag or swipe the map. Tap **⌖** to return to your plane.
- **Size:** makes the tablet smaller or bigger.
- **✕:** collapses it to a small **EFB** button. Drag that anywhere, and click it to reopen.
- **Shift + I:** hide or show the tablet.

The map shows your path, your GeoFS flight plan (dashed green), nearby airports and other players.

## Pin it in the cockpit

Do this **parked, with the plane level**.

1. Go to cockpit view and look where you want the tablet.
2. Drag it into place, then **Shift + click 1** (or **2**) to save that spot.
3. Click **1** or **2** to jump to a saved spot.

- **Adjust:** move it (X, Y, Z), turn or tilt it, or press **Face me**.
- **Free** (or **Shift + F**): unpins it.
- **Lock:** freezes a pinned tablet on your screen. **Unlock** releases it.
- **◀ EFB / EFB ▶:** the tablet is out of view. Look that way.

In outside views, a pinned tablet is hidden. To move a saved spot, press **Free**, drag it, then **Shift + click** its number.

## Pages

- **WX:** decoded METARs and stations within 100 nm. Green is fine, yellow is poor, red is severe.
- **RDR:** radar view. **+** and **−** set the range (20 to 160 nm).
- **APT:** frequencies and runways for the nearest airport, and your destination.
- **AP:** GeoFS's own autopilot bar, inside the tablet. Close the page to send it back to the top.

## Good to know

- **RDR shows real-world rain**, not necessarily what GeoFS draws. Black can also mean no radar coverage.
- **APT uses real-world data**, which may differ from GeoFS ATC.
- Reloading the page clears your recorded path. Saved cockpit spots stay.

## Credits

Map © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · Radar: [RainViewer](https://www.rainviewer.com/) · Airport data: [OurAirports](https://ourairports.com/) · Weather reports: GeoFS

Built by Apexdragon_YT with AI help (Claude).

© 2026 Apexdragon_YT. All rights reserved. Personal use only. Please don't modify, re-upload or claim this as your own without permission.<img width="1636" height="967" alt="Screenshot 2026-12-27 123141" src="https://github.com/user-attachments/assets/b809c6c7-d890-45d4-ab0d-5b37d6c357ad" />
<img width="1632" height="963" alt="Screenshot 2026-12-27 123131" src="https://github.com/user-attachments/assets/8f505de0-292b-4dd4-aa80-f6a32362c07b" />
<img width="1635" height="975" alt="Screenshot 2026-12-27 123108" src="https://github.com/user-attachments/assets/af04f7fe-13fc-42c1-aa66-8bf426735ecc" />
<img width="1642" height="966" alt="Screenshot 2026-12-27 123040" src="https://github.com/user-attachments/assets/3a1e45ad-0b60-4dce-9cab-2bb4579dbb53" />
