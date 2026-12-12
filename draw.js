// ═══════════════════════════════════════════════════════════════════
// SETTINGS
// ═══════════════════════════════════════════════════════════════════

// Which model turns the drawing into a face.
// Uses the same model as the main page, so nothing extra to upload.
const DRAW_MODEL_PATH = 'assets/model.pict';

const SIZE = 256;            // size the model works at
const SCALE = 2;
const DISPLAY = SIZE * SCALE; // size of the drawing canvas (512)
const STROKE_WEIGHT = 0.5;   // thin lines, as in the original demo

const SAVE_SIZE = 256;       // size of the images saved to the wall
const SAVE_QUALITY = 0.85;   // JPEG quality for the saved face

// ═══════════════════════════════════════════════════════════════════
// VARIABLES
// ═══════════════════════════════════════════════════════════════════

let modelCanvas;
let pix2pix;
let canvasEl;

let statusEl, outputEl, transferBtn, clearBtn, addBtn;

let isDrawing = false;
let lastX = 0;
let lastY = 0;

let modelReady = false;
let busy = false;

let ageFrame, ageReadout;
let ageReady = false;
let ageRequestId = 0;
let ageWaiting = false;
let ageTimer = null;
let latestAge = null;     // estimated age of the generated face (number) or null

let latestFace = null;    // JPEG data URL of the generated face, ready to add to the wall
let latestSketch = null;  // PNG data URL of the drawing that produced it

// ═══════════════════════════════════════════════════════════════════
// FLOYD-STEINBERG DITHER (same as the main page)
// ═══════════════════════════════════════════════════════════════════

function ditherFloydSteinbergColor(pg) {
  pg.loadPixels();

  const w = pg.width;
  const h = pg.height;

  const r = new Float32Array(w * h);
  const g = new Float32Array(w * h);
  const b = new Float32Array(w * h);

  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    r[i] = pg.pixels[o];
    g[i] = pg.pixels[o + 1];
    b[i] = pg.pixels[o + 2];
  }

  const levels = 4;
  const step = 255 / (levels - 1);
  const clamp = v => Math.min(255, Math.max(0, v));
  const quantize = v => Math.round(Math.round(v / step) * step);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;

      const oldR = r[idx], oldG = g[idx], oldB = b[idx];
      const newR = quantize(oldR), newG = quantize(oldG), newB = quantize(oldB);

      r[idx] = newR; g[idx] = newG; b[idx] = newB;

      const errR = oldR - newR, errG = oldG - newG, errB = oldB - newB;

      if (x + 1 < w) {
        r[idx + 1] = clamp(r[idx + 1] + errR * 7 / 16);
        g[idx + 1] = clamp(g[idx + 1] + errG * 7 / 16);
        b[idx + 1] = clamp(b[idx + 1] + errB * 7 / 16);
      }

      if (y + 1 < h) {
        if (x - 1 >= 0) {
          r[idx + w - 1] = clamp(r[idx + w - 1] + errR * 3 / 16);
          g[idx + w - 1] = clamp(g[idx + w - 1] + errG * 3 / 16);
          b[idx + w - 1] = clamp(b[idx + w - 1] + errB * 3 / 16);
        }

        r[idx + w] = clamp(r[idx + w] + errR * 5 / 16);
        g[idx + w] = clamp(g[idx + w] + errG * 5 / 16);
        b[idx + w] = clamp(b[idx + w] + errB * 5 / 16);

        if (x + 1 < w) {
          r[idx + w + 1] = clamp(r[idx + w + 1] + errR * 1 / 16);
          g[idx + w + 1] = clamp(g[idx + w + 1] + errG * 1 / 16);
          b[idx + w + 1] = clamp(b[idx + w + 1] + errB * 1 / 16);
        }
      }
    }
  }

  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    pg.pixels[o] = r[i];
    pg.pixels[o + 1] = g[i];
    pg.pixels[o + 2] = b[i];
    pg.pixels[o + 3] = 255;
  }

  pg.updatePixels();
}

