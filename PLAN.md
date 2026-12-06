# Van Oerknal tot Aarde: plan

Een filmische animatie van 3 minuten, van de oerknal tot de aarde, volledig procedureel gegenereerd
met Three.js en eigen GLSL-shaders. Uitvoer: MP4 1920×1080 @ 60 fps (4K als optie) plus een live
preview in de browser met pauze en tijdlijn.

---

## 1. Omgevingscheck (5 december 2026)

Er is **geen eigen computer gekoppeld**: er zijn geen Remote Control-mappen beschikbaar. Al het werk
gebeurt daarom in de cloudcontainer van deze sessie.

| Onderdeel | Resultaat | Gevolg |
|---|---|---|
| CPU | 4 vCPU Intel Xeon @ 2,3 GHz | Renderen kan, maar traag |
| Geheugen / schijf | 15 GB RAM, 60 GB vrij | Ruim voldoende |
| GPU | **Geen**, `nvidia-smi` en `/dev/dri` ontbreken | WebGL draait in software (SwiftShader) |
| WebGL2 | Werkt (ANGLE → Vulkan → SwiftShader), float-rendertargets ok, point size tot 1023 | HDR-pipeline mogelijk |
| ffmpeg | 6.1.1 met libx264, libx265, libsvtav1 | MP4-encoding ok |
| Node / Chromium | Node 22, Playwright 1.63 + Chromium | Headless frame-voor-frame renderen ok |
| NASA-sites | Geblokkeerd door netwerkbeleid | Aardtexturen via npm (`three-globe`, NASA Blue/Black Marble) |

**Benchmark 1920×1080, software-WebGL:**

| Test | Tijd |
|---|---|
| Eenvoudige fullscreen pass | 9 ms |
| 1 miljoen deeltjes (additief) | 250 ms |
| Zware volumetrische raymarch (48 stappen, 3 octaven) | 900 ms |
| Frame terugzetten naar CPU (`readPixels`) | 13 ms |

**Conclusie:** alles is haalbaar, maar zonder GPU moet het slim.

- Zware volumetrie (nevels, plasma-mist) rendert op halve of kwart resolutie en wordt daarna
  randbewust opgeschaald. Scherpe sterren renderen apart op volle resolutie.
- Bewegingsonscherpte zit **analytisch per deeltje** in de shader. Elke deeltjespositie is een
  functie van de tijd, dus de shader rekent de positie bij het openen en sluiten van de sluiter uit
  en tekent een streep. Dat kost vrijwel niets. Echte sub-frame-accumulatie is optioneel
  (`--samples N`).
- Geschatte eindrender 1080p60 (10.800 frames): **circa 1,5 tot 3 uur** in deze container. 4K duurt
  ongeveer 4× zo lang. Op een pc met GPU is het 10 tot 50× sneller: zie `--gpu` en `--headed`.
- Er wordt in **segmenten** gerenderd. Valt de container weg, dan gaat de render verder waar hij
  was.

---

## 2. Architectuur

```
index.html            live preview (play/pauze, tijdlijn, kwaliteit, audio-sync)
src/main.js           opstart: preview-modus of render-modus (?render=1)
src/core/             engine, tijdlijn, seed-RNG, camera-rigs, post-processing, ondertitels
src/core/glsl/        gedeelde GLSL: ruis, blackbody-kleuren, deeltjes-splat (DOF + motion blur)
src/scenes/           één module per scène
tools/serve.mjs       statische server
tools/render.mjs      headless Chromium → ffmpeg (MP4, stills, contactsheets)
tools/audio/          deterministische synthesizer → assets/audio/soundtrack.wav
vendor/               three.js (gevendord, geen build-stap nodig)
assets/               lettertypen (OFL) en NASA-aardtexturen (publiek domein)
```

**Determinisme.** Elk frame is een pure functie van `t = frame / fps`:

- Er is geen simulatietoestand tussen frames. Deeltjesposities volgen analytisch uit startattributen
  en `t`: uitdijing, Kepler-banen, de Zel'dovich-benadering voor het kosmische web.
