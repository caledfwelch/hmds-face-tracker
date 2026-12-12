import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getFirestore, collection, addDoc, serverTimestamp,
  query, orderBy, limit, onSnapshot
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';

export const isConfigured =
  !!firebaseConfig.projectId && !firebaseConfig.projectId.startsWith('YOUR_');

let faces = null;

if (isConfigured) {
  const app = initializeApp(firebaseConfig);
  faces = collection(getFirestore(app), 'faces');
}

function requireSetup() {
  if (!faces) {
    throw new Error('Firebase is not set up yet. Add your config to firebase-config.js.');
  }
}

// Save one face: { face: <jpeg data URL>, sketch: <png data URL>, age: <number or null> }
export async function addFace({ face, sketch, age }) {
  requireSetup();
  const doc = { face, sketch, createdAt: serverTimestamp() };
  if (typeof age === 'number' && isFinite(age)) doc.age = Math.round(age);
  await addDoc(faces, doc);
}

// Live updates: calls onChange(listOfFaces) every time the wall changes (newest first)
export function watchFaces(onChange, onError, max = 200) {
  try {
    requireSetup();
  } catch (error) {
    onError(error);
    return function () {};
  }
  const q = query(faces, orderBy('createdAt', 'desc'), limit(max));
  return onSnapshot(
    q,
    function (snap) {
      onChange(snap.docs.map(function (d) { return { id: d.id, ...d.data() }; }));
    },
    onError
  );
}