// ═══════════════════════════════════════════════════════════════════
// SETUP
// ═══════════════════════════════════════════════════════════════════

function setup() {
  pixelDensity(1);

  const c = createCanvas(DISPLAY, DISPLAY);
  c.parent('input');
  canvasEl = c.elt;

  background(0);
  stroke(255);
  strokeWeight(STROKE_WEIGHT);
  strokeCap(ROUND);
  strokeJoin(ROUND);
  noFill();

  modelCanvas = createGraphics(SIZE, SIZE);
  modelCanvas.pixelDensity(1);

  statusEl = document.getElementById('status');
  outputEl = document.getElementById('output');
  transferBtn = document.getElementById('transferBtn');
  clearBtn = document.getElementById('clearBtn');
  addBtn = document.getElementById('addBtn');
  ageFrame = document.getElementById('ageFrame');
  ageReadout = document.getElementById('ageReadout');

  // Messages from the hidden age estimator page
  window.addEventListener('message', function (event) {
    if (event.origin !== window.location.origin) return;
    if (event.source !== ageFrame.contentWindow) return;
    const data = event.data;
    if (!data) return;

    if (data.type === 'age-ready') {
      ageReady = true;
    } else if (data.type === 'age-result') {
      if (data.id === ageRequestId && ageWaiting) finishAge(data.age);
    } else if (data.type === 'age-error') {
      console.error('Age estimation failed:', data.message);
      if (ageWaiting) finishAge(null);
    }
  });

  // Keep asking until the age page answers, in case its first message was missed
  const pingAge = setInterval(function () {
    if (ageReady) { clearInterval(pingAge); return; }
    ageFrame.contentWindow.postMessage({ type: 'age-ping' }, window.location.origin);
  }, 500);

  clearBtn.addEventListener('click', clearCanvas);
  transferBtn.addEventListener('click', transfer);
  addBtn.addEventListener('click', addToWall);

  // Drawing with pointer events, so mouse, touch and stylus all work
  canvasEl.addEventListener('pointerdown', onPointerDown);
  canvasEl.addEventListener('pointermove', onPointerMove);
  canvasEl.addEventListener('pointerup', onPointerEnd);
  canvasEl.addEventListener('pointercancel', onPointerEnd);

  describe(
    'A black square drawing canvas. Use a mouse, finger or stylus to sketch a face using thin white lines. Draw simple outlines for eyebrows, eyes, a nose and a mouth, then press Generate.'
  );

  setButtons();

  pix2pix = ml5.pix2pix(DRAW_MODEL_PATH, modelLoaded);
}

function modelLoaded() {
  modelReady = true;
  setStatus('Model loaded! Draw a face, then press Generate.');
  setButtons();
}

// ═══════════════════════════════════════════════════════════════════
// DRAWING
// ═══════════════════════════════════════════════════════════════════

function pointFromEvent(e) {
  const rect = canvasEl.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) * DISPLAY / rect.width,
    y: (e.clientY - rect.top) * DISPLAY / rect.height
  };
}

function onPointerDown(e) {
  isDrawing = true;
  canvasEl.setPointerCapture(e.pointerId);
  const p = pointFromEvent(e);
  lastX = p.x;
  lastY = p.y;
}

function onPointerMove(e) {
  if (!isDrawing) return;
  const p = pointFromEvent(e);
  stroke(255);
  strokeWeight(STROKE_WEIGHT);
  line(lastX, lastY, p.x, p.y);
  lastX = p.x;
  lastY = p.y;
}

function onPointerEnd() {
  isDrawing = false;
}

function clearCanvas() {
  background(0);
}

// ═══════════════════════════════════════════════════════════════════
// GENERATE
// ═══════════════════════════════════════════════════════════════════

