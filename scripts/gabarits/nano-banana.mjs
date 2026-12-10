// Fabrique les photos de gabarit d'un modèle sans séance photo, avec Nano Banana 2 (gemini-3.1-flash-image).
// Design : docs/superpowers/specs/2026-12-10-gabarits-nano-banana-design.md
//   node scripts/gabarits/nano-banana.mjs sources   "<dossier>" <Modèle> <RÉF> <Couleur>=<CODE> …
//        → photos à plat Stanley/Stella (PFM0 face, PBM0 dos) dans <dossier>/sources/
//   node scripts/gabarits/nano-banana.mjs maitresse "<dossier>" <Modèle> <Couleur> [--essais 3] [--style <image>]
//        → essais avec volume dans <dossier>/essais/ ; Uriel en choisit un, copié en "<Modèle> <Couleur>.png"
//   node scripts/gabarits/nano-banana.mjs importer  "<image>" "<dossier>" <Modèle> <Couleur> [Verso]
//        → une maîtresse faite à la main dans Gemini (fond uni), détourée en "<Modèle> <Couleur>.png"
//   node scripts/gabarits/nano-banana.mjs teindre   "<dossier>" <Modèle> <Couleur maîtresse>
//        → chaque autre couleur des sources, teinte par script (sans IA, gratuit) : "<Modèle> <Couleur>.png" (+ " Verso")
//   node scripts/gabarits/nano-banana.mjs decliner  "<dossier>" <Modèle> <Couleur maîtresse> [<Couleur> …]
//        → secours par IA, pour une couleur que « teindre » rend mal (chinés) : même sortie
//   node scripts/gabarits/nano-banana.mjs --test   → vérifie détourage, recouvrement et teinture, sans appel à l'API
// Clé GEMINI_API_KEY dans .env.local (ou l'environnement).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import sharp from 'sharp';

const MODELE_IA = 'gemini-3.1-flash-image';
const SEUIL_FORME = 0.97; // recouvrement minimal des silhouettes déclinaison / maîtresse
const FONDS = { 'FF00FF': [255, 0, 255], '00FF00': [0, 255, 0], '0000FF': [0, 0, 255] };
const FACES = [{ suffixe: '', vue: 'PFM0', mot: 'front' }, { suffixe: ' Verso', vue: 'PBM0', mot: 'back' }];

// ---------- images ----------

async function lireRgba(entree) {
  const { data, info } = await sharp(entree).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, largeur: info.width, hauteur: info.height };
}

const ecrirePng = (img, chemin) =>
  sharp(img.data, { raw: { width: img.largeur, height: img.hauteur, channels: 4 } }).png().toFile(chemin);

/** La couleur de fond la plus éloignée du vêtement : le fond se retire sans manger le tissu. */
function fondPour(img) {
  const { data, largeur, hauteur } = img;
  let r = 0, g = 0, b = 0, n = 0;
  for (let y = Math.floor(hauteur * 0.4); y < hauteur * 0.6; y++)
    for (let x = Math.floor(largeur * 0.4); x < largeur * 0.6; x++) {
      const i = (y * largeur + x) * 4; r += data[i]; g += data[i + 1]; b += data[i + 2]; n++;
    }
  const moyenne = [r / n, g / n, b / n];
  return Object.keys(FONDS).sort((a, c) => distance(FONDS[c], moyenne) - distance(FONDS[a], moyenne))[0];
}

const distance = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

/** Retire un fond uni : la couleur réelle du fond est lue sur les bords (l'IA ne tombe jamais pile sur la teinte demandée). */
function detourer(img) {
  const { data, largeur, hauteur } = img;
  const bords = [];
  for (let x = 0; x < largeur; x += 8) bords.push(x * 4, ((hauteur - 1) * largeur + x) * 4);
  for (let y = 0; y < hauteur; y += 8) bords.push(y * largeur * 4, (y * largeur + largeur - 1) * 4);
  const mediane = (k) => bords.map((i) => data[i + k]).sort((a, b) => a - b)[bords.length >> 1];
  const fond = [mediane(0), mediane(1), mediane(2)];
  const sortie = Buffer.from(data);
  for (let i = 0; i < sortie.length; i += 4) {
    const d = distance([data[i], data[i + 1], data[i + 2]], fond);
    sortie[i + 3] = Math.round(255 * Math.min(1, Math.max(0, (d - 30) / 40)));
  }
  // Les pixels du bord gardent un peu du fond : plus sombres une fois teints, ils font un liseré sur les couleurs claires
  // (vu sur l'Ecru, 10/12/2026). On rogne la silhouette d'un pixel.
  const alpha = Uint8Array.from({ length: largeur * hauteur }, (_, p) => sortie[p * 4 + 3]);
  for (let y = 0; y < hauteur; y++) for (let x = 0; x < largeur; x++) {
    let min = 255;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx;
      min = Math.min(min, yy < 0 || xx < 0 || yy >= hauteur || xx >= largeur ? 0 : alpha[yy * largeur + xx]);
    }
    sortie[(y * largeur + x) * 4 + 3] = min;
  }
  return { data: sortie, largeur, hauteur };
}

