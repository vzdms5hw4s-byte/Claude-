# Aimbot camera

Een camera-app die zelf je foto kadreert: tik op ✦, richt op het gele kader, en de app zoomt in,
ontwikkelt de foto en opent de editor. Met **Photo** onderin is het een gewone camera (9:16, direct
opgeslagen). Gewone webtechniek, geen build-stap en geen afhankelijkheden.

## Starten

```bash
npm start              # http://localhost:5173/aimbot-camera/
```

De camera werkt alleen via `https` of op `localhost`. Zonder camera start de app met een eigen
demoscène; je kunt ook een foto kiezen.

## Hoe het werkt

| Bestand | Taak |
|---|---|
| `js/camera.js` | De scan: stilhouden → zoeken → richten → kadreren → klaar. Ook lenskeuze, zoom, flits en opname. |
| `js/ai.js` | Vraagt Claude om de beste uitsnede. Werkt alleen als de pagina als artifact op claude.ai draait. |
| `js/composer.js` | Kiest de uitsnede op het toestel zelf als Claude er niet is, weigert of onzin geeft. |
| `js/tracker.js` | Volgt het doel in beeld terwijl je beweegt en vindt het terug als je even wegkijkt. |
| `js/develop.js` | Looks, Adjust en Effects (WebGL2) en Frames. Zonder WebGL2 werken alleen de Frames. |
| `js/editor.js`, `js/gallery.js`, `js/store.js` | Bewerken met undo en redo, galerij, opslag in de browser. |

## Versie met login (GitHub Pages)

`docs/` bevat dezelfde app, versleuteld (PBKDF2 en AES-256-GCM). Zonder de juiste gebruikersnaam en het
juiste wachtwoord is `docs/app.bin` onleesbaar; de login zelf staat nergens in de repo. Na een wijziging
aan de app opnieuw bouwen, met dezelfde of een nieuwe login:

```bash
AIMBOT_USER=… AIMBOT_PASS=… node aimbot-camera/tools/lock.mjs
```

Buiten claude.ai kiest de app de uitsnede op het toestel zelf, zonder Claude.

## Grenzen

- **ProRAW** is een samenvoeging van 8 beelden (minder ruis), geen echte sensor-RAW. Een browser
  krijgt daar geen toegang toe.
- Een browser bepaalt zelf welke lenzen beschikbaar zijn. Zonder groothoeklens begint de app op 1x.
- Op claude.ai verbruikt elke scan met de camera of een eigen foto Claude-gebruik van de kijker.

## Testen

```bash
node --test aimbot-camera/test/core.test.mjs   # tracker, compositie, antwoorden van Claude
node --test aimbot-camera/test/e2e.test.mjs    # hele app in Chromium, met een nagebootste iPhone
node --test aimbot-camera/test/lock.test.mjs   # versie met login
```

De demoscène is zelf gerenderd en opnieuw te maken met `node aimbot-camera/tools/make-scene.mjs`.

## Versie met server en dashboard

`server/` bevat de versie voor Vercel: eigen login per persoon, bezoekenlog (naam, tijd, toestel, IP-adres, plaats) en een dashboard op `/dashboard`.
De inlogpagina meldt dat dit wordt bijgehouden. Foto's gaan alleen naar het dashboard als iemand zelf "Share photos" aanzet. Bezoeken vervallen na 90 dagen.

- Klaarzetten: `node aimbot-camera/tools/vercel.mjs`, daarna in `out/vercel`: `vercel deploy --prod`
- Omgevingsvariabelen op Vercel: `USERS` (JSON met naam en hash), `DASH_HASH`, `SESSION_SECRET`; plus een privé Blob-opslag
- Test: `node --test aimbot-camera/test/server.test.mjs`
