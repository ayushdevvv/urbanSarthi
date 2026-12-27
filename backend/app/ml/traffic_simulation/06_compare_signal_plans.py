"""
STEP 6: Measure what each signal plan really does.

For every preset plan this script runs SUMO twice on exactly the same vehicles:
  baseline = every junction on a fixed 90 s cycle, 42 s green each way
  plan     = every inner junction on the preset's own green / yellow / all-red times
It repeats that for several random seeds and saves the averages, the spread and one
minute-by-minute playback to data/signal_comparisons.json.

Nothing here is assumed: if a plan makes traffic worse, the file says so.

Run:  pip install eclipse-sumo libsumo && python 06_compare_signal_plans.py      (about 2 minutes on 2 cores)
"""
from __future__ import annotations

import argparse
import json
import os
import random
import re
import tempfile
import xml.etree.ElementTree as ET
from multiprocessing import Pool
from pathlib import Path

HERE = Path(__file__).resolve().parent
NET = HERE / "data" / "grid.net.xml"
PLANS = HERE / "data" / "signal_presets.json"
OUT = HERE / "data" / "signal_comparisons.json"

WARMUP = 600            # seconds, so the clock starts on a road network that already has traffic
WINDOW = 3600           # the 60 minutes we report
DRAIN = 5400            # extra time so every vehicle finishes and all trips are counted
FRAME = 300             # one playback frame every 5 minutes
BASELINE = [{"movement": "north_south", "green_seconds": 42, "yellow_seconds": 3, "all_red_seconds": 0},
            {"movement": "east_west", "green_seconds": 42, "yellow_seconds": 3, "all_red_seconds": 0}]

# Vehicles per hour entering at each boundary road, by direction of travel.
# Chosen so that the fixed-time baseline is busy but does not gridlock: above roughly 420 per hour
# on one axis the baseline collapses and every alternative looks unrealistically good.
DEMAND = {
    "north_south_heavy": {"ns": 370, "ew": 150, "label": "Heavy north–south flow"},
    "east_west_heavy": {"ns": 150, "ew": 370, "label": "Heavy east–west flow"},
    "balanced_busy": {"ns": 310, "ew": 310, "label": "Busy in both directions"},
    "moderate": {"ns": 250, "ew": 250, "label": "Moderate traffic"},
    "light": {"ns": 90, "ew": 90, "label": "Light night traffic"},
}
# Share of trips, length (m) and SUMO emission class.
MIX = {
    "car": (0.52, {"vClass": "passenger", "length": "4.6", "emissionClass": "HBEFA4/PC_petrol_Euro-6ab"}),
    "two_wheeler": (0.38, {"vClass": "motorcycle", "length": "2.1", "minGap": "1.2", "emissionClass": "HBEFA4/MC_4S_le250cc_Euro-4"}),
    "bus": (0.04, {"vClass": "bus", "length": "11.0", "accel": "1.2", "emissionClass": "HBEFA4/UBus_Std_gt15-18t_Euro-VI_A-C"}),
    "truck": (0.06, {"vClass": "truck", "length": "8.0", "accel": "1.3", "emissionClass": "HBEFA4/RT_le7.5t_Euro-VI_A-C"}),
}


def boundary(net_root):
    edges = {e.get("id"): e for e in net_root.findall("edge") if e.get("function") != "internal"}
    outer = lambda n: n.startswith(("left", "right", "top", "bottom"))
    entries = [i for i, e in edges.items() if outer(e.get("from")) and not outer(e.get("to"))]
    exits = [i for i, e in edges.items() if outer(e.get("to")) and not outer(e.get("from"))]
    return edges, sorted(entries), sorted(exits)


def write_trips(path, demand, seed, net_root):
    rng = random.Random(seed)
    edges, entries, exits = boundary(net_root)
    opposite = {"left": "right", "right": "left", "top": "bottom", "bottom": "top"}
    side = lambda node: re.match(r"[a-z]+", node).group()
    index = lambda node: re.search(r"\d+", node).group()
    out_by_node = {edges[x].get("to"): x for x in exits}
    trips = []
    for entry in entries:
        node = edges[entry].get("from")
        rate = demand["ns"] if side(node) in ("top", "bottom") else demand["ew"]
        straight = out_by_node[opposite[side(node)] + index(node)]
        turning = [x for x in exits if side(edges[x].get("to")) not in (side(node), opposite[side(node)])]
        t = rng.expovariate(rate / 3600)
        while t < WARMUP + WINDOW:
            target = straight if rng.random() < 0.84 else rng.choice(turning)
            pick, acc = rng.random(), 0.0
            for kind, (share, _) in MIX.items():
                acc += share
                if pick <= acc:
                    break
            trips.append((t, kind, entry, target))
            t += rng.expovariate(rate / 3600)
    trips.sort()
    with open(path, "w") as f:
        f.write("<routes>\n")
        for kind, (_, spec) in MIX.items():
            f.write('<vType id="%s" sigma="0.4" speedDev="0.08" %s/>\n' % (kind, " ".join('%s="%s"' % kv for kv in spec.items())))
        for i, (t, kind, a, b) in enumerate(trips):
            f.write('<trip id="v%d" type="%s" depart="%.1f" from="%s" to="%s" departLane="best" departSpeed="max"/>\n' % (i, kind, t, a, b))
        f.write("</routes>\n")
    return len(trips)


