// ═══════════════════════════════════════════════════════════════════
// TRAINING-STYLE LANDMARKS
//
// Draws FaceMesh points in the same layout as the training images:
// jaw from eye level around the chin (no forehead), short 5-point brows,
// a nose bridge line, a 5-point nose base, eyes, and outer + inner lips.
// ═══════════════════════════════════════════════════════════════════

// ── TUNING ──
const LINE_WEIGHT = 0.5;        // training lines are very thin (0.5 on the 512 canvas = 0.25px at 1024)
const TRAIN_FACE_WIDTH = 0.49;  // brow-to-brow width as a fraction of the canvas
const TRAIN_EYE_Y = 0.47;       // height of the eye line as a fraction of the canvas

// FaceMesh face-oval points (forehead, then down one side, chin, up the other)
const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288,
  397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109
];

// idx = FaceMesh point numbers, n = how many points to keep (evenly spaced)
const TRAIN_SHAPES = [
  { idx: FACE_OVAL.slice(7, 30),             n: 17, closed: false }, // jaw: eye level, round the chin, eye level
  { idx: [156, 70, 63, 105, 66, 107],        n: 5,  closed: false }, // one brow
  { idx: [383, 300, 293, 334, 296, 336],     n: 5,  closed: false }, // other brow
  { idx: [168, 6, 197, 195],                 n: 4,  closed: false }, // nose bridge
  { idx: [98, 97, 2, 326, 327],              n: 5,  closed: false }, // nose base
  { idx: [33, 160, 158, 133, 153, 144],      closed: true },         // one eye
  { idx: [263, 387, 385, 362, 380, 373],     closed: true },         // other eye
  { idx: [61, 37, 0, 267, 291, 375, 321, 17, 91, 146], closed: true }, // outer lips
  { idx: [78, 81, 13, 311, 308, 402, 14, 87], closed: true }         // inner lips (the line between the lips)
];

const BROW_POINTS = [156, 70, 63, 105, 66, 107, 383, 300, 293, 334, 296, 336];
const EYE_POINTS = [33, 160, 158, 133, 153, 144, 263, 387, 385, 362, 380, 373];

function evenlySpaced(points, count) {
  if (!count || points.length <= count) return points;
  const out = [];
  for (let i = 0; i < count; i++) {
    out.push(points[Math.round(i * (points.length - 1) / (count - 1))]);
  }
  return out;
}

function drawDlibStyleLandmarks(face) {
  const mesh = face && face.scaledMesh;
  if (!mesh || mesh.length < 455) return;

  const isPoint = p => p && Number.isFinite(p[0]) && Number.isFinite(p[1]);

  const brows = BROW_POINTS.map(i => mesh[i]).filter(isPoint);
  const eyes = EYE_POINTS.map(i => mesh[i]).filter(isPoint);
  if (brows.length < 4 || eyes.length === 0) return;

  const minX = Math.min(...brows.map(p => p[0]));
  const maxX = Math.max(...brows.map(p => p[0]));
  const browWidth = maxX - minX;
  if (browWidth <= 0) return;

  const eyeY = eyes.reduce((sum, p) => sum + p[1], 0) / eyes.length;

  const scale = (TRAIN_FACE_WIDTH * displaySize) / browWidth;
  const midX = (minX + maxX) / 2;

  // Mirrored left-right, like the original features mode
  const toX = x => displaySize / 2 - (x - midX) * scale;
  const toY = y => TRAIN_EYE_Y * displaySize + (y - eyeY) * scale;

  stroke(255);
  strokeWeight(LINE_WEIGHT);
  strokeCap(ROUND);
  strokeJoin(ROUND);
  noFill();

  TRAIN_SHAPES.forEach(function (shape) {
    const pts = evenlySpaced(shape.idx.map(i => mesh[i]), shape.n).filter(isPoint);
    if (pts.length < 2) return;

    beginShape();
    pts.forEach(p => vertex(toX(p[0]), toY(p[1])));
    if (shape.closed) {
      endShape(CLOSE);
    } else {
      endShape();
    }
  });
}
