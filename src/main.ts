import "./style.css";
import p5 from "p5";

export const sketch = (p: p5) => {
  // p5.js + WebMIDI piano-decay tracker
  // Note: MIDI has 128 notes (0–127). Using 128 entries.

  let pitchIntensities = new Float32Array(128).fill(0);
  let held = new Array(128).fill(false);

  // Precompute per-note "held" half-lives (seconds). Bass slower, treble faster.
  const HALF_LIFE_HELD = Array.from({ length: 128 }, (_, n) => {
    // Map A0(21)→6s to C8(108)→1.2s, clamp outside
    const lo = 6.0, hi = 1.2;
    const a0 = 21, c8 = 108;
    const t = Math.min(1, Math.max(0, (n - a0) / (c8 - a0)));
    return lo + (hi - lo) * t;
  });

  // Precompute per-note decay constant for held notes: k = ln(2)/halfLife
  const LN2 = Math.log(2);
  const K_HELD = HALF_LIFE_HELD.map(h => (h > 0 ? LN2 / h : LN2 / 6));

  // Not-held decay target: 99% decay in 1s → factor per second = 0.01
  const LN_0_01 = Math.log(0.01);

  function onMIDISuccess(midi: WebMidi.MIDIAccess) {
    console.log("MIDI access successful");
    for (const input of midi.inputs.values()) {
      input.onmidimessage = onMIDIMessage;
    }
    p.loop();
  }

  function onMIDIFailure(err: any) {
    console.log("MIDI access failed:", err);
    console.error("MIDI access failed:", err);
    p.loop(); // still loop to exercise decay logic without input
  }

  function onMIDIMessage(e: WebMidi.MIDIMessageEvent) {
    console.log(e);
    if (!e.data) return;
    const [status, note, vel] = e.data;
    const cmd = status & 0xf0;

    if (cmd === 0x90 && vel > 0) {
      // Note On
      if (note >= 0 && note < 128) {
        held[note] = true;
        pitchIntensities[note] = 1.0; // ignore velocity per spec
      }
    } else if (cmd === 0x80 || (cmd === 0x90 && vel === 0)) {
      // Note Off
      if (note >= 0 && note < 128) {
        held[note] = false;
        // intensity continues to decay at "not-held" rate
      }
    }
  }

  p.setup = () => {
    p.createCanvas(400, 200);
    p.noLoop(); // we'll use frameRate and loop explicitly after MIDI ready
    p.frameRate(60);

    if (navigator.requestMIDIAccess) {
      navigator.requestMIDIAccess().then(onMIDISuccess, onMIDIFailure);
    } else {
      console.error("WebMIDI not supported in this browser.");
    }
  };

  p.draw = () => {
    const dt = p.deltaTime / 1000; // seconds since last frame

    // Update intensities
    for (let n = 0; n < 128; n++) {
      const x = pitchIntensities[n];
      if (x <= 0) continue;

      if (held[n]) {
        // Held: exponential decay with pitch-dependent time constant
        const k = K_HELD[n]; // per-second
        pitchIntensities[n] = x * Math.exp(-k * dt);
      } else {
        // Not held: 99% decay per second → multiply by 0.01^dt
        pitchIntensities[n] = x * Math.exp(LN_0_01 * dt);
      }

      // Floor to zero to avoid denormals
      if (pitchIntensities[n] < 1e-6) pitchIntensities[n] = 0;
    }

    // Build semitone maxes
    const semitoneIntensities = new Float32Array(12).fill(0);
    for (let n = 0; n < 128; n++) {
      const cls = n % 12;
      const v = pitchIntensities[n];
      if (v > semitoneIntensities[cls]) semitoneIntensities[cls] = v;
    }

    // Placeholder for harmonic center/spread (to be implemented next)
    const state = {
      pitchIntensities: Array.from(pitchIntensities),     // length 128
      semitoneIntensities: Array.from(semitoneIntensities), // length 12
      harmonicCenter: 0,
      harmonicSpread: 0,
    };

    // console.log(state);

    // Optional tiny visual heartbeat
    p.background(0);
    p.noStroke();
    const sum = pitchIntensities.reduce((a, b) => a + b, 0);
    const w = p.map(sum, 0, 10, 10, p.width);
    p.fill(255);
    p.rect(0, p.height - 8, Math.min(w, p.width), 8);
  };
};

export const myp5 = new p5(
  sketch,
  document.querySelector("#app") as HTMLElement
);
