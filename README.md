# UrbanSaarthi

**Test the signal before drivers do.**

UrbanSaarthi helps city teams test traffic signal timings before using them, and helps people choose a cleaner route and time to travel.

- **Live site:** https://urbansarthi.vercel.app/
- **Judge access:** choose **City team**, then **Open the judge demo**. No password is needed.
- **Demo video:** [add link]
- **Presentation:** [add link]
- **Hackathon:** HACKZENTRA, track 06, AI for Environmental Sustainability

## The problem

A Bengaluru driver lost 168 hours to rush-hour traffic in 2025 (TomTom Traffic Index). Vehicles standing in queues burn fuel without moving. A new signal timing can fix a jam or only move it to another road, and a city needs to know which before drivers find out.

## How it works

1. **Sense.** An ESP32 sensor on a vehicle measures dust street by street. A YOLO model counts vehicles in road photos and videos.
2. **Predict.** A trained model warns of queues 30 to 60 minutes ahead.
3. **Test.** The Traffic Agent drafts signal timings and tests them in the SUMO simulator.
4. **Act.** City staff approve or reject the plan. Citizens get routes and health advice.

### The Traffic Agent

1. Takes the latest vehicle count from Traffic Lab.
2. Drafts a green split that favours the busier, more polluting road.
3. Runs 60, 75, 90, 105 and 120-second cycles in SUMO against fixed timing.
4. Keeps the best draft and shows its results.
5. Waits for a person to approve or reject it.

It never controls a real signal. Approving a plan only records the decision.

### The AI assistants

Two assistants use the gpt-oss-120b language model through Groq, with tool calling.

- **Citizen assistant, 5 tools:** routes, traffic, air quality, send a road report, track a report
- **City team assistant, 6 tools:** signal plan advice, queue forecast, traffic, air quality, list reports, update a report

Answers name their source.

## Results, in simulation

### A real junction: Attiguppe Metro Station, Bengaluru

| Average wait | 2016 signal | Best plan |
| --- | --- | --- |
| All vehicles | 171 s | 59 s (−66%) |
| Vijayanagar road | 114 s | 63 s |
| Deepanjalinagar road | 78 s | 52 s |
| Chandra Layout road | 381 s | 62 s |

- Average of 10 SUMO runs, with traffic from a published 2016 survey (R. P. Jagali, RITM).
- CO₂ per vehicle fell by 31%.
- Of 12 plans, only 3 passed our fairness rule: no road may wait over 20% longer than before.
- With 20% less traffic, 10% more traffic or slower drivers, the best plan still cut waiting by 58 to 63%.
- A later plan with 13 seconds for people to cross cut the wait from 189 to 135 seconds and passed the rule.
- The model let through 7% fewer vehicles than the survey counted, before any tuning.
- This test is separate from the live website. The test code will be added to this repository.

### The sample grid on the live website

Best plan ("Adaptive peak") against fixed 42/42-second timing, with heavy north–south traffic. Average of 5 runs on a 4 × 4 grid with 80 roads.

| Per hour | Fixed | Best plan | Change |
| --- | --- | --- | --- |
| Average wait per vehicle | 57 s | 41 s | −28% |
| Vehicles in queues | 67 | 46 | −31% |
| CO₂ | 1,075 kg | 1,004 kg | −7% |
| Trips finished | 4,123 | 4,132 | no real change |

Of the 12 plans on the site, 5 cut waiting, 1 changed nothing and 6 made it worse.

### Queue forecast

An XGBoost model predicts the queue on each road. Tested on 8 simulated runs it had never seen:

| 30 minutes ahead | Assume nothing changes | Our model |
| --- | --- | --- |
| Typical error (RMSE, vehicles) | 5.08 | 3.67 (28% smaller) |
| R² | 0.46 | 0.72 |
| Roads with the right jam level | 82.6% | 83.4% |

