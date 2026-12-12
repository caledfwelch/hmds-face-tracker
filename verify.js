// ═══════════════════════════════════════════════════════════════════
// VERIFICATION CHECKS
//
// Each step is completed only when BOTH gates pass:
//   1. Pose gate: the tracked landmarks show the requested head pose,
//      held steadily for HOLD_MS.
//   2. Face gate: the pix2pix output, generated while in that pose, is
//      recognised as a face with a readable age (AGE_CONFIRMATIONS times).
// ═══════════════════════════════════════════════════════════════════

const VERIFY = (function () {

  // ── TUNING ──
  const YAW_T = 0.12;            // how far to turn left/right (nose offset as a fraction of face width)
  const PITCH_T = 0.06;          // how far to tilt up/down (fraction of face height)
  const HOLD_MS = 700;           // how long the pose must be held
  const AGE_CONFIRMATIONS = 2;   // generated faces that must be recognised during the pose
  const SMOOTH = 4;              // frames averaged to steady the pose reading
  const FLIP_LEFT_RIGHT = false; // set true if "right" and "left" are swapped
  const FLIP_UP_DOWN = false;    // set true if "up" and "down" are swapped
  const DEBUG = false;           // set true to show live yaw/pitch values while tuning

  const yawSign = FLIP_LEFT_RIGHT ? -1 : 1;
  const pitchSign = FLIP_UP_DOWN ? -1 : 1;
  const crossYaw = YAW_T * 1.5;
  const crossPitch = PITCH_T * 1.5;

  // Raw image coordinates are not mirrored: yaw > 0 means the nose moved
  // toward the right of the image, which is the user's LEFT.
  // pitch decreases when the head tilts up (nose rises toward the forehead).
  const STEPS = [
    { label: 'Look straight at the camera',
      test: function (pose) { return Math.abs(pose.yaw) < 0.08; } },
    { label: 'Slowly turn your head to the right',
      test: function (pose, d) { return d.yaw * yawSign <= -YAW_T && Math.abs(d.pitch) < crossPitch; } },
    { label: 'Slowly tilt your head up',
      test: function (pose, d) { return d.pitch * pitchSign <= -PITCH_T && Math.abs(d.yaw) < crossYaw; } },
    { label: 'Slowly turn your head to the left',
      test: function (pose, d) { return d.yaw * yawSign >= YAW_T && Math.abs(d.pitch) < crossPitch; } },
    { label: 'Slowly tilt your head down',
      test: function (pose, d) { return d.pitch * pitchSign >= PITCH_T && Math.abs(d.yaw) < crossYaw; } }
  ];

  // ── STATE ──
  let started = false;
  let done = false;
  let step = 0;
  let baseline = null;
  let calib = [];
  let recent = [];
  let holdStart = 0;
  let stepStart = 0;
  let ageHits = 0;
  let poseOk = false;
  let ages = [];
  let els = null;

  const now = function () { return performance.now(); };

  function average(list) {
    const sum = list.reduce(function (a, p) {
      return { yaw: a.yaw + p.yaw, pitch: a.pitch + p.pitch };
    }, { yaw: 0, pitch: 0 });
    return { yaw: sum.yaw / list.length, pitch: sum.pitch / list.length };
  }

  // Estimate head turn from FaceMesh points:
  // 1 = nose tip, 234/454 = cheeks, 10 = top of forehead, 152 = chin
  function measurePose(face) {
    const m = face && face.scaledMesh;
    if (!m || m.length < 455) return null;

    const nose = m[1], left = m[234], right = m[454], top = m[10], chin = m[152];
    const width = Math.abs(right[0] - left[0]);
    const height = Math.abs(chin[1] - top[1]);
    if (!(width > 0) || !(height > 0)) return null;

    const midX = (left[0] + right[0]) / 2;
    return {
      yaw: (nose[0] - midX) / width,
      pitch: (nose[1] - top[1]) / height
    };
  }

  function cacheElements() {
    els = {
      segs: Array.from(document.querySelectorAll('#verifySegs .seg')),
      title: document.getElementById('verifyTitle'),
      hint: document.getElementById('verifyHint'),
      chipPose: document.getElementById('chipPose'),
      chipAge: document.getElementById('chipAge'),
      done: document.getElementById('verifyDone'),
      doneText: document.getElementById('verifyDoneText'),
      again: document.getElementById('verifyAgain'),
      secret: document.getElementById('secretRow')
    };
    if (els.again) els.again.addEventListener('click', reset);
  }

  function setText(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  function render(message, pose, delta) {
    if (!els) return;

    const held = holdStart ? Math.min(1, (now() - holdStart) / HOLD_MS) : 0;
    const ageProgress = Math.min(1, ageHits / AGE_CONFIRMATIONS);
    const progress = done ? 1 : (held + ageProgress) / 2;

    els.segs.forEach(function (seg, i) {
      const fill = seg.firstElementChild;
      const pct = (done || i < step) ? 100 : (i === step ? progress * 100 : 0);
      fill.style.width = pct + '%';
    });

    setText(els.title, done ? 'Verification complete' : 'Step ' + (step + 1) + ' of ' + STEPS.length);

    let hint = message;
    if (!hint) {
      if (done) {
        hint = 'All checks passed.';
      } else if (poseOk && held >= 1 && ageHits < AGE_CONFIRMATIONS) {
        hint = 'Hold still. Waiting for the generated face to be recognised...';
      } else if (now() - stepStart > 20000) {
        hint = STEPS[step].label + '. Try a slightly smaller turn and hold still.';
      } else {
        hint = STEPS[step].label;
      }
    }
    if (DEBUG && pose) {
      hint += '  [yaw ' + pose.yaw.toFixed(3) + ', pitch ' + pose.pitch.toFixed(3) +
        (delta ? ', dYaw ' + delta.yaw.toFixed(3) + ', dPitch ' + delta.pitch.toFixed(3) : '') + ']';
    }
    setText(els.hint, hint);

    els.chipPose.classList.toggle('ok', done || (poseOk && held >= 1));
    els.chipAge.classList.toggle('ok', done || ageHits >= AGE_CONFIRMATIONS);

    els.done.hidden = !done;
    if (els.secret) els.secret.hidden = !done;   // secret button only appears once verified
    if (done && ages.length) {
      const mean = ages.reduce(function (a, b) { return a + b; }, 0) / ages.length;
      setText(els.doneText, 'Verified. Estimated age of generated face: ' + Math.round(mean));
    }
  }

  function advance() {
    if (step === 0 && calib.length) baseline = average(calib);
    step++;
    holdStart = 0;
    ageHits = 0;
    calib = [];
    recent = [];
    poseOk = false;
    stepStart = now();
    if (step >= STEPS.length) done = true;
  }

  // ── PUBLIC ──

  function start() {
    if (!els) cacheElements();
    started = true;
    stepStart = now();
    render();
  }

  function reset() {
    done = false;
    step = 0;
    baseline = null;
    calib = [];
    recent = [];
    holdStart = 0;
    ageHits = 0;
    poseOk = false;
    ages = [];
    stepStart = now();
    render();
  }

  // Call every frame with the first face prediction (or null)
  function update(face) {
    if (!started || done) return;

    const raw = face ? measurePose(face) : null;

    if (!raw) {
      recent = [];
      holdStart = 0;
      ageHits = 0;
      poseOk = false;
      render('No face detected. Center your face in the camera.');
      return;
    }

    recent.push(raw);
    if (recent.length > SMOOTH) recent.shift();

    const pose = average(recent);
    const delta = baseline
      ? { yaw: pose.yaw - baseline.yaw, pitch: pose.pitch - baseline.pitch }
      : null;

    const ok = STEPS[step].test(pose, delta);

    if (ok) {
      if (!holdStart) holdStart = now();
      if (step === 0) calib.push(pose);
    } else {
      holdStart = 0;
      ageHits = 0;
      calib = [];
    }
    poseOk = ok;

    if (ok && now() - holdStart >= HOLD_MS && ageHits >= AGE_CONFIRMATIONS) {
      advance();
    }

    render(null, pose, delta);
  }

  // Call when a generation starts. Returns the step number if the pose has
  // been held long enough for this generation to count, otherwise -1.
  function tag() {
    if (started && !done && poseOk && holdStart && now() - holdStart >= 300) return step;
    return -1;
  }

  // Call with every age result from the age page
  function onAge(data) {
    if (!started || done) return;
    if (data.id !== step || data.age === null || !poseOk) return;
    ageHits++;
    ages.push(data.age);
  }

  return { start: start, reset: reset, update: update, tag: tag, onAge: onAge };

})();
