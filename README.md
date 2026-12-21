# Van Oerknal tot Aarde

Een filmische animatie van drie minuten, van de oerknal tot de aarde. De film is volledig
procedureel gemaakt met Three.js en eigen GLSL-shaders. Elk beeld is een pure functie van de tijd
met een vaste seed, dus elke render is bit-voor-bit gelijk. De soundtrack wordt ook procedureel
gesynthetiseerd.

- **Uitvoer:** MP4 1920×1080 @ 60 fps, optioneel 4K, met audio.
- **Live preview:** in de browser, met pauze, tijdlijn en hoofdstukken.
- **Beeld:** in 2,39:1 (cinemascope) binnen een 16:9-frame.

In [`aimbot-camera/`](aimbot-camera/README.md) staat een los project: een camera-app die zelf je
foto kadreert.

## De film

| Tijd | Hoofdstuk | Wat je ziet |
|---|---|---|
| 0:00–0:20 | 1 · Oerknal | Een speldenprik, dan de flits en de inflatie. Daarna heet plasma met akoestische golven dat afkoelt tot 3000 K. |
| 0:20–0:40 | 2 · Eerste atomen | Recombinatie: de mist trekt op. Je ziet de kosmische achtergrondstraling met verschillen van 1 op 100.000, gevolgd door de donkere tijdperken. |
| 0:40–1:00 | 3 · Eerste sterren | De eerste sterren ontbranden. Het kosmische web van filamenten en halo's wordt zichtbaar. |
| 1:00–1:25 | 4 · Melkweg | Een balkspiraal met spiraalarmen, stoflanen, een bulge en HII-gebieden. |
| 1:25–1:45 | 5 · Nevel | Een vlucht door een stellaire kraamkamer: volumetrisch gas en stof, en jonge sterren. |
| 1:45–2:05 | 6 · Supernova | Een rode superreus stort in. De kern kaatst terug, de schokgolf breekt door het oppervlak en er blijft een filamentaire restant over. |
| 2:05–2:30 | 7 · Zwart gat | Lichtbanen worden echt doorgerekend in de Schwarzschild-metriek. Je ziet een dunne accretieschijf met Doppler-boost, de fotonring en gravitationele lenswerking van de sterren erachter. |
| 2:30–2:55 | 8 · Zonnestelsel | De protoplanetaire schijf en de zon, met granulatie, vlekken en protuberansen. Daarna Jupiter met Io en Europa, Saturnus met ringen en schaduwen, en de aarde met wolken, atmosfeer en stadslichten. |
| 2:55–3:00 | 9 · Eindtitel | De camera zoomt uit van de aarde en de eindtitel verschijnt. |

Ondertitels staan in `src/captions.js`. Ze zijn in het Nederlands, subtiel in beeld en houden zich
aan wat wetenschappelijk vaststaat.

## Benodigdheden

- Node.js 20 of nieuwer.
- ffmpeg met libx264, alleen nodig voor video-export.
- Een moderne browser voor de live preview (Chrome, Edge, Firefox of Safari).
- Voor renderen gebruikt Playwright een eigen Chromium: `npx playwright install chromium`.
- Een GPU is sterk aanbevolen. Zonder GPU draait WebGL in software (SwiftShader). Dat werkt, maar
  is veel trager.

```bash
npm install
npm run audio          # genereert assets/audio/soundtrack.wav (ca. 45 s, deterministisch)
```

## Live preview

```bash
npm start              # http://localhost:5173
```

De preview speelt de film in realtime af, met de soundtrack als klok. Kies onderin een lagere
kwaliteit als je computer het niet bijhoudt.

| Toets | Actie |
|---|---|
| Spatie / K | afspelen / pauzeren |
| ← / → | 5 seconden terug / vooruit |
| Shift + ← / →, of `,` / `.` | één frame terug / vooruit |
| 1 – 9 | naar hoofdstuk |
| Home / End | begin / einde |
| Q | kwaliteit wisselen (25–100 %) |
| M | geluid aan / uit |
| F (of dubbelklik) | volledig scherm |
| H | sneltoetsen tonen |

