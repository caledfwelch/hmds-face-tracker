import { watchFaces } from './wall-db.js';

const grid = document.getElementById('wallGrid');
const statusEl = document.getElementById('wallStatus');

const shown = new Map(); // face id → element, so existing tiles never reload

function makeTile(face) {
  const tile = document.createElement('figure');
  tile.className = 'tile';
  tile.tabIndex = 0;

  const faceImg = new Image();
  faceImg.className = 'tile-face';
  faceImg.alt = 'A face generated from a visitor\u2019s drawing';
  faceImg.src = face.face;

  const sketchImg = new Image();
  sketchImg.className = 'tile-sketch';
  sketchImg.alt = 'The drawing that made this face';
  sketchImg.src = face.sketch || '';

  tile.append(faceImg, sketchImg);

  if (typeof face.age === 'number') {
    const badge = document.createElement('span');
    badge.className = 'tile-age';
    badge.textContent = 'Age ' + face.age;
    tile.append(badge);
  }

  return tile;
}

function render(faces) {
  const current = new Set(faces.map(function (f) { return f.id; }));

  // Remove tiles that were deleted from the database
  shown.forEach(function (el, id) {
    if (!current.has(id)) {
      el.remove();
      shown.delete(id);
    }
  });

  // Oldest first, each prepended, so the newest ends up on top-left
  faces.slice().reverse().forEach(function (f) {
    if (!f.face || shown.has(f.id)) return;
    const tile = makeTile(f);
    shown.set(f.id, tile);
    grid.prepend(tile);
  });

  const n = shown.size;
  statusEl.textContent = n === 0
    ? 'No faces yet. Be the first to draw one.'
    : n + (n === 1 ? ' face on the wall' : ' faces on the wall');
}

watchFaces(
  render,
  function (error) {
    console.error(error);
    statusEl.textContent = 'Could not load the wall: ' + (error.message || error);
  }
);