- Alle willekeur komt uit één vaste seed (`1380`). Elke scène krijgt een eigen afgeleide seed.
- Filmkorrel gebruikt het framenummer als seed.

**Renderketen per frame:**

1. Elke actieve scène rendert lineair HDR (RGBA16F).
2. Overgangen worden in HDR gemengd.
3. Bloom via een mip-keten (13-tap down / tent up, Karis-gemiddelde tegen vuurvliegjes).
4. Scherptediepte. Bij deeltjes gebeurt dit per deeltje (cirkel van verwarring → bokeh-schijfjes),
   bij oppervlakken via de dieptebuffer.
5. Halation (filmgloed rond lichtbronnen), subtiele chromatische aberratie.
6. AgX-tonemapping plus kleurcorrectie: lift/gamma/gain, split-toning en verzadiging per scène.
7. Ondertitels.
8. Filmkorrel, afhankelijk van de luminantie, met de natuurlijke vorm van film.
9. Vignettering, dithering en letterbox (2,39:1, instelbaar).

---

## 3. Scènes (180 s)

| # | Tijd | Scène | Techniek | Ondertitels (selectie) |
|---|---|---|---|---|
| 1 | 0:00–0:20 | **Oerknal**: duisternis, flits, uitdijend plasma, schokgolven | ~1 M deeltjes in filamenten (ridged-fbm-verdeling), analytische uitdijing a(t), curl-achtige wervels, schokschillen, volumetrische gloed (kwart-res), blackbody-kleur volgt de afkoeling | "13,8 miljard jaar geleden" · "Geen explosie ín de ruimte, maar het ontstaan van de ruimte zelf" · "3 minuten: de eerste atoomkernen" |
| 2 | 0:20–0:40 | **Eerste atomen, CMB, donkere tijdperken** | Gloeiende plasmamist trekt op (recombinatie), fotonen random walk → rechte banen, achtergrondstraling-bol met anisotropie-spectrum, roodverschuiving naar donker, eerste gasklonten | "380.000 jaar na de oerknal" · "Het heelal wordt doorzichtig" · "Verschillen van 1 op 100.000" · "De donkere tijdperken" |
| 3 | 0:40–1:00 | **Eerste sterren, kosmisch web** | Zel'dovich-benadering x = q + D(t)·s op een Voronoi-skelet (wanden, filamenten, knopen), ~1,2 M deeltjes; populatie-III-sterren ontbranden met ionisatiebellen | "~200 miljoen jaar na de oerknal" · "De eerste sterren ontbranden" · "Het kosmische web" |
| 4 | 1:00–1:25 | **Melkweg** | Dichtheidsgolf-banen (gekantelde ellipsen) → balk + spiraalarmen, ~1,5 M sterren, analytische schijfvolume-shader (gloed + stofabsorptie), HII-gebieden | "13,6 miljard jaar geleden" · "Een balkspiraalstelsel" · "100 tot 400 miljard sterren" |
| 5 | 1:25–1:45 | **Vlucht door een sterrenkraamkamer** | Volumetrische raymarch in een 3D-ruistextuur (halve/kwart res) met emissie (Hα rood, [OIII] blauwgroen), stofabsorptie, pilaren, protosterren met jets, belichting door hete sterren | "Een stellaire kraamkamer" · "Hier worden nog steeds sterren geboren" |
| 6 | 1:45–2:05 | **Supernova** | Rode superreus (convectie), kerninstorting, schokflits, gelaagde ejecta met Rayleigh-Taylor-vingers (~1 M deeltjes), schokfront | "Zware sterren sterven als supernova" · "Zuurstof, silicium, ijzer: de bouwstenen van planeten" |
| 7 | 2:05–2:30 | **Zwart gat** | Geodeten in Schwarzschild-metriek per pixel, dunne accretieschijf T ∝ r^-3/4, Doppler-beaming en gravitationele roodverschuiving, fotonring, gelensde sterrenhemel | "Zelfs licht kan niet ontsnappen" · "Zwaartekracht buigt het licht" |
| 8 | 2:30–2:55 | **Zonnestelsel** | Zon (granulatie, randverduistering, protuberansen, corona, vlam), Jupiter (zonale banden, Grote Rode Vlek), Saturnus (ringen met Cassini-scheiding, schaduwen), aarde (NASA Blue/Black Marble, wolken, atmosfeer, oceaanglans, stadslichten) | "4,6 miljard jaar geleden: de zon" · "Jupiter" · "Saturnus" · "De aarde, vandaag" |
| 9 | 2:55–3:00 | **Uitzoomen en eindtitel** | Camera trekt terug tot een bleke blauwe stip, eindtitel | "Van oerknal tot aarde" · "13,8 miljard jaar in drie minuten" |