Je kunt op de tijdlijn klikken of slepen. Als je erboven zweeft, zie je de hoofdstukken.

URL-parameters:

- `?t=95` start op 1:35.
- `?q=0.75` start met 75 % renderresolutie.
- `?mute` start zonder geluid.
- `?autoplay` begint meteen met afspelen.

## Video renderen

```bash
npm run render:preview   # 960×540 @ 30 fps → out/universe_540p30_preview.mp4
npm run render           # 1920×1080 @ 60 fps → out/universe_1080p60.mp4
npm run render:4k        # 3840×2160 @ 60 fps
```

De renderer opent de pagina in headless Chromium en rendert elk frame met `window.__frame(t)`.
De ruwe pixels gaan rechtstreeks naar ffmpeg (H.264, BT.709).

- **Segmenten:** de film wordt in segmenten gerenderd. Die worden bewaard, zodat een onderbroken
  render verdergaat waar hij gebleven was, zolang de broncode niet is veranderd.
- **Soundtrack:** ontbreekt de soundtrack, dan wordt hij eerst gegenereerd.

Handige opties:

| Optie | Betekenis |
|---|---|
| `--gpu` | gebruik de echte GPU in plaats van SwiftShader (veel sneller) |
| `--workers N` | aantal parallelle browsers |
| `--from 105 --to 125` | alleen een deel renderen |
| `--samples N` | extra sub-frame-bewegingsonscherpte (N keer zo traag) |
| `--scale 0.75` | interne renderresolutie, opgeschaald naar de uitvoer |
| `--crf 16 --preset slow` | x264-kwaliteit |
| `--codec hevc` | H.265 in plaats van H.264 |
| `--aspect 0` | volledig 16:9-beeld in plaats van 2,39:1 |
| `--no-audio` | video zonder geluid |
| `--stills 12,95,140 --sheet out/sheet.png` | losse testbeelden plus contactsheet |
| `--determinism 12.5` | controleer dat een frame bij twee renders identiek is |

**Rendertijd.** In software-WebGL op 4 CPU-kernen kost een 1080p-frame 0,5 tot 3,5 seconden. Met
een moderne GPU gaat dat 20 tot 100 keer sneller.

## Hoe het werkt

```
src/
  main.js              opstart: render-modus (?render=1) of live preview
  preview.js / .css    live preview met tijdlijn
  captions.js          Nederlandse ondertitels en eindtitel
  core/
    engine.js          tijdlijn, scène-overgangen, sub-frames, post-processing
    post.js            bloom, lensstrepen, DOF-compositie, kleurcorrectie, filmkorrel, vignet
    captions.js        ondertitels als textuur (Inter, Cormorant Garamond)
    glsl/              gedeelde shadercode (ruis, zwarte straler, gaussische splats)
    math.js, rng.js    camerapaden, tracks, deterministische RNG
  scenes/
    s1-bigbang.js … s8-solar.js   één module per scène (scène 9 zit in s8)
tools/
  render.mjs           headless frame-voor-frame renderer → ffmpeg
  serve.mjs            statische server
  audio/generate.mjs   procedurele soundtrack
assets/
  earth/               NASA-texturen van de aarde (publiek domein)
  fonts/               Inter en Cormorant Garamond (SIL OFL)
```

### Beeld

- **HDR-pipeline:** elke scène rendert naar een float-rendertarget.
- **Deeltjes:** miljoenen GPU-deeltjes als gaussische splats met fysieke flux en
  scherptediepte-schijfjes (DOF).
- **Volumetrie:** raymarching voor nevels, plasma en atmosfeer.
- **Analytische passes:** de zon, de planeten en het zwarte gat worden per pixel berekend.
- **Overgangen:** crossfades met zoom, lensvervorming en een flits.
- **Bewegingsonscherpte:** elke splat kent zijn positie aan het begin en eind van de sluitertijd
  (180°). Optioneel komen daar echte sub-frames bij (`--samples`).
