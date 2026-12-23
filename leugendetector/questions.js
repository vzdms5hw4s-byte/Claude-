// De vragen, en de volgorde waarin ze komen.

// Oefenvragen: korte feiten waarop iedereen meteen ja of nee weet.
export const FACTS = [
  'Heb je vandaag al gegeten?', 'Heb je een huisdier?', 'Ben je ouder dan dertig?', 'Heb je een broer?', 'Heb je een zus?',
  'Draag je nu een bril?', 'Drink je koffie?', 'Heb je een rijbewijs?', 'Ben je nu binnen?', 'Heb je nu sokken aan?',
  'Is je haar bruin?', 'Ben je linkshandig?', 'Woon je in een flat?', 'Is het buiten donker?', 'Heb je vandaag gedoucht?',
  'Draag je nu een horloge?', 'Heb je blauwe ogen?', 'Zit je nu op een stoel?', 'Heb je een fiets?', 'Eet je vlees?',
  'Is het vandaag maandag?', 'Regent het nu?', 'Heb je een tuin?', 'Kun je zwemmen?', 'Heb je een tatoeage?',
  'Heb je een iPhone?', 'Ben je in de zomer jarig?', 'Speel je een instrument?', 'Heb je weleens gevlogen?', 'Lust je spruitjes?',
  'Heb je thuis een trap?', 'Is je voordeur rood?', 'Heb je krullen?', 'Draag je nu schoenen?', 'Heb je een ring om?',
  'Heb je lang haar?', 'Hou je van chocola?', 'Kun je fluiten?', 'Heb je een kat?', 'Drink je melk?',
  'Hou je van kaas?', 'Kijk je weleens voetbal?', 'Sta je nu rechtop?', 'Heb je vandaag gesport?', 'Kun je skiën?',
  'Draag je nu een spijkerbroek?', 'Lust je pizza?', 'Ben je bang voor spinnen?', 'Heb je een auto?', 'Woon je in een stad?',
  'Draag je oorbellen?', 'Was je vandaag al buiten?', 'Heb je je tanden gepoetst?', 'Lust je olijven?', 'Is het nu ochtend?',
  'Heb je een bad in huis?', 'Kun je op je handen staan?', 'Drink je thee?', 'Heb je een trui aan?', 'Heb je een baard?',
];

// Echte vragen: luchtig, want het oordeel klopt lang niet altijd.
export const QUESTIONS = [
  'Heb jij het laatste koekje gepakt?', 'Heb je ooit een cadeau doorgegeven?', 'Heb je je ooit ziek gemeld zonder ziek te zijn?',
  'Deed je ooit alsof je een berichtje niet zag?', 'Heb je ooit gelogen over wat iets kostte?', 'Vond je je laatste cadeau echt mooi?',
  'Heb je stiekem een serie verder gekeken?', 'Heb je weleens in iemands telefoon gekeken?', 'Ben je nu verliefd?', 'Heb je vandaag al gelogen?',
  'Heb je ooit iets kapotgemaakt en niets gezegd?', 'Heb je ooit gespiekt bij een toets?', 'Heb je ooit over je leeftijd gelogen?',
  'Deed je weleens alsof je sliep?', 'Gaf je ooit een ander de schuld?', 'Zing je onder de douche?', 'Praat je weleens tegen jezelf?',
  'Heb je ooit andermans eten uit de koelkast gepakt?', 'Heb je ooit iemand expres genegeerd?', 'Deed je ooit alsof je een film kende?',
  'Google je jezelf weleens?', 'Heb je ooit een smoes verzonnen om thuis te blijven?', 'Kijk je stiekem naar iemands Instagram?',
  'Zei je ooit "ik ben onderweg" vanaf de bank?', 'Heb je ooit lelijk haar mooi genoemd?', 'Heb je ooit gehuild om een film?',
  'Heb je ooit een geheim doorverteld?', 'Speel je weleens vals met een spelletje?', 'Kwam je ooit expres te laat?',
  'Deed je ooit alsof je niet thuis was?', 'Heb je ooit iets gepost en snel weggehaald?', 'Lees jij de algemene voorwaarden?',
  'Staat je ex nog in je telefoon?', 'Ben je snel jaloers?', 'Eet je weleens in bed?', 'Stuurde je ooit een appje naar de verkeerde?',
  'Heb je ooit vies eten lekker genoemd?', 'Heb je ooit een cadeau teruggebracht?', 'Vergat je ooit iemands naam en blufte je maar wat?',
  'Vind je jezelf knap?', 'Heb je stiekem een favoriete vriend?', 'Zou je voor een miljoen je telefoon inleveren?', 'Heb je ooit stiekem meegeluisterd?',
  'Was je altijd je handen na de wc?', 'Heb je ooit een aankoop verzwegen?', 'Heb je een knuffel in bed?',
  'Dans je weleens alleen in de kamer?', 'Heb je ooit nep gelachen om een grap?', 'Draag je weleens sokken van gisteren?',
  'Heb je de laatste chips opgegeten en gezwegen?', 'Zat je vandaag te lang op je telefoon?', 'Heb je ooit een selfie bewerkt?',
  'Heb je ooit ja gezegd zonder te luisteren?', 'Vind je dat je goed kunt koken?', 'Heb je ooit een plant dood laten gaan?',
];

const shuffle = (list) => list.map((v) => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map((p) => p[1]);

// Een zak met vragen: pakt er steeds een die nog niet is geweest. Pas als de zak leeg is, begint hij opnieuw.
// Wat geweest is blijft bewaard, dus ook na herladen krijg je nieuwe vragen.
export function bag(list, name, store = null) {
  const key = `leugendetector.${name}`;
  let used = [];
  try { used = JSON.parse((store ?? localStorage).getItem(key)) ?? []; } catch { /* geen opslag: dan alleen voor nu */ }
  if (!Array.isArray(used)) used = [];
  return () => {
    let left = list.filter((q) => !used.includes(q));
    if (!left.length) { used = used.slice(-10); left = list.filter((q) => !used.includes(q)); }
    const q = left[Math.floor(Math.random() * left.length)];
    used.push(q);
    try { (store ?? localStorage).setItem(key, JSON.stringify(used)); } catch { /* vol of geblokkeerd */ }
    return q;
  };
}

// Een oefenronde: een proefvraag en 12 verschillende vragen, waarvan de helft gelogen.
// Elke leugen vormt een paar met een eerlijk antwoord, zodat het model zich eerlijk laat testen.
export function makeRound(next, id) {
  const cues = [1, 2, 3].flatMap(() => shuffle([true, true, false, false])), count = { true: 0, false: 0 };
  return [{ q: next(), lie: false, warmup: true }, ...cues.map((lie) => ({ q: next(), lie, group: `${id}-${count[lie]++}` }))];
}