/** Recadre au rectangle des pixels visibles. */
function auRas(img) {
  const { data, largeur, hauteur } = img;
  let x0 = largeur, y0 = hauteur, x1 = -1, y1 = -1;
  for (let y = 0; y < hauteur; y++) for (let x = 0; x < largeur; x++)
    if (data[(y * largeur + x) * 4 + 3]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < 0) return img;
  const l = x1 - x0 + 1, h = y1 - y0 + 1, sortie = Buffer.alloc(l * h * 4);
  for (let y = 0; y < h; y++) data.copy(sortie, y * l * 4, ((y + y0) * largeur + x0) * 4, ((y + y0) * largeur + x1 + 1) * 4);
  return { data: sortie, largeur: l, hauteur: h };
}

// La toile des mockups de t-shirts sur la boutique (mesurée le 10/12/2026) : 1100 × 1260, vêtement à ~7,5 % du haut,
// ~9 % du bas, centré avec au moins ~8 % de chaque côté.
const TOILE = { largeur: 1100, hauteur: 1260, haut: 95, bas: 119, cote: 92 };

/** Le vêtement recadré, agrandi au plus grand dans les marges de la toile, centré en largeur, collé à la marge haute. */
async function surToile(img) {
  const k = Math.min((TOILE.hauteur - TOILE.haut - TOILE.bas) / img.hauteur, (TOILE.largeur - 2 * TOILE.cote) / img.largeur);
  const l = Math.round(img.largeur * k), h = Math.round(img.hauteur * k);
  const vetement = await sharp(img.data, { raw: { width: img.largeur, height: img.hauteur, channels: 4 } }).resize(l, h).png().toBuffer();
  return lireRgba(await sharp({ create: { width: TOILE.largeur, height: TOILE.hauteur, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: vetement, left: Math.round((TOILE.largeur - l) / 2), top: TOILE.haut }]).png().toBuffer());
}

/** Part des pixels opaques communs aux deux silhouettes (intersection sur union). */
function recouvrement(a, b) {
  let inter = 0, union = 0;
  for (let i = 3; i < a.data.length; i += 4) {
    const pa = a.data[i] > 127, pb = b.data[i] > 127;
    if (pa && pb) inter++;
    if (pa || pb) union++;
  }
  return union ? inter / union : 0;
}

/** Les couleurs de la déclinaison, la forme exacte de la maîtresse. */
function formeDe(couleur, maitresse) {
  const data = Buffer.from(couleur.data);
  for (let i = 3; i < data.length; i += 4) data[i] = maitresse.data[i];
  return { data, largeur: maitresse.largeur, hauteur: maitresse.hauteur };
}

