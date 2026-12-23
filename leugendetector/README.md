# Leugendetector

Webapp die via de camera live een gezicht volgt en tijdens een antwoord van 10 seconden telt wat afwijkt
van iemands eigen rusthouding: micro-expressies (korter dan een halve seconde), wegkijken, knipperen,
hoofdbeweging en stem. **Het is een spel.** Gedrag bewijst niet dat iemand liegt.

Beeld en geluid worden alleen op het toestel verwerkt.

```bash
./leugendetector/haal-vendor.sh                    # eenmalig: MediaPipe en het model, 18 MB
npm start                                          # http://localhost:5173/leugendetector/index.html
node --test leugendetector/analyse.test.mjs
```

De drempels en gewichten staan in `analyse.js`. De camera werkt alleen via https of localhost.
