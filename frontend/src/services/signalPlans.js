import presets from '../data/signalPresets.json';
import { formatChange } from '../utils/format.js';

const CUSTOM_KEY = 'us_custom_plan';
let comparisonsPromise = null;
/** The measured results are ~150 kB, so they load only on the pages that need them. */
export const loadComparisons = () => (comparisonsPromise ||= import('../data/signalComparisons.json').then((module) => module.default));

export const green = (plan, axis) => plan.phases.find((phase) => phase.movement.includes(axis))?.green_seconds ?? 0;
export const presetById = (id) => presets.find((plan) => plan.id === id);

export function mergePlans(data) {
  return data.plans.map((result) => ({ ...presetById(result.id), ...result, frames: result.frames.plan, baseFrames: data.baseline_frames[result.demand][String(result.playback_seed)], roads: data.roads, runs: data.runs_per_arm }));
}

/** Best first: how much the plan changes the average wait. */
export const byBenefit = (a, b) => a.change_percent.avg_wait_s - b.change_percent.avg_wait_s;

export function verdict(plan) {
  const wait = plan.change_percent.avg_wait_s, range = plan.change_range.avg_wait_s;
  const steady = range[0] * range[1] > 0;         // every run pointed the same way
  if (Math.abs(wait) < 2 || !steady) return { tone: 'same', short: 'No clear change', text: 'This plan makes no clear difference: the runs do not agree on whether it helps.' };
  return wait < 0
    ? { tone: 'better', short: 'Better', text: `Drivers wait ${formatChange(wait).slice(1)} less than with fixed timing.` }
    : { tone: 'worse', short: 'Worse', text: `Drivers wait ${formatChange(wait).slice(1)} longer than with fixed timing. Do not use this plan for this traffic.` };
}

export function customToPlan(result, timings) {
  const row = result.plans[0];
  return { ...row, id: 'custom', name: 'Your own plan', plan_type: 'custom', phases: timings, cycle_seconds: timings.reduce((sum, p) => sum + p.green_seconds + p.yellow_seconds + p.all_red_seconds, 0), rationale: 'Timings you entered.', frames: row.frames.plan, baseFrames: result.baseline_frames[row.demand][String(row.playback_seed)], roads: result.roads, runs: result.runs_per_arm };
}
export const saveCustom = (plan) => { try { sessionStorage.setItem(CUSTOM_KEY, JSON.stringify(plan)); } catch { /* it then lasts only while the page is open */ } };
export const readCustom = () => { try { return JSON.parse(sessionStorage.getItem(CUSTOM_KEY) || 'null'); } catch { return null; } };