- **Afwerking:** bloom (7 niveaus), anamorfe lensstrepen, AgX-tonemapping, kleurcorrectie per
  scène, filmkorrel, vignet en chromatische aberratie.

### Geluid

`tools/audio/generate.mjs` synthetiseert alles met een vaste seed. Er worden geen samples gebruikt.

**Muziek:**

- Akkoorden per scène op gedetunede zaagtanden met een 4-polig filter.
- Diepe sub-bas, tot D1 op 37 Hz.
- Glasklanken en bellen.
- Een terugkerend hoornmotief dat bij de aarde van mineur naar majeur oplost.

**Geluidseffecten:**

- Het opzuigende geluid en de knal van de oerknal.
- Knetterende nucleosynthese.
- Een zachte inslag als de eerste ster ontbrandt.
- De ineenstorting, de terugkaatsing en de explosie van de supernova.
- De lensovergang en de Doppler-zwaai van de accretieschijf (omlooptijd 3,2 s).
- De flits naar het zonnestelsel en het slotakkoord.

**Afwerking:** galm via een feedback-delay-netwerk (8 lijnen), een limiter en normalisatie tot
−1 dBFS, ongeveer −16 LUFS.

## Wetenschappelijke keuzes

De film perst 13,8 miljard jaar in drie minuten. Tijd en afstanden zijn dus samengedrukt. Kleuren
volgen waar mogelijk de fysica:

- **Temperatuurkleuren:** plasma, sterren, de accretieschijf en de supernova gebruiken de kleur van
  een zwarte straler bij de juiste temperatuur. De oerknal koelt af tot 3000 K bij recombinatie.
- **Achtergrondstraling:** de achtergrondstraling heeft fluctuaties van 1 op 100.000. Een overlay
  laat ze versterkt zien, zoals op Planck-kaarten.
- **Supernova:** de volgorde klopt. Eerst stort de ijzerkern in, dan kaatst hij terug, daarna breekt
  de schokgolf door het oppervlak. De flits is kort en blauwwit, gevolgd door een uitdijende,
  afkoelende vuurbal.
- **Zwart gat:**
  - Lichtbanen volgen de Schwarzschild-geodeten, numeriek geïntegreerd met RK4.
  - De schijf loopt van de ISCO (3 r_s) naar buiten, met het temperatuurprofiel van een dunne schijf (Shakura–Sunyaev).
  - Gravitationele roodverschuiving en Doppler-boost worden meegerekend (I ∝ g³).
  - Daardoor zijn de fotonring, het beeld van de achterkant van de schijf boven het gat en de
    asymmetrische helderheid fysiek.
- **Zonnestelsel:**
  - Afmetingen en afstanden zijn in echte verhoudingen (zonnestraal = 1).
  - De zon heeft randverduistering per kleurkanaal, granulatie en zonnevlekken.
  - De ringen van Saturnus hebben de echte indeling: de D-, C-, B-, A- en F-ring, de scheiding van
    Cassini en de Encke- en Keelerspleten.
  - De dampkring van de aarde gebruikt Rayleigh- en Mie-verstrooiing.
  - Stadslichten zie je alleen op de nachtzijde.

## Licenties en bronnen

- **Code:** MIT.
- **Graphics:** alle graphics zijn procedureel en zelf geschreven, behalve de aardtexturen. Die
  zijn publiek domein van NASA: Blue Marble (dag en wolken) en Black Marble / Earth at Night
  (stadslichten). Ze zijn verkregen via het npm-pakket `three-globe` (MIT).
- **Lettertypen:** Inter en Cormorant Garamond (SIL Open Font License), zie `assets/fonts`.
- **Muziek en geluid:** volledig gesynthetiseerd door `tools/audio/generate.mjs`.
- **Three.js:** MIT, zie de licentiekop in `vendor/three.module.js`.
