# Build and validation record

Validation performed for the Wi-Fi provisioning release:

- Backend mobile-intelligence, API, routing-preference and transit configuration tests: **14 passed**.
- Python backend compilation: passed.
- Fresh Alembic migration upgrade to `d4e7b6a91c20`: passed; the new `claim_code_hash`, `claim_expires_at`, `claim_used_at` and `setup_ap_ssid` columns were verified in the test database.
- Frontend smoke suite (`npm test`): passed, including the mobile sensor-network and route preference checks.
- Lightsail Docker Compose YAML and PlatformIO project configuration parse checks: passed.

Environment limitations:

- `npm ci` timed out while reaching the package registry, so a Vite production bundle could not be run in this environment.
- PlatformIO/Arduino CLI is not installed here, so the ESP32 source was not compiler-tested or flashed onto a physical board.
- The full legacy backend test collection still contains unrelated imports for model/service symbols that are not present in the supplied source (`PriorityQueueItem`, legacy SUMO helpers and a legacy traffic-simulation helper). The focused 14-test set for API, mobile intelligence and route preferences passes.
- A fresh SQLite migration was verified. Before production, run the Alembic migration against a backup/staging copy of the actual PostgreSQL database.

Do not treat these checks as proof of physical sensor calibration or a deployed AWS instance. Confirm UART pin mapping, device-specific secrets, TLS hostname/certificate and sensor values on the target hardware before public deployment.
