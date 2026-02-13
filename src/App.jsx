import React, { useEffect, useMemo, useRef, useState } from "react";
import "./styles.css";

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function normalizeText(text) {
  return (text || "")
    .toUpperCase()
    .replace(/[^A-Z .?]/g, "")
    .trim();
}

function cleanName(name) {
  return normalizeText(name).replace(/\?/g, "").slice(0, 18);
}

function toSequence(text) {
  const t = normalizeText(text);
  const steps = [];
  for (const ch of t) {
    if (/[A-Z]/.test(ch)) steps.push({ type: "char", value: ch });
    else steps.push({ type: "pause", ms: 140 });
  }
  return steps;
}

/** Tiny SFX helper: avoids “can’t play because not user-initiated” by calling unlock() on Start/Send/etc. */
function useSfx() {
  const unlockedRef = useRef(false);
  const sfxRef = useRef({
    tile: null,
    tileClick: null,
    glitch: null,
    upsideLoop: null,
    yes: null,
    boxOpen: null,
    loveMusic: null,
  });

  function loadOnce() {
    const mk = (src, { loop = false, volume = 0.6 } = {}) => {
      const a = new Audio(src);
      a.preload = "auto";
      a.loop = loop;
      a.volume = volume;
      return a;
    };

    // Only create once
    if (!sfxRef.current.tile) {
      // Put your audio files in public/audio/ e.g. public/audio/tile.mp3
      sfxRef.current.tile = mk("/audio/tile.mp3", { volume: 0.35 });
      sfxRef.current.tileClick = mk("/audio/tileClick.mp3", { volume: 0.55 });
      sfxRef.current.glitch = mk("/audio/glitch.mp3", { volume: 0.7 });
      sfxRef.current.upsideLoop = mk("/audio/upsideLoop.mp3", { loop: true, volume: 0.45 });
      sfxRef.current.yes = mk("/audio/yes.mp3", { volume: 0.65 });
      sfxRef.current.boxOpen = mk("/audio/boxOpen.mp3", { volume: 0.65 });

      // love loop for LETTER scene
      sfxRef.current.loveMusic = mk("/audio/loveLoop.mp3", { loop: true, volume: 0.0 });
    }
  }

  async function unlock() {
    if (unlockedRef.current) return;
    loadOnce();
    unlockedRef.current = true;

    // “prime” audio on a user gesture
    const candidates = Object.values(sfxRef.current).filter(Boolean);
    for (const a of candidates) {
      try {
        a.muted = true;
        await a.play();
        a.pause();
        a.currentTime = 0;
        a.muted = false;
      } catch {
        // ignore; user can click again
      }
    }
  }

  function play(name) {
    const a = sfxRef.current[name];
    if (!a) return;
    try {
      a.currentTime = 0;
      a.play();
    } catch {}
  }

  function startLoop(name) {
    const a = sfxRef.current[name];
    if (!a) return;
    try {
      if (!a.paused) return;
      a.play();
    } catch {}
  }

  function stopLoop(name) {
    const a = sfxRef.current[name];
    if (!a) return;
    try {
      a.pause();
      a.currentTime = 0;
    } catch {}
  }

  function setVolume(name, vol) {
    const a = sfxRef.current[name];
    if (!a) return;
    a.volume = Math.max(0, Math.min(1, vol));
  }

  return { unlock, play, startLoop, stopLoop, setVolume, loadOnce };
}

