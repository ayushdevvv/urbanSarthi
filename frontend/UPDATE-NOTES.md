# UrbanSaarthi frontend update
Replace the repository frontend directory with this directory. Keep Vercel VITE_API_URL=https://urbansaarthi-api.duckdns.org/api/v1 and redeploy. No backend or firmware replacement required for UI changes.

GPS coordinates are deliberately removed by the existing backend unless IOT_SHARE_GPS=true. Enable only for consented vehicle locations, not private home locations. New samples only; existing stripped coordinates cannot be recovered. The map never fabricates locations. GPS speed requires a valid fresh fix from firmware.

Vehicle profiles request preference-weighted road routes, not certified bus/van restrictions or actual scheduled routes. Providers can return the same road if appropriate. Non-car emissions are unavailable rather than using a passenger-car proxy. Existing advanced intelligence uses separate enrolled-device APIs.

Validation: modified JSX/JS parsed successfully; public routing, signal motion and traffic engine tests passed. Full workspace smoke test stops at pre-existing authority profile logo assertion. Full Vite build unavailable because npm dependencies could not be fetched in this environment.
