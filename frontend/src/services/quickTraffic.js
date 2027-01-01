import { api } from './api/client.js';
import { busiestByRoad, countByRoad } from './roadAreas.js';
export async function quickTraffic(file, confidence, areas = []) {
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  video.muted = true; video.preload = 'auto'; video.src = url;
  const wait = (event, action) => new Promise((resolve, reject) => {
    const finish = (err) => { clearTimeout(timer); video.removeEventListener(event, ok); video.removeEventListener('error', fail); err ? reject(err) : resolve(); };
    const ok = () => finish(); const fail = () => finish(new Error('Browser cannot decode this video. Try MP4/H.264.'));
    const timer = setTimeout(() => finish(new Error('Video frame decoding timed out.')), 5000);
    video.addEventListener(event, ok, {once:true}); video.addEventListener('error', fail, {once:true}); action?.();
  });
  try {
    if (video.readyState < 2) await wait('loadeddata');
    const duration = Number.isFinite(video.duration) ? video.duration : 0;
    if (duration > 600) throw new Error('Choose a clip under 10 minutes.');
    const canvas = document.createElement('canvas'); const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
    const frames = [];
    for (const fraction of [0.15, 0.5, 0.85]) {
      if (duration > 0) await wait('seeked', () => { video.currentTime = duration * fraction; });
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
      if (blob) frames.push(blob);
    }
    const reports = [];
    for (const frame of frames) {
      const form = new FormData(); form.append('file', frame, 'frame.jpg');
      try { const result = await api.postForm(`/traffic-detection/analyze?confidence=${confidence}`, form, {timeoutMs: 18000}); if (result?.counts && result.model?.startsWith('YOLO')) reports.push(result); } catch { if (!reports.length) break; }
    }
    if (!reports.length) throw new Error('Frame detector unavailable. No vehicle counts could be verified.');
    const best = reports.reduce((top, item) => (item.total_vehicles > top.total_vehicles ? item : top));
    const mean = Math.round(reports.reduce((sum, item) => sum + item.total_vehicles, 0) / reports.length * 10) / 10;
    return {...best, ...(areas.length ? {approach_demand: busiestByRoad(reports.map((item) => countByRoad(item, areas)))} : {}), mode:'video', video:{duration_seconds:duration, sampled_frames:reports.length, decoder:'browser frame extraction'}, peak_vehicles_in_frame:best.total_vehicles, mean_vehicles_per_sampled_frame:mean, tracking_ids_available:false, unique_count_method:'separate sampled frames', congestion_note:'Quick scan of a few real frames. Counts are vehicles visible at one moment, not the total that passed.'};
  } finally { video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); }
}
