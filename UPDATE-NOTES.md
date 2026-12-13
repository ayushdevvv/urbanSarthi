# UrbanSaarthi frontend update
Replace the repository frontend directory with this directory. Keep Vercel VITE_API_URL=https://urbansaarthi-api.duckdns.org/api/v1 and redeploy. No backend or firmware replacement required for UI changes.

GPS coordinates are deliberately removed by the existing backend unless IOT_SHARE_GPS=true. Enable only for consented vehicle locations, not private home locations. New samples only; existing stripped coordinates cannot be recovered. The map never fabricates locations. GPS speed requires a valid fresh fix from firmware.

Vehicle profiles request preference-weighted road routes, not certified bus/van restrictions or actual scheduled routes. Providers can return the same road if appropriate. Non-car emissions are unavailable rather than using a passenger-car proxy. Existing advanced intelligence uses separate enrolled-device APIs.

Validation: modified JSX/JS parsed successfully; public routing, signal motion and traffic engine tests passed. Full workspace smoke test stops at pre-existing authority profile logo assertion. Full Vite build unavailable because npm dependencies could not be fetched in this environment.

Signal Plans update: the Signal Plans page now has its own 3D signal control room, separate from the city scene in Traffic Simulation. Dark glass roads with neon edges, light pod vehicles that queue at red and move on green, oversized signal heads with bloom glow, LED countdown boards, glowing stop lines and light pools, and a phase ring in the middle of the junction. Camera views: Hero, Top, Signal, Driver, Orbit. Below it are live signal heads and a cycle timeline that follow the selected plan. New files: pages/authority/SignalStage3D.jsx, pages/authority/signal-plans-premium.css, services/signal3d/signalScene.js. Changed: SignalPlansPage.jsx. The earlier signal head upgrades in services/traffic3d also remain for Traffic Simulation.