/** WebAudio radio noise (static) with gain you can control (0..1) */
function useRadioNoise() {
  const ctxRef = useRef(null);
  const gainRef = useRef(null);
  const srcRef = useRef(null);
  const startedRef = useRef(false);

  function ensureContext() {
    if (ctxRef.current) return;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    ctxRef.current = ctx;

    const gain = ctx.createGain();
    gain.gain.value = 0; // start silent
    gain.connect(ctx.destination);
    gainRef.current = gain;

    // Create noise buffer
    const bufferSize = ctx.sampleRate * 2;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      output[i] = Math.random() * 2 - 1;
    }

    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer;
    source.loop = true;
    source.connect(gain);
    srcRef.current = source;
  }

  async function start() {
    ensureContext();
    if (!ctxRef.current) return;
    if (ctxRef.current.state === "suspended") {
      try { await ctxRef.current.resume(); } catch {}
    }
    if (!startedRef.current) {
      try {
        srcRef.current.start();
        startedRef.current = true;
      } catch {}
    }
  }

  function setLevel(level01) {
    if (!gainRef.current) return;
    const shaped = Math.pow(Math.max(0, Math.min(1, level01)), 1.6);
    gainRef.current.gain.value = shaped * 0.55; // cap
  }

  function stop() {
    setLevel(0);
  }

  return { start, setLevel, stop };
}