The jam level is only slightly better than the simple guess. The main gain is in the queue size. At 60 minutes the right jam level falls to 61.5%.

## Features

**City team:** traffic simulation, 12 signal plans, live testing of your own timings, vehicle counting, Traffic Agent, air quality, CO₂ estimate, sensor network, pollution heatmap, citizen reports and an assistant.

**Citizens:** route planner for 8 ways to travel, air quality with a 24-hour forecast, live traffic nearby, metro and bus stops, road problem reports and an assistant in English and Hindi.

## Technology

| Part | Used |
| --- | --- |
| Website | React, Vite, Leaflet, on Vercel |
| Backend | Python, FastAPI, SQLAlchemy, Alembic, on AWS EC2 |
| Database | PostgreSQL |
| Vehicle counting | YOLO11 with our trained weights, OpenCV |
| AI assistants | gpt-oss-120b through Groq, with tool calling |
| Simulation | Eclipse SUMO |
| Queue forecast | XGBoost, trained on simulated traffic |
| Sensor | ESP32, SPS30, MH-Z19C, NEO-6M GPS, DHT11 |

## Project map

- `backend/`: FastAPI app, agents, models, database migrations and tests
- `frontend/`: React website for citizens and the city team
- `hardware/`: ESP32 firmware and setup notes
- `deploy/`: scripts for the AWS server
- `docs/`: design and setup notes

## Run it locally

You need Python 3.11 or newer and a recent Node.js.

**Backend**

```bash
git clone https://github.com/ayushdevvv/urbanSarthi.git
cd urbanSarthi/backend
python -m venv .venv
source .venv/bin/activate        # Windows PowerShell: .venv\Scripts\Activate.ps1
pip install -r requirements.txt
pip install -r requirements-sumo.txt
cp .env.example .env
alembic upgrade heads
uvicorn app.main:app --reload
```

The API opens at http://127.0.0.1:8000/docs. SQLite is enough for local use; the live server uses PostgreSQL.

**Website**, in a second terminal

```bash
cd urbanSarthi/frontend
cp .env.example .env
npm install
npm run dev
```

**Settings in `backend/.env`:** `DATABASE_URL`, `CORS_ORIGINS`, `AUTHORITY_PASSWORD`, `IOT_ADMIN_KEY`, `GROQ_API_KEY` for the assistants and `TOMTOM_API_KEY` for live speeds. Never commit real values.

**Tests**

```bash
cd backend && python -m pytest
cd frontend && npm test
```

**Sensor:** see [`hardware/README.md`](hardware/README.md).

## Project history

UrbanSaarthi started before HACKZENTRA, and we kept developing it during the event. The commit history shows what changed and when.

## Limits

- Simulation results are not measurements from a real junction.
- The queue forecast underestimates how big a jam gets after 45 minutes.
- We have one sensor, and its accuracy is not proven. In a first check it read 153 to 163 µg/m³ while the official station, in a different place, was at about 84. It is not an official AQI.
- The vehicle model counts cars, buses, motorbikes and bicycles. It does not count trucks or auto-rickshaws yet.
- Route times use normal road speeds, without live traffic.

## Credits

- OpenStreetMap contributors: roads, places and routes
- Copernicus CAMS through Open-Meteo: air quality
- TomTom: live road speeds
- CPCB: Indian AQI scale
- R. P. Jagali, RITM Bengaluru: 2016 traffic survey of Attiguppe junction
- Eclipse SUMO, YOLO11, OpenCV, FastAPI and Leaflet
- gpt-oss-120b through Groq
- Claude and ChatGPT or Codex: AI tools used while building

## Team

Team Navkalp, Centre for Advanced Studies, AKTU Lucknow

- Mandeep Singh: [part]
- Ayush Dixit: [part]
- Sriansh Srivastava: [part]

## Licence

[Add a LICENSE file. Ultralytics YOLO11 uses AGPL-3.0, so check that your choice fits it.]
