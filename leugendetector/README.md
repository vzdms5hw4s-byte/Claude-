# Leugendetector

Webapp die via de camera en microfoon per persoon leert hoe een leugen eruitziet, en daarna een oordeel geeft
over echte vragen. **Het is een spel.** Geen enkele methode kan zeker weten of iemand liegt.

1. **Oefenronde.** Twaalf verschillende ja/nee-vragen, de helft eerlijk en de helft gelogen.
2. **Leren.** Per antwoord worden tien signalen gemeten. Het model schat welke daarvan bij déze persoon verschil maken.
   Het getoonde "9 van 12 goed" is gemeten op vragen die het model op dat moment nog niet had gezien.
3. **Echte vraag.** De app geeft een kans op een leugen. Dezelfde vraag vaker stellen maakt het oordeel zekerder.
4. **Terugkoppeling.** Vul in wat het echt was, dan leert het model door.

Geen vraag komt terug voordat de hele lijst is geweest. Hoort de app een antwoord niet, dan komt er een andere vraag,
en je kunt het antwoord ook aantikken.

| Bestand | Inhoud |
|---|---|
| `signals.js` | Van beeld en geluid naar signalen: wie praat er wanneer, reactietijd, micro-expressies, knipperen, blik, stem |
| `model.js` | Leermodel per persoon, met ijking van de percentages |
| `questions.js` | De vragenlijsten en hun volgorde |
| `app.js` | Het verloop en de schermen |
| `tracker.js`, `camera.js`, `draw.js`, `people.js` | Gezichtsherkenning, camera en microfoon, tekenen, opslag in de browser |

Beeld en geluid worden alleen op het toestel verwerkt. Wat de app leert staat in `localStorage`.

## Waarom zo

- De mond wijst aan wanneer iemand antwoordt, het geluid bepaalt het precieze moment. Zo werkt het ook met een zachte stem
  of in een rumoerige kamer, en tellen stemmen van anderen niet mee.
- Reactietijd is het sterkste signaal: liegen kost tijd ([Suchotzki e.a. 2017](https://doi.org/10.1037/bul0000087), d = 1,05 in
  computertaken). Alleen dat signaal krijgt vooraf flink gewicht.
- Losse gedragssignalen verschillen gemiddeld nauwelijks tussen leugen en waarheid
  ([DePaulo e.a. 2003](https://pubmed.ncbi.nlm.nih.gov/12555795/)). Ze tellen pas mee als ze bij iemand persoonlijk iets blijken te zeggen.
- Mensen zelf raden het in 54% van de gevallen goed ([Bond en DePaulo 2006](https://pubmed.ncbi.nlm.nih.gov/16859438/)).
- Ingestudeerde leugens, traag antwoorden met opzet of een lachbui houden de app voor de gek.

## Draaien

```bash
./leugendetector/haal-vendor.sh      # eenmalig: MediaPipe en het model, 18 MB
npm start                            # http://localhost:5173/leugendetector/index.html
node --test leugendetector/signals.test.mjs leugendetector/model.test.mjs leugendetector/questions.test.mjs
```

De camera werkt alleen via https of localhost.