export default function App() {
  const sfx = useSfx();
  const radioNoise = useRadioNoise();

  // Scenes: INTRO -> SPELLING -> NAME_INPUT -> RADIO_DIAL -> UPSIDE_CLICK -> SPELLING -> QUESTION -> LOVEBOX -> LETTER
  const [scene, setScene] = useState("INTRO");
  const [subtitle, setSubtitle] = useState("Signal idle.");
  const [activeLetter, setActiveLetter] = useState(null);
  const [showStatic, setShowStatic] = useState(true);

  const [nameInput, setNameInput] = useState("");
  const [finalName, setFinalName] = useState("");

  // visible typed line during spelling
  const [typedLine, setTypedLine] = useState("");

  // Upside Down / glitch visuals
  const [upside, setUpside] = useState(false);
  const [glitch, setGlitch] = useState(false);
  const [flash, setFlash] = useState(false);

  // Radio dial
  const TARGET_FREQ = 102.1;
  const TOLERANCE = 0.2;
  const [freq, setFreq] = useState(99.5);
  const [locked, setLocked] = useState(false);

  // Upside Down click puzzle
  const WORD = "VALENTINE";
  const LIMIT_SECONDS = 15;
  const [uProgress, setUProgress] = useState(0);
  const [uStatus, setUStatus] = useState("Click the letters to escape…");
  const [uTimeLeft, setUTimeLeft] = useState(LIMIT_SECONDS);
  const timerRef = useRef(null);

  // love letter
  const [loveLetter, setLoveLetter] = useState(
    `My love,

  Happy Valentine’s Day ❤️

  There are so many things I could say, but the truth is my life is better because you’re in it.

  You are my calm in chaos, my laughter on the hard days, and my favorite person to come home to. You have this way of making everything feel lighter, even when the world feels heavy. And without even trying, you’ve become my safe place.

  I love the way you think.
  I love the way you care.
  I love the little things you do that you don’t even realize mean everything to me.

  Your smile, your laughter, funny sounds you make when you come home from work, the way you say my name, how your eyes get bigger when you’re concentrating, the way you look at me when we talk about our future, your passion for the things you love, your kindness to everyone around you, how you always know how to make me feel better when I’m down… I could go on forever.

  Being with you doesn’t just make me happy but it makes me want to be better. You inspire me. You remind me what really matters.

  When I look at us, our memories, our inside jokes, the quiet moments, the loud ones, I don’t just see what we’ve had. I see everything we’re still going to build.

  No matter where life takes us, I want to keep choosing you.
  Again and again.
  On the easy days and the hard ones.

  You are my favorite story.
  And I can’t wait to write the rest of it with you.

  Happy Valentine’s Day, Shaye.

  Forever yours,
  — Mervin Raja ❤️`
);

  // slideshow images (put images in public/img/)
  const lovePhotos = [
    "/img/us1.jpg",
    "/img/us2.jpg",
    "/img/us3.jpg",
    "/img/us4.jpg",
    "/img/us5.jpg",
    "/img/us6.jpg",
    "/img/us7.jpg",
    "/img/us8.jpg",
    "/img/us9.jpg",
    "/img/us10.jpg",
  ];
  const [photoIndex, setPhotoIndex] = useState(0);

  // picture fallback (kept for compatibility)
  //const [lovePhotoSrc, setLovePhotoSrc] = useState("/img/us.jpg");

  // ✅ NEW: box opening animation state
  const [boxOpened, setBoxOpened] = useState(false);

  const runningRef = useRef(false);
  const wallLetters = useMemo(() => ALPHABET, []);

  const distance = Math.abs(freq - TARGET_FREQ);
  const closeness = Math.max(0, 1 - distance / 2);
  const canLock = distance <= TOLERANCE;

  // ---- sound hooks tied to visuals ----
  useEffect(() => {
    // ensure audio files are created once (useSfx.loadOnce)
    sfx.loadOnce();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 1) tile initiated sound whenever activeLetter changes to a letter
  useEffect(() => {
    if (!activeLetter) return;
    if (scene === "SPELLING" || scene === "UPSIDE_CLICK") {
      sfx.play("tile");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLetter]);

  // 2) radio static strength increases as you get closer
  useEffect(() => {
    if (scene !== "RADIO_DIAL" || locked) {
      radioNoise.stop();
      return;
    }
    const level = Math.pow(closeness, 2.2);
    radioNoise.setLevel(level);
  }, [scene, locked, closeness, radioNoise]);

  function bigGlitch() {
    setGlitch(true);
    setFlash(true);
    setShowStatic(true);
    sfx.play("glitch"); // 3) glitch sound
    window.setTimeout(() => setFlash(false), 220);
    window.setTimeout(() => setGlitch(false), 380);
  }

  function stopTimer() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  function startUpsideTimer() {
    stopTimer();
    setUTimeLeft(LIMIT_SECONDS);

    timerRef.current = setInterval(() => {
      setUTimeLeft((t) => {
        if (t <= 1) {
          clearInterval(timerRef.current);
          timerRef.current = null;
          handleUpsideFail("TIME LOST — TRY AGAIN.");
          return 0;
        }
        return t - 1;
      });
    }, 1000);
  }

  function resetUpsideProgress(message) {
    setUProgress(0);
    setUStatus(message || "Try again…");
  }

  function handleUpsideFail(message) {
    bigGlitch();
    setUpside(true);
    setScene("UPSIDE_CLICK");
    resetUpsideProgress(message || "NO… WRONG MOVE.");
    startUpsideTimer();
  }

  async function spellText(text, afterMs = 650) {
    const seq = toSequence(text);
    setTypedLine("");

    for (const step of seq) {
      if (!runningRef.current) return;

      if (step.type === "pause") {
        setActiveLetter(null);
        setTypedLine((prev) => prev + " ");
        await sleep(step.ms);
        continue;
      }

      setActiveLetter(step.value);
      setTypedLine((prev) => prev + step.value);

      await sleep(240);
      setActiveLetter(null);
      await sleep(60);
    }

    await sleep(afterMs);
    setTypedLine("");
  }

  async function runIntroScript() {
    if (runningRef.current) return;
    runningRef.current = true;

    await sfx.unlock(); // unlock audio on Start click

    stopTimer();
    setUpside(false);
    setScene("SPELLING");
    setSubtitle("Tuning…");
    setActiveLetter(null);
    setShowStatic(true);

    await sleep(600);
    setSubtitle("Signal detected.");
    await sleep(600);

    await spellText("CAN YOU HEAR ME?");
    setSubtitle("Incoming transmission…");
    await spellText("I HAVE BEEN TRYING TO REACH YOU.");

    runningRef.current = false;
    setScene("NAME_INPUT");
    setSubtitle("Awaiting response…");
  }

  async function submitName() {
    const cleaned = cleanName(nameInput);
    if (!cleaned) return;

    await sfx.unlock(); // unlock on Send too
    setFinalName(cleaned);
    setNameInput("");

    setScene("SPELLING");
    runningRef.current = true;

    setSubtitle("Stabilizing link…");
    await spellText(`I SEE YOU ${cleaned}.`, 800);

    runningRef.current = false;

    setScene("RADIO_DIAL");
    setLocked(false);
    setFreq(99.5);
    setSubtitle("Tune the radio to stabilize the signal.");
    setShowStatic(true);

    // start radio noise
    await radioNoise.start();
  }

  async function lockSignal() {
    if (locked) return;
    if (!canLock) return;

    await sfx.unlock();
    setLocked(true);
    setSubtitle("SIGNAL LOCKED.");
    setShowStatic(false);

    // fade out radio noise
    radioNoise.setLevel(0);

    await sleep(350);

    // First half
    runningRef.current = true;
    setScene("SPELLING");
    setSubtitle("Incoming transmission…");
    await spellText("WILL YOU BE MY", 700);
    runningRef.current = false;

    // Glitch into Upside Down
    bigGlitch();
    await sleep(420);

    setUpside(true);
    setScene("UPSIDE_CLICK");
    setSubtitle("THE UPSIDE DOWN");
    resetUpsideProgress("CLICK FAST — SPELL VALENTINE.");
    startUpsideTimer();

    // upside down ambience loop
    sfx.startLoop("upsideLoop");
  }

  async function escapeUpsideDown() {
    stopTimer();

    // stop upside loop when leaving
    sfx.stopLoop("upsideLoop");

    // ensure loveMusic is off just in case
    sfx.stopLoop("loveMusic");

    bigGlitch();
    await sleep(450);

    setUpside(false);
    setShowStatic(false);

    runningRef.current = true;
    setScene("SPELLING");
    setSubtitle("Transmission complete…");
    await spellText("WILL YOU BE MY VALENTINE?", 900);
    runningRef.current = false;

    setScene("QUESTION");
    setSubtitle("Awaiting your answer…");
  }

  // 4) tile click sound
  function handleTileClick(ch) {
    if (scene !== "UPSIDE_CLICK") return;

    sfx.play("tileClick");

    const expected = WORD[uProgress];
    if (!expected) return;

    setActiveLetter(ch);
    window.setTimeout(() => setActiveLetter(null), 140);

    if (ch !== expected) {
      bigGlitch();
      resetUpsideProgress("WRONG LETTER — START OVER.");
      return;
    }

    const next = uProgress + 1;
    setUProgress(next);

    if (next >= WORD.length) {
      setUStatus("PORTAL OPEN — ESCAPE!");
      escapeUpsideDown();
    } else {
      setUStatus(`GOOD… NEXT: ${WORD[next]}`);
    }
  }

  async function chooseYes() {
    await sfx.unlock();
    sfx.play("yes");
    setScene("LOVEBOX");
    setSubtitle("A gift remains…");
    setShowStatic(false);
    setBoxOpened(false);
  }

  function chooseNo() {
    setSubtitle("Uh oh… the signal slipped. Try again?");
  }

  async function openBox() {
    // animate lid opening
    setBoxOpened(true);

    // box open SFX
    sfx.play("boxOpen");

    // Ensure audio system unlocked (in case)
    await sfx.unlock();

    // start the love loop at zero and fade in
    sfx.setVolume("loveMusic", 0.0);
    sfx.startLoop("loveMusic");

    // smooth fade-in (about 700-800ms)
    let vol = 0.0;
    const target = 0.35; // peak volume (tweak if needed)
    const step = 0.035;
    const iv = setInterval(() => {
      vol = Math.min(target, vol + step);
      sfx.setVolume("loveMusic", vol);
      if (vol >= target) clearInterval(iv);
    }, 35);

    // show letter after a short delay so animation feels synced
    await sleep(320);
    setScene("LETTER");
    setSubtitle("For you.");
  }

  function stopAllLoops() {
    // ensure every loop is stopped
    try {
      sfx.stopLoop("upsideLoop");
    } catch {}
    try {
      sfx.stopLoop("loveMusic");
    } catch {}
  }

  function reset() {
    runningRef.current = false;
    stopTimer();
    radioNoise.stop();
    stopAllLoops();

    setScene("INTRO");
    setSubtitle("Signal idle.");
    setActiveLetter(null);
    setTypedLine("");
    setNameInput("");
    setFinalName("");

    setUpside(false);
    setGlitch(false);
    setFlash(false);

    setFreq(99.5);
    setLocked(false);
    setShowStatic(true);

    setUProgress(0);
    setUStatus("Click the letters to escape…");
    setUTimeLeft(LIMIT_SECONDS);

    setBoxOpened(false);
    // reset slideshow index
    setPhotoIndex(0);
  }

  useEffect(() => {
    return () => {
      runningRef.current = false;
      stopTimer();
      radioNoise.stop();
      stopAllLoops();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // SLIDESHOW: auto-advance during LETTER scene
  useEffect(() => {
    if (scene !== "LETTER") return;
    const interval = setInterval(() => {
      setPhotoIndex((p) => (p + 1) % lovePhotos.length);
    }, 4000);
    return () => clearInterval(interval);
  }, [scene]);

  const displayWord =
    WORD.slice(0, uProgress) + "•".repeat(Math.max(0, WORD.length - uProgress));
  const expectedLetter = scene === "UPSIDE_CLICK" ? WORD[uProgress] : "";

  return (
    <div className={`app ${upside ? "upside" : ""} ${glitch ? "glitch" : ""}`}>
      <div className="topbar">
        <div className="topbarInner">
          <div className="title">Hawkins Communication Wall</div>
          <div className="controls">
            <button className="ghost" onClick={() => setShowStatic((s) => !s)}>
              {showStatic ? "Static: ON" : "Static: OFF"}
            </button>
            <button className="ghost" onClick={reset}>
              Reset
            </button>
          </div>
        </div>
      </div>

      <div className="stage">
        {showStatic && <div className="static" />}
        {flash && <div className="glitchFlash" aria-hidden="true" />}

        <div className="stageInner">
          <div className="hud">
            <div className="hudLeft">
              <div className="subtitle">{subtitle}</div>
              {typedLine && <div className="typedLine">{typedLine}</div>}

              {scene === "UPSIDE_CLICK" && (
                <div className="upLine">
                  <span className="upPrefix">SPELL: </span>
                  <span className="upWord">{displayWord}</span>
                  <span className="upTimer"> {uTimeLeft}s</span>
                </div>
              )}
            </div>

            <div className="hint">
              {scene === "INTRO" && "Press START to begin."}
              {scene === "SPELLING" && "Listening…"}
              {scene === "NAME_INPUT" && "Connection required."}
              {scene === "RADIO_DIAL" && (locked ? "Locked." : "Find the frequency.")}
              {scene === "UPSIDE_CLICK" && `Click next letter: ${expectedLetter || ""}`}
              {scene === "LOVEBOX" && "Open it."}
              {scene === "LETTER" && "❤️"}
            </div>
          </div>

          {scene === "NAME_INPUT" ? (
            <div className="namePanel">
              <label>Type your name to stabilize the signal</label>
              <input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Your name"
                autoFocus
              />
              <button
                className="primary"
                onClick={submitName}
                disabled={!cleanName(nameInput)}
              >
                SEND
              </button>
            </div>
          ) : scene === "RADIO_DIAL" ? (
            <div className="radioPanel">
              <div className="radioTop">
                <div className="radioTitle">HAM RADIO</div>
                <div className={`radioStatus ${canLock ? "good" : ""}`}>
                  {locked ? "LOCKED" : canLock ? "SIGNAL FOUND" : "SEARCHING…"}
                </div>
              </div>

              <div className="freqReadout">
                <span className="freqValue">{freq.toFixed(1)}</span>
                <span className="freqUnit">MHz</span>
              </div>

              <div className="meterWrap">
                <div className="meterLabel">Signal Strength</div>
                <div className="meter">
                  <div
                    className="meterFill"
                    style={{ width: `${Math.round(closeness * 100)}%` }}
                  />
                </div>
              </div>

              <input
                className="dial"
                type="range"
                min="88.0"
                max="108.0"
                step="0.1"
                value={freq}
                onChange={(e) => setFreq(parseFloat(e.target.value))}
                disabled={locked}
              />

              <div className="radioActions">
                <button
                  className="primary"
                  onClick={lockSignal}
                  disabled={!canLock || locked}
                >
                  LOCK SIGNAL
                </button>
                <button
                  className="ghost"
                  onClick={() => {
                    setFreq(99.5);
                    setLocked(false);
                    setShowStatic(true);
                    setSubtitle("Tune the radio to stabilize the signal.");
                    radioNoise.setLevel(0.25);
                  }}
                  disabled={locked}
                >
                  Recalibrate
                </button>
              </div>

              <div className="radioHint">
                {canLock
                  ? "You’ve got it… lock the signal."
                  : "Move slowly. The static fades when you’re close."}
              </div>
            </div>
          ) : scene === "LOVEBOX" ? (
            <div className="boxPanel">
              <div className="boxTitle">A MESSAGE FOR YOU</div>

              {/* animated open class + envelope */}
              <div
                className={`loveBox ${boxOpened ? "open" : ""}`}
                onClick={openBox}
                role="button"
                tabIndex={0}
                aria-label="Open the love box"
              >
                <div className="loveBoxLid" />
                <div className="loveBoxBody" />
                <div className="loveBoxGlow" />
                <div className="loveBoxText">OPEN</div>

                <div className="envelope" aria-hidden="true">
                  <div className="envelopeFlap" />
                  <div className="envelopeBody">💌</div>
                </div>
              </div>

              <div className="boxHint">Click the box.</div>
            </div>
          ) : scene === "LETTER" ? (
            <div className="letterPanel">
              <div className="letterHeader">💌 Love Letter</div>

              {/* Slideshow */}
              <figure className="photoFrame slideshow">
                {lovePhotos.map((src, i) => (
                  <img
                    key={src}
                    src={src}
                    alt="Us"
                    className={`lovePhoto slide ${i === photoIndex ? "active" : ""}`}
                    loading="lazy"
                  />
                ))}
                <figcaption className="photoCaption">us • forever</figcaption>
              </figure>

              <pre className="letterBody">{loveLetter}</pre>
              <div className="letterActions">
                <button
                  className="ghost"
                  onClick={() => {
                    // gracefully stop music then reset
                    sfx.stopLoop("loveMusic");
                    reset();
                  }}
                >
                  Replay
                </button>
              </div>
            </div>
          ) : scene === "QUESTION" ? (
            <div className="finalPanel">
              <div className="finalTitle">Will you be my Valentine?</div>
              <div className="finalButtons">
                <button className="primary" onClick={chooseYes}>
                  YES ❤️
                </button>
                <button className="ghost" onClick={chooseNo}>
                  NO
                </button>
              </div>
            </div>
          ) : (
            <div className="wall" role="grid" aria-label="Alphabet wall">
              {wallLetters.map((ch) => {
                const lit = activeLetter === ch;
                const clickable = scene === "UPSIDE_CLICK";
                return (
                  <div
                    key={ch}
                    role="gridcell"
                    onClick={clickable ? () => handleTileClick(ch) : undefined}
                    className={`tile ${lit ? "lit" : ""} ${clickable ? "clickable" : ""}`}
                  >
                    <div className="letter">{ch}</div>
                    <div className="bulb" />
                  </div>
                );
              })}
            </div>
          )}

          <div className="cta">
            {scene === "INTRO" && (
              <button className="primary" onClick={runIntroScript}>
                START TRANSMISSION
              </button>
            )}
            {scene === "UPSIDE_CLICK" && (
              <button className="ghost" onClick={() => handleUpsideFail("RESET — TRY AGAIN.")}>
                Restart {LIMIT_SECONDS}s
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}