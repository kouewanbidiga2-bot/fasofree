const preferenceKey = "koliwa_pro_mission_sound";
let audio;

export function missionSoundEnabled() {
  return localStorage.getItem(preferenceKey) === "on";
}

export async function setMissionSound(enabled) {
  localStorage.setItem(preferenceKey, enabled ? "on" : "off");
  if (!enabled) return;
  try {
    audio ||= new AudioContext();
    await audio.resume();
    playMissionSound();
  } catch {
    /* L’alerte visuelle reste disponible. */
  }
}

export function primeMissionSound() {
  if (!missionSoundEnabled()) return;
  try {
    audio ||= new AudioContext();
    if (audio.state === "suspended") void audio.resume().catch(() => undefined);
  } catch {
    /* Audio indisponible sur cet appareil. */
  }
}

export function playMissionSound() {
  if (!missionSoundEnabled() || audio?.state !== "running") return;
  for (const [frequency, offset] of [
    [660, 0],
    [990, 0.14],
  ]) {
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    const start = audio.currentTime + offset;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.09, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.15);
  }
}
