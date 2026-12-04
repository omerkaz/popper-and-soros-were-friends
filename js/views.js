// The one list of views. Navigation (rail + tab bar), the command palette, the placeholder
// stub and the About maps are all derived from this array — edit here, nowhere else.
//
// The four working views are ordered as Popper's tetradic schema  P₁ → TT → EE → P₂ :
// the problem situation (what we know), the tentative theory (a conjecture with a refutation
// condition), error elimination (the market tests it), the new problem situation (what survived
// becomes method; what died is recorded as "no edge").

export const VIEWS = [
  {
    id: 'atlas', tag: 'P₁', name: 'Atlas', gloss: 'harita',
    surface: 'Explore', module: 'C',
    role: 'Bildiğimiz her şey tek bir graph üzerinde: ontology, mentor KB, research bulguları.',
    data: ['graph', 'kb', 'research'], key: 'a',
  },
  {
    id: 'ledger', tag: 'TT', name: 'Ledger', gloss: 'defter',
    surface: 'Operate', module: 'D',
    role: 'Her görüş bir conjecture: claim, instrument, TF ve onu neyin çürüteceği.',
    data: ['ledger.seed'], key: 'l',
  },
  {
    id: 'loop', tag: 'EE', name: 'Loop', gloss: 'döngü',
    surface: 'Monitor', module: 'D',
    role: 'Piyasa test eder: bias, zone, Gann73 ve reflexivity — anlatı ne dedi, fiyat ne yaptı.',
    data: ['state', 'candles/XAUUSD_4h'], key: 'o',
  },
  {
    id: 'method', tag: 'P₂', name: 'Method', gloss: 'yöntem',
    surface: 'Learn', module: 'C',
    role: 'Hayatta kalan kurallar (ders·dakika atıflı) ve edge’i olmayanlar, aynı açıklıkla.',
    data: ['kb', 'research'], key: 'm',
  },
];

export const ABOUT = {
  id: 'about', tag: '∴', name: 'Hakkında', gloss: 'neden',
  surface: 'Learn', module: 'A',
  role: 'Popper ile Soros neden aynı masada: fikir, döngü ve dürüstlük kuralları.',
  data: ['meta'], key: 'h',
};

export const ALL = [...VIEWS, ABOUT];
export const byId = (id) => ALL.find((v) => v.id === id) || null;
export const TITLE = 'popper and soros were friends';