// sRGB ↔ Lab (D65) : on garde la lumière de la maîtresse (plis, ombres) et on pose la teinte mesurée.
const lin = (c) => (c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const gam = (c) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)));
const fLab = (t) => t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
const fLabInv = (t) => t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) / (24389 / 27);
function versLab(r, g, b) {
  [r, g, b] = [lin(r), lin(g), lin(b)];
  const x = fLab((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), y = fLab(0.2126 * r + 0.7152 * g + 0.0722 * b), z = fLab((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
function depuisLab(L, a, bb) {
  const y = (L + 16) / 116, x = fLabInv(y + a / 500) * 0.95047, z = fLabInv(y - bb / 200) * 1.08883, Y = fLabInv(y);
  return [gam(3.2406 * x - 1.5372 * Y - 0.4986 * z), gam(-0.9689 * x + 1.8758 * Y + 0.0415 * z), gam(0.0557 * x - 0.2040 * Y + 1.0570 * z)];
}

/** La couleur du tissu sur une photo à plat : médiane Lab du centre du vêtement. */
function teinteDe(img) {
  const { data, largeur, hauteur } = img, Ls = [], as = [], bs = [];
  for (let y = Math.floor(hauteur * 0.45); y < hauteur * 0.75; y += 2)
    for (let x = Math.floor(largeur * 0.3); x < largeur * 0.45; x += 2) { // à gauche de la patte de boutonnage
      const i = (y * largeur + x) * 4, [L, a, b] = versLab(data[i], data[i + 1], data[i + 2]);
      Ls.push(L); as.push(a); bs.push(b);
    }
  const med = (t) => t.sort((p, q) => p - q)[t.length >> 1];
  return [med(Ls), med(as), med(bs)];
}

/** Recolore la maîtresse sans IA : sa lumière (écart à sa clarté moyenne) sur la teinte cible ; forme identique par construction. */
function recolorer(maitresse, [Lt, at, bt]) {
  const { data } = maitresse;
  let somme = 0, n = 0;
  const Ls = new Float32Array(data.length / 4);
  for (let i = 0; i < data.length; i += 4) {
    Ls[i / 4] = versLab(data[i], data[i + 1], data[i + 2])[0];
    if (data[i + 3] > 127) { somme += Ls[i / 4]; n++; }
  }
  const Lm = somme / n;
  const haut = Math.min(1, (100 - Lt) / Math.max(1, 100 - Lm)), bas = Math.min(1, Lt / Math.max(1, Lm));
  const sortie = Buffer.from(data);
  for (let i = 0; i < data.length; i += 4) {
    const d = Ls[i / 4] - Lm;
    [sortie[i], sortie[i + 1], sortie[i + 2]] = depuisLab(Lt + d * (d > 0 ? haut : bas), at, bt);
  }
  return { data: sortie, largeur: maitresse.largeur, hauteur: maitresse.hauteur };
}

async function surFond(chemin, hex) {
  const [r, g, b] = FONDS[hex];
  return sharp(chemin).flatten({ background: { r, g, b } }).resize({ width: 1600, withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
}

// ---------- Nano Banana 2 ----------

function cleApi() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  const ligne = existsSync('.env.local') && readFileSync('.env.local', 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).find((l) => l.startsWith('GEMINI_API_KEY='));
  if (!ligne) throw new Error('GEMINI_API_KEY absente (.env.local ou environnement)');
  return ligne.slice(15).trim().replace(/^"|"$/g, '');
}

/** Une image générée, depuis un texte et des images (JPEG). API Interactions, d'après la doc AI Studio de déc. 2026. */
async function generer(texte, images, ratio) {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST',
    headers: { 'x-goog-api-key': cleApi(), 'Api-Revision': '2026-05-20', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODELE_IA,
      input: [{ type: 'text', text: texte }, ...images.map((b) => ({ type: 'image', mime_type: 'image/jpeg', data: b.toString('base64') }))],
      response_format: { type: 'image', mime_type: 'image/png', aspect_ratio: ratio, image_size: '2K' },
    }),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Nano Banana 2 : HTTP ${r.status} ${JSON.stringify(json).slice(0, 400)}`);
  const image = trouverImage(json);
  if (!image) throw new Error(`Nano Banana 2 : pas d'image dans la réponse ${JSON.stringify(json).slice(0, 400)}`);
  return Buffer.from(image, 'base64');
}

// La doc place l'image dans steps[].content[] ; on la cherche partout pour ne pas dépendre de la forme exacte.
function trouverImage(o) {
  if (!o || typeof o !== 'object') return null;
  if (o.type === 'image' && typeof o.data === 'string') return o.data;
  if (o.inlineData?.data) return o.inlineData.data;
  for (const v of Object.values(o)) { const t = trouverImage(v); if (t) return t; }
  return null;
}

const ratioDe = async (chemin) => { const m = await sharp(chemin).metadata(); return m.width / m.height < 0.9 ? '4:5' : '1:1'; };

const consigneFond = (hex) => `Background: a perfectly flat, uniform pure #${hex} color, edge to edge, with no shadow, gradient or floor.`;

// ---------- commandes ----------

async function sources(dossier, modele, ref, paires) {
  mkdirSync(join(dossier, 'sources'), { recursive: true });
  for (const paire of paires) {
    const [couleur, code] = paire.split('=');
    for (const f of FACES) {
      const url = `https://res.cloudinary.com/www-stanleystella-com/image/upload/v1/TechnicalNames/${f.vue}_${ref}_${code}.jpg`;
      const r = await fetch(url);
      if (!r.ok) { console.log(`  ${couleur}${f.suffixe} : absente (${r.status})`); continue; }
      writeFileSync(join(dossier, 'sources', `${modele} ${couleur}${f.suffixe}.jpg`), Buffer.from(await r.arrayBuffer()));
      console.log(`  ${couleur}${f.suffixe} : ok`);
    }
  }
}

async function maitresse(dossier, modele, couleur, essais, style) {
  mkdirSync(join(dossier, 'essais'), { recursive: true });
  for (const f of FACES) {
    const source = join(dossier, 'sources', `${modele} ${couleur}${f.suffixe}.jpg`);
    if (!existsSync(source)) continue;
    const hex = fondPour(await lireRgba(source));
    const images = [await sharp(source).resize({ width: 1600 }).jpeg().toBuffer()];
    if (style) images.push(await sharp(style).flatten({ background: '#ffffff' }).resize({ width: 1200, withoutEnlargement: true }).jpeg().toBuffer());
    const texte = `Image 1 is a flat-lay packshot of a garment, ${f.mot} view. Recreate this exact garment as a professional e-commerce `
      + `ghost-mannequin photo (invisible mannequin), ${f.mot} view, facing the camera: natural 3D volume as if worn by an invisible body, `
      + `soft realistic folds, the same color, fabric texture, collar, buttons, seams and proportions. Add no logo, print or text. `
      + `Centered, the whole garment visible with a margin around it. `
      + (style ? 'Image 2 only shows the lighting and volume style to match; ignore its garment type and color. ' : '')
      + consigneFond(hex);
    for (let n = 1; n <= essais; n++) {
      const sortie = join(dossier, 'essais', `${modele} ${couleur}${f.suffixe} essai-${n}.png`);
      await ecrirePng(detourer(await lireRgba(await generer(texte, images, await ratioDe(source)))), sortie);
      console.log(`  ${sortie}`);
    }
  }
  console.log(`\nChoisir un essai par face et le copier en "${modele} ${couleur}.png" (et " Verso") dans ${dossier}, puis « decliner ».`);
}

function couleursDes(dossier, modele, couleurMaitresse, choisies) {
  const prefixe = `${modele} `;
  return readdirSync(join(dossier, 'sources'))
    .filter((n) => n.startsWith(prefixe) && n.endsWith('.jpg') && !n.endsWith(' Verso.jpg'))
    .map((n) => n.slice(prefixe.length, -4))
    .filter((c) => c !== couleurMaitresse && (!choisies.length || choisies.includes(c)));
}

async function teindre(dossier, modele, couleurMaitresse) {
  for (const f of FACES) {
    const cheminMaitresse = join(dossier, `${modele} ${couleurMaitresse}${f.suffixe}.png`);
    if (!existsSync(cheminMaitresse)) continue;
    const maitresse = await lireRgba(cheminMaitresse);
    for (const couleur of couleursDes(dossier, modele, couleurMaitresse, [])) {
      const source = join(dossier, 'sources', `${modele} ${couleur}${f.suffixe}.jpg`);
      if (!existsSync(source)) continue;
      const nom = `${modele} ${couleur}${f.suffixe}.png`;
      await ecrirePng(recolorer(maitresse, teinteDe(await lireRgba(source))), join(dossier, nom));
      console.log(`  ${nom}`);
    }
  }
  console.log('\nComparer chaque teinte à sa photo Stanley/Stella ; une couleur mal rendue repasse par « decliner ».');
}

async function decliner(dossier, modele, couleurMaitresse, choisies = []) {
  const couleurs = couleursDes(dossier, modele, couleurMaitresse, choisies);
  let ratees = 0;
  for (const f of FACES) {
    const cheminMaitresse = join(dossier, `${modele} ${couleurMaitresse}${f.suffixe}.png`);
    if (!existsSync(cheminMaitresse)) continue;
    const forme = await lireRgba(cheminMaitresse);
    for (const couleur of couleurs) {
      const source = join(dossier, 'sources', `${modele} ${couleur}${f.suffixe}.jpg`);
      if (!existsSync(source)) continue;
      const hex = fondPour(await lireRgba(source));
      const texte = `Image 1 is a product photo of a garment. Image 2 shows the same garment in another color. `
        + `Reproduce image 1 exactly — same shape, outline, folds, framing, size, lighting, collar and buttons — `
        + `changing only the fabric color (and buttons, if they are tone on tone) to match the garment in image 2 exactly, `
        + `including its heather or melange texture if it has one. ` + consigneFond(hex);
      const images = [await surFond(cheminMaitresse, hex), await sharp(source).resize({ width: 1600 }).jpeg().toBuffer()];
      let meilleur = null;
      for (let essai = 1; essai <= 3 && !(meilleur?.score >= SEUIL_FORME); essai++) {
        const brute = await sharp(await generer(texte, images, await ratioDe(cheminMaitresse)))
          .resize(forme.largeur, forme.hauteur, { fit: 'fill' }).png().toBuffer();
        const image = detourer(await lireRgba(brute));
        const score = recouvrement(image, forme);
        if (!meilleur || score > meilleur.score) meilleur = { image, score };
      }
      const nom = `${modele} ${couleur}${f.suffixe}.png`;
      await ecrirePng(formeDe(meilleur.image, forme), join(dossier, nom));
      const ok = meilleur.score >= SEUIL_FORME;
      if (!ok) ratees++;
      console.log(`  ${ok ? 'ok ' : 'À REVOIR'} ${nom} — forme ${(meilleur.score * 100).toFixed(1)} %`);
    }
  }
  console.log(ratees ? `\n${ratees} déclinaison(s) dont la forme a bougé : à regarder avant de les déposer.` : '\nToutes les formes collent à la maîtresse.');
}

function test() {
  const carre = (l, h, rgb, interieur) => {
    const data = Buffer.alloc(l * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < l; x++) {
      const i = (y * l + x) * 4, dedans = interieur(x, y);
      [data[i], data[i + 1], data[i + 2]] = dedans ? rgb : [250, 5, 250]; data[i + 3] = 255;
    }
    return { data, largeur: l, hauteur: h };
  };
  const a = detourer(carre(40, 40, [20, 20, 20], (x, y) => x >= 10 && x < 30 && y >= 10 && y < 30));
  assert.equal(a.data[3], 0, 'le fond devient transparent');
  assert.equal(a.data[(20 * 40 + 20) * 4 + 3], 255, 'le vêtement reste opaque');
  assert.equal(recouvrement(a, a), 1);
  const ras = auRas(a);
  assert.ok(ras.largeur < 40 && ras.data[3] === 255, 'recadré au ras du vêtement');
  const b = detourer(carre(40, 40, [20, 20, 20], (x, y) => x >= 12 && x < 32 && y >= 10 && y < 30));
  assert.ok(recouvrement(a, b) < SEUIL_FORME, 'un décalage de 2 px est vu');
  assert.equal(recouvrement(formeDe(b, a), a), 1, 'la forme de la maîtresse est imposée');
  assert.equal(fondPour(carre(10, 10, [230, 80, 160], () => true)), '00FF00', 'pas de fond magenta derrière du rose');
  assert.equal(fondPour(carre(10, 10, [30, 120, 40], () => true)), 'FF00FF', 'pas de fond vert derrière du vert');
  for (const rgb of [[200, 40, 60], [10, 20, 60], [250, 250, 245]]) {
    const [r, g, b] = depuisLab(...versLab(...rgb));
    assert.ok(Math.abs(r - rgb[0]) + Math.abs(g - rgb[1]) + Math.abs(b - rgb[2]) <= 3, 'aller-retour Lab');
    const uni = recolorer(carre(10, 10, [128, 128, 128], () => true), versLab(...rgb));
    assert.ok(Math.abs(uni.data[0] - rgb[0]) <= 2 && Math.abs(uni.data[2] - rgb[2]) <= 2, 'un aplat prend exactement la teinte');
  }
  const pli = carre(10, 10, [128, 128, 128], (x) => x < 5); // moitié plus claire
  for (let i = 0; i < pli.data.length; i += 4) if ((i / 4) % 10 < 5) pli.data.fill(160, i, i + 3);
  const teint = recolorer(pli, versLab(200, 40, 60));
  assert.ok(teint.data[0] > teint.data[5 * 4], 'le pli clair reste plus clair une fois teint');
  console.log('ok');
}

const [commande, ...args] = process.argv.slice(2);
const option = (nom, defaut) => { const i = args.indexOf(nom); return i < 0 ? defaut : args.splice(i, 2)[1]; };
if (commande === '--test') test();
else if (commande === 'sources' && args.length >= 4) await sources(args[0], args[1], args[2], args.slice(3));
else if (commande === 'maitresse') {
  const essais = Number(option('--essais', 3)), style = option('--style');
  if (args.length < 3) throw new Error('maitresse "<dossier>" <Modèle> <Couleur>');
  await maitresse(args[0], args[1], args[2], essais, style);
} else if (commande === 'importer' && args.length >= 4) {
  const sortie = join(args[1], `${args[2]} ${args[3]}${args[4] === 'Verso' ? ' Verso' : ''}.png`);
  const img = await surToile(auRas(detourer(await lireRgba(args[0])))); // mêmes marges que les mockups des t-shirts
  await ecrirePng(recolorer(img, teinteDe(img)), sortie); // reteinte dans sa propre couleur : efface le liseré du fond

  console.log(`  ${sortie}`);
} else if (commande === 'teindre' && args.length >= 3) await teindre(args[0], args[1], args[2]);
else if (commande === 'decliner' && args.length >= 3) await decliner(args[0], args[1], args[2], args.slice(3));
else { console.error(readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(0, 12).join('\n')); process.exit(1); }
