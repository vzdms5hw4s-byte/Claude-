// Tijdlijn: scènes en overgangen (globale tijd in seconden).
export const SCENES = [
  { id: 'bigbang', title: 'Oerknal', start: 0, end: 20, load: () => import('./s1-bigbang.js') },
  { id: 'cmb', title: 'Eerste atomen', start: 20, end: 40, load: () => import('./s2-cmb.js') },
  { id: 'web', title: 'Eerste sterren', start: 40, end: 60, load: () => import('./s3-web.js') },
  { id: 'galaxy', title: 'Melkweg', start: 60, end: 85, load: () => import('./s4-galaxy.js') },
  { id: 'nebula', title: 'Nevel', start: 85, end: 105, load: () => import('./s5-nebula.js') },
  { id: 'supernova', title: 'Supernova', start: 105, end: 125, load: () => import('./s6-supernova.js') },
  { id: 'blackhole', title: 'Zwart gat', start: 125, end: 150, load: () => import('./s7-blackhole.js') },
  { id: 'solar', title: 'Zonnestelsel', start: 150, end: 180, load: () => import('./s8-solar.js') },
];

// Hoofdstukken voor de tijdlijn in de preview (scène 9 = einde van scène 8)
export const CHAPTERS = [
  { t: 0, label: '1 · Oerknal' },
  { t: 20, label: '2 · Eerste atomen' },
  { t: 40, label: '3 · Eerste sterren' },
  { t: 60, label: '4 · Melkweg' },
  { t: 85, label: '5 · Nevel' },
  { t: 105, label: '6 · Supernova' },
  { t: 125, label: '7 · Zwart gat' },
  { t: 150, label: '8 · Zonnestelsel' },
  { t: 175, label: '9 · Eindtitel' },
];

// Overgang i ligt tussen scène i en i+1. fx(p) geeft extra effecten voor voortgang p ∈ [0,1].
const bell = (p, w = 0.22) => Math.exp(-(((p - 0.5) / w) ** 2));
export const TRANSITIONS = [
  { dur: 3.0 },
  { dur: 2.6 },
  { dur: 2.4, fx: (p) => ({ zoomA: 0.35 * Math.sin(Math.PI * p) * p, zoomB: 0.25 * (1 - p) * Math.sin(Math.PI * p) }) },
  { dur: 2.4, fx: (p) => ({ zoomA: 0.3 * Math.sin(Math.PI * p) }) },
  { dur: 2.2 },
  { dur: 2.6, fx: (p) => ({ lens: 0.16 * Math.sin(Math.PI * Math.min(1, p * 1.2)) }) },
  { dur: 1.8, fx: (p) => ({ flash: 6.0 * bell(p, 0.18) }) },
];
