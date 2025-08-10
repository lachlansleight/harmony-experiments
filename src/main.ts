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
    p.createCanvas(1920, 1080);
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

    // Clear background
    p.background(20, 20, 30);

    // === VISUALIZATION ===
    
    // 1. Individual pitch intensities (128 small squares)
    const pitchSquareSize = 8;
    const pitchStartX = 50;
    const pitchStartY = 50;
    const pitchCols = 16; // 16x8 grid for 128 notes
    
    p.noStroke();
    for (let n = 0; n < 128; n++) {
      const intensity = pitchIntensities[n];
      const col = n % pitchCols;
      const row = Math.floor(n / pitchCols);
      const x = pitchStartX + col * (pitchSquareSize + 2);
      const y = pitchStartY + row * (pitchSquareSize + 2);
      
      // Color based on intensity: blue to white
      const brightness = p.map(intensity, 0, 1, 0, 255);
      p.fill(brightness * 0.3, brightness * 0.6, brightness);
      p.rect(x, y, pitchSquareSize, pitchSquareSize);
      
      // Highlight held notes with red border
      if (held[n]) {
        p.stroke(255, 100, 100);
        p.strokeWeight(1);
        p.noFill();
        p.rect(x - 1, y - 1, pitchSquareSize + 2, pitchSquareSize + 2);
        p.noStroke();
      }
    }

    // 2. Semitone intensities (12 larger bars)
    const semitoneBarWidth = 60;
    const semitoneBarMaxHeight = 200;
    const semitoneStartX = 400;
    const semitoneStartY = 250;
    const semitoneNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    
    for (let i = 0; i < 12; i++) {
      const intensity = semitoneIntensities[i];
      const x = semitoneStartX + i * (semitoneBarWidth + 10);
      const barHeight = p.map(intensity, 0, 1, 0, semitoneBarMaxHeight);
      const y = semitoneStartY + semitoneBarMaxHeight - barHeight;
      
      // Color bars with hue based on pitch class
      const hue = p.map(i, 0, 12, 0, 360);
      p.colorMode(p.HSB, 360, 100, 100);
      p.fill(hue, 80, p.map(intensity, 0, 1, 20, 100));
      p.rect(x, y, semitoneBarWidth, barHeight);
      
      // Labels
      p.colorMode(p.RGB, 255);
      p.fill(255);
      p.textAlign(p.CENTER);
      p.textSize(12);
      p.text(semitoneNames[i], x + semitoneBarWidth/2, semitoneStartY + semitoneBarMaxHeight + 20);
    }

    // 3. Harmonic analysis visualization (large circle)
    const harmonicCenterX = 1400;
    const harmonicCenterY = 300;
    const harmonicRadius = 150;
    
    // Outer circle for spread (placeholder - will be dynamic)
    p.noFill();
    p.stroke(100, 150, 200);
    p.strokeWeight(2);
    p.circle(harmonicCenterX, harmonicCenterY, harmonicRadius * 2);
    
    // Inner circle for center (placeholder - will be dynamic)
    p.fill(100, 150, 200, 100);
    p.noStroke();
    p.circle(harmonicCenterX, harmonicCenterY, 20);
    
    // Labels
    p.fill(255);
    p.textAlign(p.CENTER);
    p.textSize(16);
    p.text("Harmonic Analysis", harmonicCenterX, harmonicCenterY - harmonicRadius - 20);
    p.textSize(12);
    p.text(`Center: ${state.harmonicCenter.toFixed(2)}`, harmonicCenterX, harmonicCenterY + harmonicRadius + 30);
    p.text(`Spread: ${state.harmonicSpread.toFixed(2)}`, harmonicCenterX, harmonicCenterY + harmonicRadius + 50);

    // Section labels
    p.fill(255);
    p.textAlign(p.LEFT);
    p.textSize(16);
    p.text("Individual Pitch Intensities (128 notes)", pitchStartX, pitchStartY - 20);
    p.text("Semitone Intensities (12 pitch classes)", semitoneStartX, semitoneStartY - 20);

    // Reset color mode
    p.colorMode(p.RGB, 255);
  };
};

export const myp5 = new p5(
  sketch,
  document.querySelector("#app") as HTMLElement
);
