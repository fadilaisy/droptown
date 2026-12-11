const KEY = "dropcity:sound";
const NOTES = {
  city: [[523.25, 0], [659.25, .075], [783.99, .15], [1046.5, .23]],
  wallet: [[659.25, 0], [880, .075]],
  step: [[523.25, 0], [698.46, .08]],
  claim: [[659.25, 0], [783.99, .09], [1046.5, .18], [1318.51, .28]],
};
let preference;
let audio;
const active = new Set();

export function soundEnabled() {
  if (preference !== undefined) return preference;
  try { return localStorage.getItem(KEY) === "on"; } catch { return false; }
}

export function setSound(enabled) {
  preference = enabled;
  try { localStorage.setItem(KEY, enabled ? "on" : "off"); } catch {}
  if (!enabled) for (const voice of active) voice.stop();
}

export async function unlockSound() {
  if (!soundEnabled()) return false;
  try {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return false;
    audio ||= new Context();
    if (audio.state !== "running") await audio.resume();
    return audio.state === "running";
  } catch { return false; }
}

export function playSuccess(cue) {
  if (!soundEnabled() || !audio || audio.state !== "running" || document.hidden || !NOTES[cue]) return;
  try {
    const start = audio.currentTime;
    for (const [pitch, delay] of NOTES[cue]) {
      const voice = audio.createOscillator();
      const volume = audio.createGain();
      voice.type = "triangle";
      voice.frequency.value = pitch;
      voice.connect(volume);
      volume.connect(audio.destination);
      const t = start + delay;
      volume.gain.setValueAtTime(.001, t);
      volume.gain.exponentialRampToValueAtTime(.065, t + .014);
      volume.gain.exponentialRampToValueAtTime(.001, t + .155);
      voice.onended = () => { active.delete(voice); voice.disconnect(); volume.disconnect(); };
      active.add(voice);
      voice.start(t);
      voice.stop(t + .17);
    }
  } catch {}
}
