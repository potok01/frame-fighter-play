// The browser's side of sound/web.rs. Whatever goes wrong here, the game goes on without sound.

// Seconds to change from one piece of music to the next.
const CHANGE = 0.8;

const sounds = [];
// Browsers let nobody make a noise before the player has pressed something, but this one only reads.
const reader = attempt(() => new OfflineAudioContext(1, 1, 44100));
let context, out, filter;
// The music that is playing, and what it should be.
let playing = null;
let wanted = { name: "", volume: 0, cutoff: 20000 };
let missing = "";

function attempt(what) {
  try {
    return what();
  } catch (error) {
    console.warn("no sound:", error);
  }
}

function start() {
  context = new AudioContext();
  // Many sounds at once are held down rather than cut off.
  out = new DynamicsCompressorNode(context, { threshold: -9, knee: 9, ratio: 8, attack: 0.002, release: 0.12 });
  out.connect(context.destination);
  filter = new BiquadFilterNode(context, { type: "lowpass", frequency: wanted.cutoff, Q: 0.4 });
  filter.connect(out);
  tune();
}

function wake() {
  attempt(() => {
    if (!context) start();
    if (context.state !== "running" && !document.hidden) context.resume();
  });
}

for (const kind of ["pointerdown", "pointerup", "keydown", "touchend"]) addEventListener(kind, wake, true);

document.addEventListener("visibilitychange", () => {
  if (document.hidden) context?.suspend();
  else context?.resume();
});

export function keep(file) {
  const number = sounds.push(null) - 1;
  reader?.decodeAudioData(file.slice().buffer).then(
    (sound) => (sounds[number] = sound),
    (error) => console.warn("cannot read a sound:", error),
  );
  return number;
}

export function play(number, volume, speed, pan) {
  if (context?.state !== "running" || !sounds[number]) return;
  attempt(() => {
    const source = new AudioBufferSourceNode(context, { buffer: sounds[number], playbackRate: speed });
    source
      .connect(new GainNode(context, { gain: volume }))
      .connect(new StereoPannerNode(context, { pan: Math.max(-1, Math.min(1, pan)) }))
      .connect(out);
    source.start();
  });
}

export function music(name, volume, cutoff) {
  wanted = { name, volume, cutoff };
  if (context) attempt(tune);
}

function tune() {
  const now = context.currentTime;
  filter.frequency.setTargetAtTime(Math.min(wanted.cutoff, context.sampleRate / 2), now, 0.02);
  if (playing?.name === wanted.name) {
    playing.gain.gain.setTargetAtTime(wanted.volume, now, playing.source ? 0.03 : 0);
    return;
  }
  // Nobody has to download what they do not want to hear.
  if (!wanted.volume || missing === wanted.name) return;
  const old = playing;
  if (old) {
    old.gain.gain.cancelScheduledValues(now);
    old.gain.gain.setTargetAtTime(0, now, CHANGE / 4);
    old.source?.stop(now + CHANGE);
  }
  begin((playing = { name: wanted.name, gain: new GainNode(context, { gain: 0 }), source: null }));
}

async function begin(piece) {
  try {
    const file = await fetch(new URL(`music/${piece.name}.ogg`, document.baseURI));
    if (!file.ok) throw new Error(`${file.status} for ${file.url}`);
    const sound = await context.decodeAudioData(await file.arrayBuffer());
    // It may have taken so long that something else plays by now.
    if (playing !== piece) return;
    piece.source = new AudioBufferSourceNode(context, { buffer: sound, loop: true });
    piece.source.connect(piece.gain).connect(filter);
    piece.gain.gain.cancelScheduledValues(0);
    piece.gain.gain.setValueAtTime(0, context.currentTime);
    piece.gain.gain.setTargetAtTime(wanted.volume, context.currentTime, CHANGE / 3);
    piece.source.start();
  } catch (error) {
    console.warn("no music:", error);
    if (playing === piece) [playing, missing] = [null, piece.name];
  }
}