function transfer() {
  if (!modelReady || busy) return;

  busy = true;
  latestFace = null;
  latestSketch = null;
  latestAge = null;
  ageWaiting = false;
  clearTimeout(ageTimer);
  ageReadout.textContent = 'Estimated age: ...';
  setButtons();
  setStatus('Generating...');
  outputEl.alt = 'Generating a face from your drawing, please wait.';

  modelCanvas.background(0);
  modelCanvas.image(get(), 0, 0, SIZE, SIZE);

  // Snapshot of exactly what the model sees, saved with the face
  const sketchURL = modelCanvas.elt.toDataURL('image/png');

  pix2pix.transfer(modelCanvas.elt, function (err, result) {
    if (err || !result || !result.src) {
      console.error(err);
      setStatus('Something went wrong generating the face. Check the console and try again.');
      busy = false;
      setButtons();
      return;
    }

    requestAge(result.src);   // raw model output, before dithering, reads best

    loadImage(result.src, function (p5img) {
      const tmp = createGraphics(DISPLAY, DISPLAY);
      tmp.pixelDensity(1);
      tmp.image(p5img, 0, 0, DISPLAY, DISPLAY);
      ditherFloydSteinbergColor(tmp);

      // Smaller JPEG copy for the wall (keeps each saved face small)
      const small = document.createElement('canvas');
      small.width = SAVE_SIZE;
      small.height = SAVE_SIZE;
      small.getContext('2d').drawImage(tmp.canvas, 0, 0, SAVE_SIZE, SAVE_SIZE);
      const faceURL = small.toDataURL('image/jpeg', SAVE_QUALITY);

      tmp.canvas.toBlob(function (blob) {
        const old = outputEl.src;
        outputEl.src = URL.createObjectURL(blob);
        if (old.startsWith('blob:')) URL.revokeObjectURL(old);
        outputEl.alt = 'AI-generated face produced from your line drawing.';

        latestFace = faceURL;
        latestSketch = sketchURL;
        busy = false;
        setStatus('Done! Add it to the wall, or draw another.');
        setButtons();
      });

      tmp.remove();
    }, function () {
      setStatus('Could not read the generated image. Try again.');
      busy = false;
      setButtons();
    });
  });
}

// ═══════════════════════════════════════════════════════════════════
// ADD TO WALL
// ═══════════════════════════════════════════════════════════════════

async function addToWall() {
  if (!latestFace || busy) return;

  if (typeof window.addFaceToWall !== 'function') {
    setStatus('The wall is not connected yet. Check wall-db.js and firebase-config.js.');
    return;
  }

  busy = true;
  setButtons();
  setStatus('Adding to the wall...');

  try {
    await window.addFaceToWall({ face: latestFace, sketch: latestSketch, age: latestAge });
    latestFace = null;     // stops the same face being added twice
    latestSketch = null;
    setStatus('Added to the wall! Draw another, or open the wall to see it.');
  } catch (error) {
    console.error(error);
    setStatus('Could not add to the wall: ' + (error.message || error));
  } finally {
    busy = false;
    setButtons();
  }
}

// ═══════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════

function setStatus(text) {
  statusEl.textContent = text;
}

function setButtons() {
  transferBtn.disabled = !modelReady || busy;
  addBtn.disabled = !latestFace || busy || ageWaiting;
}

// ═══════════════════════════════════════════════════════════════════
// AGE ESTIMATE
// ═══════════════════════════════════════════════════════════════════

function requestAge(src) {
  ageRequestId++;
  const id = ageRequestId;
  latestAge = null;

  if (!ageReady) {
    ageReadout.textContent = 'Estimated age: unavailable';
    return;
  }

  ageWaiting = true;
  ageReadout.textContent = 'Estimated age: ...';

  clearTimeout(ageTimer);
  ageTimer = setTimeout(function () {
    if (ageRequestId === id && ageWaiting) finishAge(null);
  }, 8000);

  ageFrame.contentWindow.postMessage(
    { type: 'age-image', src: src, id: id },
    window.location.origin
  );
}

function finishAge(age) {
  clearTimeout(ageTimer);
  ageWaiting = false;
  latestAge = (typeof age === 'number') ? Math.round(age) : null;
  ageReadout.textContent = latestAge === null
    ? 'Estimated age: no face found'
    : 'Estimated age: ' + latestAge;
  setButtons();
}