**Overgangen** (naadloos, in HDR):

- 1→2: van oranje gloed naar oranje mist.
- 2→3: duisternis.
- 3→4: zoom in een knoop van het web.
- 4→5: duik in een spiraalarm.
- 5→6: de zwaarste ster.
- 6→7: lens-vervorming rond de ingestorte kern.
- 7→8: lichtflits naar de zon.
- 8→9: doorlopende camerabeweging.

---

## 4. Wetenschappelijke ankerpunten

- Leeftijd van het heelal: 13,8 miljard jaar. De oerknal is de uitdijing van de ruimte zelf, geen
  explosie vanuit één punt.
- Inflatie duurde ongeveer 10⁻³⁶ tot 10⁻³² s. De eerste atoomkernen (H, He) ontstonden na circa 3
  minuten.
- Recombinatie vond plaats bij circa 380.000 jaar en ~3000 K. Het licht van toen is nu
  microgolfstraling van 2,7 K. De anisotropie is ongeveer 1 op 100.000.
- De donkere tijdperken duurden tot ~100–200 miljoen jaar. Daarna kwamen de eerste (populatie-III)
  sterren: zwaar, heet en blauw, kortlevend. Hun UV-licht re-ioniseerde het gas.
- Het kosmische web ontstaat via zwaartekracht uit kleine dichtheidsverschillen
  (Zel'dovich-pannenkoeken → filamenten → knopen).
- De Melkweg: de oudste sterren zijn ~13,6 miljard jaar oud. Het is een balkspiraal van ~100.000
  lichtjaar met 100–400 miljard sterren. De zon staat op ~26.000 lichtjaar van het centrum. Het
  rotatiecurve-profiel is vlak (donkere materie).
- Zware sterren leven enkele miljoenen jaren. Een kerninstorting levert circa 10⁴⁶ J op, het
  grootste deel als neutrino's.
- Zwart gat: binnenste stabiele baan (ISCO) op 3 r_s. Doppler-beaming: de naderende kant is
  helderder en blauwer.
- Zonnestelsel: 4,6 miljard jaar oud. Saturnusringen zijn ~280.000 km breed en vaak maar tientallen
  meters dik. Afstanden zijn filmisch ingekort, en dat staat in de aftiteling.

---

## 5. Werkwijze

1. Engine en render-pipeline met testbeeld (determinismecheck: hetzelfde frame twee keer renderen
   geeft dezelfde hash).
2. Scène voor scène bouwen. Per scène 4 tot 6 testbeelden renderen als contactsheet, kritisch
   bekijken en verbeteren, **minstens 3 rondes**. Daarna een korte bewegingstest op lage resolutie
   (flikkering, aliasing, snelheid).
3. Soundtrack synthetiseren en synchroniseren met de tijdlijn.
4. Een preview in lage kwaliteit (960×540, 30 fps, met audio) om te laten zien.
5. Eindrender 1080p60. Op verzoek van de opdrachtgever direct na de preview, zonder op akkoord te
   wachten.

---

## 6. Licenties en bronnen

- Alle graphics zijn procedureel en zelf geschreven, behalve de aarde.
- Aarde: NASA Visible Earth Blue Marble (dagkaart), NASA Earth at Night / Black Marble
  (stadslichten), wolkenlaag afgeleid van NASA Blue Marble. Alle drie zijn publiek domein.
  Verkregen via het npm-pakket `three-globe` (MIT).
- Lettertypen: Inter en Cormorant Garamond (SIL Open Font License).
- Muziek en geluid: volledig gesynthetiseerd door `tools/audio`.
