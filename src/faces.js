// ===== Rostos realistas dos professores =====
// Gerados uma vez com o Gemini (com a chave do próprio usuário) e guardados no aparelho (IndexedDB).
// Cada professor tem 3 fotos da mesma pessoa: boca fechada, falando e sorrindo.
// Alternar entre "fechada" e "falando" enquanto o áudio toca dá o efeito de fala.
// Sem as fotos extras (ex.: plano gratuito sem cota de imagens), basta saber onde fica a boca
// (a pessoa toca nela uma vez): o queixo da foto desce e sobe enquanto o professor fala.
import { aiImage } from "./ai.js";

const DB = "inglesei-rostos", STORE = "rostos";
const faces = new Map(); // id -> { base, talk?, smile? } (data URLs)
let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  return dbPromise;
}

/** Carrega os rostos salvos para a memória (chamar ao abrir o app). */
export async function loadFaces() {
  const d = await db();
  if (!d) return;
  await new Promise((resolve) => {
    try {
      const store = d.transaction(STORE).objectStore(STORE);
      const req = store.openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return resolve();
        if (c.value && c.value.base) faces.set(c.key, c.value);
        c.continue();
      };
      req.onerror = () => resolve();
    } catch { resolve(); }
  });
}
export const faceSet = (id) => faces.get(id) || null;
export const hasFace = (id) => faces.has(id);

export async function saveFace(id, set) {
  faces.set(id, set);
  const d = await db();
  if (!d) return;
  try { d.transaction(STORE, "readwrite").objectStore(STORE).put(set, id); } catch { /* sem espaço: fica só na memória */ }
}
export async function removeFace(id) {
  faces.delete(id);
  const d = await db();
  if (!d) return;
  try { d.transaction(STORE, "readwrite").objectStore(STORE).delete(id); } catch { /* nada */ }
}

/** Reduz a foto para 384 px (JPEG) para ocupar pouco espaço. */
function shrink(dataUrl, side = 384) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(img.width, img.height);
      const c = document.createElement("canvas");
      c.width = c.height = side;
      c.getContext("2d").drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, side, side);
      resolve(c.toDataURL("image/jpeg", 0.86));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

const PHOTO_STYLE = "Photorealistic head-and-shoulders portrait photo of a real person, centered, looking straight into the camera, as if on a friendly video call. Soft natural window light, softly blurred cozy home background, square 1:1 framing, sharp focus on the eyes. No text, no logos, no watermark.";
const SAME = "Edit this photo. Keep the exact same person, face, hair, clothes, framing, lighting and background, pixel-aligned. Change only the mouth:";
export const FACE_PROMPTS = {
  base: (look) => `${PHOTO_STYLE} The person: ${look}. Calm, friendly expression with the mouth gently closed.`,
  talk: `${SAME} the mouth is open in the middle of speaking a word, lips apart, a little of the upper teeth showing. Nothing else changes.`,
  smile: `${SAME} a warm, natural, happy smile showing the teeth. Nothing else changes.`,
};

/**
 * Cria as 3 fotos de um professor. look = descrição da pessoa (em inglês).
 * Se `base` vier (ex.: a foto do próprio usuário), cria só as expressões a partir dela.
 * onStep(n, total, texto) mostra o progresso. Devolve o conjunto salvo.
 */
export async function createFace(id, { look, base, onStep, signal } = {}) {
  const total = base ? 2 : 3;
  let step = 0;
  const tick = (msg) => onStep?.(++step, total, msg);
  if (!base) {
    tick("Criando o rosto...");
    base = await shrink(await aiImage(FACE_PROMPTS.base(look), { signal }));
    await saveFace(id, { base });
  }
  const set = { base };
  // As expressões são um bônus: se a cota acabar, o rosto continua funcionando (só com movimento).
  try {
    tick("Criando o rosto falando...");
    set.talk = await shrink(await aiImage(FACE_PROMPTS.talk, { image: base, signal }));
    await saveFace(id, { ...set });
    tick("Criando o sorriso...");
    set.smile = await shrink(await aiImage(FACE_PROMPTS.smile, { image: base, signal }));
  } catch (e) {
    if (e.code === "cancelled") throw e;
    set.partial = e.code || "erro";
  }
  await saveFace(id, set);
  return set;
}

/** Lê uma foto escolhida pelo usuário e devolve um quadrado de 384 px (JPEG). */
export function photoFromFile(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const side = Math.min(img.width, img.height);
      const c = document.createElement("canvas");
      c.width = c.height = 384;
      c.getContext("2d").drawImage(img, (img.width - side) / 2, (img.height - side) / 3, side, side, 0, 0, 384, 384);
      URL.revokeObjectURL(img.src);
      resolve(c.toDataURL("image/jpeg", 0.86));
    };
    img.onerror = () => reject(new Error("imagem inválida"));
    img.src = URL.createObjectURL(file);
  });
}

/** HTML do rosto realista. Classes no elemento pai: "talking" (fala), "smiling", "listening", "thinking". */
export function realFaceHTML(set, size, name) {
  const alt = (name || "Professor").replace(/"/g, "");
  const jaw = !set.talk && set.mouth;
  const pos = jaw ? `--mx:${(set.mouth.x * 100).toFixed(1)}%;--my:${(set.mouth.y * 100).toFixed(1)}%;` : "";
  return `<div class="real-face${set.talk ? " has-talk" : ""}${jaw ? " has-jaw" : ""}" style="width:${size}px;height:${size}px;${pos}">`
    + `<img class="rf-base" src="${set.base}" alt="${alt}">`
    + (set.talk ? `<img class="rf-talk" src="${set.talk}" alt="" aria-hidden="true">` : "")
    + (jaw ? `<span class="rf-cavity" aria-hidden="true"></span><span class="rf-jaw" aria-hidden="true"><img src="${set.base}" alt=""></span>` : "")
    + (set.smile ? `<img class="rf-smile" src="${set.smile}" alt="" aria-hidden="true">` : "")
    + `<span class="ring"></span></div>`;
}
