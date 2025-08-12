import "./style.css";
import p5 from "p5";

export const sketch = (p: p5) => {
  // p5.js + WebMIDI piano-decay tracker
  // Note: MIDI has 128 notes (0–127). Using 128 entries.

  let pitchIntensities = new Float32Array(128).fill(0);
  let held = new Array(128).fill(false);

  // Harmonic analysis state
  let harmonicCenter = 0;
  let harmonicSpread = 0;
  const INTENSITY_THRESHOLD = 0.5; // configurable threshold

  // Circle of fifths mapping: semitone index -> fifth position
  // C=0, G=1, D=2, A=3, E=4, B=5, F#=6, C#=7, G#=8, D#=9, A#=10, F=11
  const CIRCLE_OF_FIFTHS = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];
  // Reverse mapping: fifth position -> semitone index
  const FIFTHS_TO_SEMITONE = [0, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10, 5];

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
  const FixedDecayRate = Math.log(0.5);

  function calculateHarmonicCenterAndSpread(semitoneIntensities: Float32Array) {
    // Find active semitones (above threshold)
    const activeNotes: { fifthPos: number; intensity: number; semitone: number }[] = [];
    
    for (let semitone = 0; semitone < 12; semitone++) {
      const intensity = semitoneIntensities[semitone];
      if (intensity > INTENSITY_THRESHOLD) {
        activeNotes.push({
          fifthPos: CIRCLE_OF_FIFTHS[semitone],
          intensity,
          semitone
        });
      }
    }

    // If no active notes, don't update center/spread
    if (activeNotes.length === 0) {
      return { center: harmonicCenter, spread: harmonicSpread };
    }

    // Sort by fifth position
    activeNotes.sort((a, b) => a.fifthPos - b.fifthPos);

    // Find the smallest arc that encompasses all active notes
    let bestArcStart = 0;
    let bestArcSize = 12;
    
    for (let start = 0; start < 12; start++) {
      // Calculate arc size starting from this position
      let maxPos = start;
      for (const note of activeNotes) {
        let pos = note.fifthPos;
        // Normalize position relative to start (handle wraparound)
        if (pos < start) pos += 12;
        maxPos = Math.max(maxPos, pos);
      }
      
      const arcSize = maxPos - start;
      if (arcSize < bestArcSize) {
        bestArcSize = arcSize;
        bestArcStart = start;
      }
    }

    // Calculate intensity-weighted center within the best arc
    let weightedSum = 0;
    let totalWeight = 0;
    
    for (const note of activeNotes) {
      let pos = note.fifthPos;
      // Normalize position relative to arc start
      if (pos < bestArcStart) pos += 12;
      
      weightedSum += pos * note.intensity;
      totalWeight += note.intensity;
    }

    const weightedCenter = weightedSum / totalWeight;
    // Normalize back to 0-11 range
    const normalizedCenter = weightedCenter % 12;
    
    const newSpread = bestArcSize / 2;

    return { center: normalizedCenter, spread: newSpread };
  }

  function circularLerp(from: number, to: number, amount: number, max: number = 12): number {
    // Calculate the shortest distance around the circle
    const diff = to - from;
    
    // Find the shortest path (could be direct, or wrapped around)
    let shortestDiff;
    if (Math.abs(diff) <= max / 2) {
      // Direct path is shorter
      shortestDiff = diff;
    } else {
      // Wrapped path is shorter
      if (diff > 0) {
        shortestDiff = diff - max; // Go backwards around circle
      } else {
        shortestDiff = diff + max; // Go forwards around circle
      }
    }
    
    // Lerp using the shortest path
    const result = from + shortestDiff * amount;
    
    // Normalize to 0-max range
    return ((result % max) + max) % max;
  }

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
        pitchIntensities[n] = x * Math.exp(FixedDecayRate * dt);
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

    // Calculate harmonic center and spread
    const harmonicResult = calculateHarmonicCenterAndSpread(semitoneIntensities);
    // Lerp harmonic center through shortest path around circle
    harmonicCenter = circularLerp(harmonicCenter, harmonicResult.center, 3 * dt);
    harmonicSpread = p.lerp(harmonicSpread, harmonicResult.spread, 3 * dt);

    // Placeholder for harmonic center/spread (to be implemented next)
    const state = {
      pitchIntensities: Array.from(pitchIntensities),     // length 128
      semitoneIntensities: Array.from(semitoneIntensities), // length 12
      harmonicCenter,
      harmonicSpread,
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
    const semitoneBarWidth = 20;
    const semitoneBarMaxHeight = 200;
    const semitoneStartX = 50;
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
      
      // Highlight bars above threshold
      if (intensity > INTENSITY_THRESHOLD) {
        p.stroke(255, 255, 255);
        p.strokeWeight(3);
      } else {
        p.noStroke();
      }
      
      p.rect(x, y, semitoneBarWidth, barHeight);
      
      // Labels
      p.colorMode(p.RGB, 255);
      p.fill(255);
      p.textAlign(p.CENTER);
      p.textSize(12);
      p.text(semitoneNames[i], x + semitoneBarWidth/2, semitoneStartY + semitoneBarMaxHeight + 20);
    }

    // 3. Harmonic analysis visualization (circle of fifths)
    const harmonicCenterX = 650;
    const harmonicCenterY = 225;
    const harmonicRadius = 150;
    
    // Draw circle of fifths background
    p.noFill();
    p.stroke(60, 60, 60);
    p.strokeWeight(2);
    p.circle(harmonicCenterX, harmonicCenterY, harmonicRadius * 2);
    
    // Draw fifth positions and labels
    const fifthNames = ['C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#', 'F'];
    for (let i = 0; i < 12; i++) {
      const angle = p.map(i, 0, 12, -p.PI/2, -p.PI/2 + p.TWO_PI);
      const x = harmonicCenterX + Math.cos(angle) * harmonicRadius;
      const y = harmonicCenterY + Math.sin(angle) * harmonicRadius;
      
      // Get semitone for this fifth position
      const semitone = FIFTHS_TO_SEMITONE[i];
      const intensity = semitoneIntensities[semitone];
      
      // Draw position marker
      if (intensity > INTENSITY_THRESHOLD) {
        p.fill(100, 255, 100);
        p.stroke(255);
        p.strokeWeight(2);
      } else {
        p.fill(80, 80, 80);
        p.stroke(120, 120, 120);
        p.strokeWeight(1);
      }
      p.circle(x, y, 20);
      
      // Label
      p.fill(255);
      p.noStroke();
      p.textAlign(p.CENTER, p.CENTER);
      p.textSize(10);
      p.text(fifthNames[i], x, y);
    }
    
    // Draw harmonic spread arc
    if (harmonicSpread > 0) {
      const centerAngle = p.map(harmonicCenter, 0, 12, -p.PI/2, -p.PI/2 + p.TWO_PI);
      const spreadAngle = p.map(harmonicSpread, 0, 6, 0, p.PI);
      
      p.noFill();
      p.stroke(255, 200, 100);
      p.strokeWeight(4);
      p.arc(harmonicCenterX, harmonicCenterY, harmonicRadius * 1.6, harmonicRadius * 1.6, 
            centerAngle - spreadAngle, centerAngle + spreadAngle);
    }
    
    // Draw harmonic center
    if (harmonicSpread > 0) {
      const centerAngle = p.map(harmonicCenter, 0, 12, -p.PI/2, -p.PI/2 + p.TWO_PI);
      const centerX = harmonicCenterX + Math.cos(centerAngle) * harmonicRadius * 0.8;
      const centerY = harmonicCenterY + Math.sin(centerAngle) * harmonicRadius * 0.8;
      
      p.fill(255, 200, 100);
      p.noStroke();
      p.circle(centerX, centerY, 15);
    }
    
    // Labels
    p.fill(255);
    p.textAlign(p.CENTER);
    p.textSize(16);
    p.text("Harmonic Analysis (Circle of Fifths)", harmonicCenterX, harmonicCenterY - harmonicRadius - 40);
    p.textSize(12);
    p.text(`Center: ${harmonicCenter.toFixed(2)} (${fifthNames[Math.round(harmonicCenter) % 12]})`, 
           harmonicCenterX, harmonicCenterY + harmonicRadius + 30);
    p.text(`Spread: ${harmonicSpread.toFixed(2)} semitones`, harmonicCenterX, harmonicCenterY + harmonicRadius + 50);
    p.text(`Threshold: ${INTENSITY_THRESHOLD}`, harmonicCenterX, harmonicCenterY + harmonicRadius + 70);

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
