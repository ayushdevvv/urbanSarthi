# UrbanSaarthi update, December 2026

## Before you deploy

1. Add these lines to `backend/.env` on the server. Use letters and numbers only in the password.

       AUTHORITY_PASSWORD=choose-your-own
       IOT_SHARE_GPS=true

   The second line is optional: it puts the sensor's GPS route on the public heatmap. Keep comments off these lines.

   Without a password the authority pages are view-only for everybody.
2. Deploy the backend and the frontend together. The new pages need the new API.
3. No database change is needed, and the ESP32 does not need re-flashing.

`UPDATE-AWS.md` has the commands.

## Fixed

- **Open authority pages.** Anyone could change alerts and approve plans. Changes now need the password. "View the judge demo" opens the same pages without a password, and nothing can be changed there.
- **Shared trips.** Every visitor saw everyone's trips. Each browser now sees only its own, and a trip is saved only when the person presses Save.
- **"Connection attempt timed out".** Some calls gave up after a quarter of a second. They now wait as long as the page allows.
- **Roads, stops and nearby places** use a corrected OpenStreetMap search with a 24-hour cache and a second source.
- **Made-up numbers.** The assistant and several pages showed invented figures such as "-12.4%". They now show a measured result, or say that the source did not answer.
- **Air quality** uses India's CPCB scale everywhere.
- **Reports** get a number the citizen can track, and staff can confirm and close them.

## Signal plans are now measured

All 12 plans were run in Eclipse SUMO against fixed 42/42 second timing: one hour, five random seeds each, on a sample 4 x 4 road grid. Change in average wait:

| Plan | Wait | Plan | Wait |
|---|---|---|---|
| Adaptive peak | -28.1% | Freight | +4.0% |
| Bus priority | -24.4% | Rainy | +5.4% |
| Evening rush | -14.3% | Event exit | +6.5% |
| Balanced | -14.1% | School zone | +10.2% |
| Morning rush | -11.5% | Market | +15.8% |
| Late night | -0.9% | Off-peak | +32.7% |

Six plans make waiting worse. The app says so. Repeat the test with
`python backend/app/ml/traffic_simulation/06_compare_signal_plans.py`.

## New

Metro planner for Delhi and Lucknow, custom signal timings, replay of recorded sensor drives, Alerts page, "page not found" page, bottom menu on phones, dark mode that is remembered, and Hindi written as full sentences.

Custom timings need SUMO on the server: `backend/.venv/bin/pip install -r backend/requirements-sumo.txt`. The 12 ready plans work without it.

## Removed

Analytics and Data Sources pages (old links open the overview), about 45 unused frontend files, and duplicate backend files that were never loaded.

## Tests

- Frontend: `npm test` passes, and the build passes.
- Backend: 73 pass. 14 fail and 4 files do not load, exactly as in the version you sent. They test functions that are not in this project, or need the AI model packages.
- The API was also run in production mode on PostgreSQL 16, including sign-in, reports and sensor posts.
- Not tested: live map, route, air and traffic services, vehicle counting on a real photo or video, a real ESP32, and your AWS and Vercel setup.