def write_network(path, phases):
    """Give every inner junction the plan's timings. Perimeter lights stay fixed in both arms."""
    tree = ET.parse(NET)
    ns = next(p for p in phases if "north" in p["movement"])
    ew = next(p for p in phases if "east" in p["movement"])
    for logic in tree.getroot().findall("tlLogic"):
        if not re.fullmatch(r"[A-D][0-3]", logic.get("id")):
            continue
        old = logic.findall("phase")
        g_ns, y_ns, g_ew, y_ew = [p.get("state") for p in old]
        # The first green in the supplied grid serves the top/bottom approaches; checked in main().
        for p in old:
            logic.remove(p)
        red = "r" * len(g_ns)
        for seconds, state in ((ns["green_seconds"], g_ns), (ns["yellow_seconds"], y_ns), (ns["all_red_seconds"], red),
                               (ew["green_seconds"], g_ew), (ew["yellow_seconds"], y_ew), (ew["all_red_seconds"], red)):
            if seconds > 0:
                ET.SubElement(logic, "phase", {"duration": str(seconds), "state": state})
    tree.write(path)


def simulate(job):
    key, phases, demand_name, seed = job
    import libsumo
    net_root = ET.parse(NET).getroot()
    with tempfile.TemporaryDirectory() as tmp:
        tmp = Path(tmp)
        write_network(tmp / "n.net.xml", phases)
        total = write_trips(tmp / "t.rou.xml", DEMAND[demand_name], seed, net_root)
        libsumo.start(["sumo", "-n", str(tmp / "n.net.xml"), "-r", str(tmp / "t.rou.xml"), "--seed", str(seed),
                       "--no-warnings", "--no-step-log", "--time-to-teleport", "-1", "--device.emissions.probability", "1",
                       "--tripinfo-output", str(tmp / "trips.xml"), "--tripinfo-output.write-unfinished", "true"])
        edge_ids = [e for e in libsumo.edge.getIDList() if not e.startswith(":")]
        frames, queue_sum, samples, done_in_window = [], 0, 0, 0
        window, window_samples = [[0, 0] for _ in edge_ids], 0
        for step in range(1, WARMUP + WINDOW + DRAIN + 1):
            libsumo.simulationStep()
            if WARMUP < step <= WARMUP + WINDOW:
                done_in_window += libsumo.simulation.getArrivedNumber()
            # Each playback frame is the average of the five minutes before it. A single instant would
            # only show whether the lights happened to be red at that second.
            if WARMUP - FRAME < step <= WARMUP + WINDOW and step % 5 == 0:
                for slot, edge in zip(window, edge_ids):
                    slot[0] += libsumo.edge.getLastStepHaltingNumber(edge)
                    slot[1] += libsumo.edge.getLastStepVehicleNumber(edge)
                window_samples += 1
            if WARMUP <= step <= WARMUP + WINDOW:
                if step % 10 == 0:
                    queue_sum += sum(libsumo.edge.getLastStepHaltingNumber(e) for e in edge_ids)
                    samples += 1
                if (step - WARMUP) % FRAME == 0:
                    roads = [[round(q / window_samples, 1), round(v / window_samples, 1)] for q, v in window]
                    frames.append({"minute": (step - WARMUP) // 60, "roads": roads})
                    window, window_samples = [[0, 0] for _ in edge_ids], 0
            if step > WARMUP + WINDOW and libsumo.simulation.getMinExpectedNumber() == 0:
                break
        left = libsumo.simulation.getMinExpectedNumber()
        libsumo.close()
        kpi = {"wait": 0.0, "loss": 0.0, "co2": 0.0, "nox": 0.0, "pm": 0.0, "fuel": 0.0, "km": 0.0, "n": 0}
        for t in ET.parse(tmp / "trips.xml").getroot().findall("tripinfo"):
            if float(t.get("depart")) - float(t.get("departDelay")) < WARMUP:
                continue
            e = t.find("emissions")
            kpi["n"] += 1
            kpi["wait"] += float(t.get("waitingTime")) + float(t.get("departDelay"))
            kpi["loss"] += float(t.get("timeLoss")) + float(t.get("departDelay"))
            kpi["km"] += float(t.get("routeLength")) / 1000
            kpi["co2"] += float(e.get("CO2_abs")) / 1e6
            kpi["nox"] += float(e.get("NOx_abs")) / 1e3
            kpi["pm"] += float(e.get("PMx_abs")) / 1e3
            kpi["fuel"] += float(e.get("fuel_abs")) / 1e6
        n = max(1, kpi["n"])
        return key, demand_name, seed, {
            "vehicles_generated": total, "unfinished": left, "vehicles_measured": kpi["n"],
            "avg_queue": queue_sum / max(1, samples), "avg_wait_s": kpi["wait"] / n, "avg_delay_s": kpi["loss"] / n,
            "completed_in_hour": done_in_window, "co2_kg": kpi["co2"], "nox_g": kpi["nox"], "pm_g": kpi["pm"], "fuel_kg": kpi["fuel"],
        }, frames, edge_ids


def check_axis():
    """Confirm the first green really belongs to the north-south approaches."""
    root = ET.parse(NET).getroot()
    logic = next(l for l in root.findall("tlLogic") if l.get("id") == "B1")
    state = logic.findall("phase")[0].get("state")
    froms = {c.get("from") for c in root.findall("connection") if c.get("tl") == "B1" and state[int(c.get("linkIndex"))] in "Gg"}
    assert froms == {"B0B1", "B2B1"}, froms


def main():
    parser = argparse.ArgumentParser(description="Compare signal plans with fixed 42/42 timing in SUMO")
    parser.add_argument("--plans", type=Path, default=PLANS)
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--seeds", type=int, default=5)
    args = parser.parse_args()
    SEEDS = list(range(1, args.seeds + 1))
    check_axis()
    presets = json.loads(args.plans.read_text())
    jobs = [("baseline", BASELINE, d, s) for d in sorted({p["demand"] for p in presets}) for s in SEEDS]
    jobs += [(p["id"], p["phases"], p["demand"], s) for p in presets for s in SEEDS]
    results, edge_ids = {}, None
    with Pool(int(os.getenv("WORKERS", "2")), maxtasksperchild=1) as pool:
        for i, (key, demand, seed, kpi, frames, ids) in enumerate(pool.imap_unordered(simulate, jobs), 1):
            results[(key, demand, seed)] = (kpi, frames)
            edge_ids = ids
            print(i, len(jobs), key, demand, seed, {k: round(v, 1) for k, v in kpi.items()}, flush=True)
    fields = ["avg_queue", "avg_wait_s", "avg_delay_s", "completed_in_hour", "co2_kg", "nox_g", "pm_g", "fuel_kg"]
    plans = []
    for p in presets:
        d = p["demand"]
        before = [results[("baseline", d, s)][0] for s in SEEDS]
        after = [results[(p["id"], d, s)][0] for s in SEEDS]
        mean = lambda rows, f: sum(r[f] for r in rows) / len(rows)
        changes = {f: [round((a[f] - b[f]) / b[f] * 100, 1) if b[f] else 0.0 for a, b in zip(after, before)] for f in fields}
        # Play back the seed whose queue change is closest to the average change.
        target = sum(changes["avg_queue"]) / len(SEEDS)
        seed = min(SEEDS, key=lambda s: abs(changes["avg_queue"][SEEDS.index(s)] - target))
        plans.append({
            "id": p["id"], "demand": d, "demand_label": DEMAND[d]["label"],
            "baseline": {f: round(mean(before, f), 2) for f in fields},
            "plan": {f: round(mean(after, f), 2) for f in fields},
            "change_percent": {f: round((mean(after, f) - mean(before, f)) / mean(before, f) * 100, 1) if mean(before, f) else 0.0 for f in fields},
            "change_range": {f: [min(changes[f]), max(changes[f])] for f in fields},
            "unfinished": sum(r["unfinished"] for r in before + after),
            "playback_seed": seed,
            "frames": {"plan": results[(p["id"], d, seed)][1]},
        })
    baselines = {}
    for p in plans:
        baselines.setdefault(p["demand"], {})[str(p["playback_seed"])] = results[("baseline", p["demand"], p["playback_seed"])][1]
    args.out.write_text(json.dumps({
        "engine": "Eclipse SUMO, microscopic simulation", "network": "Sample 4 x 4 signalised grid, 80 one-lane roads, 200 m blocks",
        "baseline_plan": BASELINE, "runs_per_arm": len(SEEDS), "warmup_minutes": WARMUP // 60, "minutes": WINDOW // 60, "step_minutes": FRAME // 60,
        "vehicle_mix": {k: v[0] for k, v in MIX.items()}, "demand": DEMAND, "roads": edge_ids, "baseline_frames": baselines, "plans": plans,
    }, separators=(",", ":")))
    print("saved", args.out, args.out.stat().st_size)


if __name__ == "__main__":
    main()
