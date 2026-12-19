# Genera piccio.svg (Pilù, la mascotte animata dal CSS della pagina) e icon.svg (icona app).
# Uso: python3 logo/piccio-gen.py  (dalla cartella app-mail)
# Le classi pc-* servono alle animazioni in style.css: non rinominarle.
# Il volume viene solo da sfumature radiali (niente filtri sfocatura: pesano sui telefoni).
import pathlib
root = pathlib.Path(__file__).resolve().parent.parent

def radiale(id, cx, cy, r, stops):
    s = ''.join(f'<stop offset="{o}" stop-color="{c}"{f" stop-opacity={chr(34)}{a}{chr(34)}" if a is not None else ""}/>' for o, c, a in stops)
    return f'<radialGradient id="{id}" cx="{cx}" cy="{cy}" r="{r}">{s}</radialGradient>'

def lineare(id, stops, x2=0, y2=1):
    s = ''.join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops)
    return f'<linearGradient id="{id}" x1="0" y1="0" x2="{x2}" y2="{y2}">{s}</linearGradient>'

defs = ''.join([
    radiale('pc-corpo', .36, .28, .8, [(0, '#d6defe', None), (.45, '#9eaff8', None), (1, '#5d6fd8', None)]),
    radiale('pc-testa', .38, .3, .75, [(0, '#dfe5ff', None), (.5, '#a8b8fb', None), (1, '#6f82e6', None)]),
    radiale('pc-pancia', .5, .28, .75, [(0, '#ffffff', None), (.7, '#eef1ff', None), (1, '#d3dbff', None)]),
    radiale('pc-bianco', .5, .62, .62, [(0, '#ffffff', None), (.75, '#f6f7ff', None), (1, '#d9def8', None)]),
    radiale('pc-pupilla', .5, .78, .7, [(0, '#5a4fb0', None), (.45, '#272152', None), (1, '#120f27', None)]),
    radiale('pc-guancia', .5, .5, .5, [(0, '#ff7fa6', .9), (1, '#ff7fa6', 0)]),
    radiale('pc-luce', .5, .5, .5, [(0, '#ffffff', .85), (1, '#ffffff', 0)]),
    radiale('pc-ao', .5, .5, .5, [(0, '#2a2f8a', .38), (1, '#2a2f8a', 0)]),
    radiale('pc-terra', .5, .5, .5, [(0, '#1e1b3a', .28), (1, '#1e1b3a', 0)]),
    radiale('pc-cappello', .34, .3, .8, [(0, '#ffa3b6', None), (.5, '#f0506f', None), (1, '#bf2a4c', None)]),
    lineare('pc-visiera', [(0, '#d63a5c'), (1, '#9c1f3b')]),
    lineare('pc-becco', [(0, '#ffc98a'), (.6, '#ff9a4a'), (1, '#f07a2c')]),
    lineare('pc-ala', [(0, '#8a9cf2'), (1, '#4f60c8')]),
    lineare('pc-collo', [(0, '#2dd4bf'), (.5, '#a78bfa'), (1, '#f472b6')], x2=1, y2=0),
    lineare('pc-carta', [(0, '#ffffff'), (1, '#ece8fa')]),
])

pilu = f'''
<defs>{defs}</defs>
<ellipse cx="256" cy="492" rx="120" ry="16" fill="url(#pc-terra)" class="pc-ombra"/>
<g class="pc-tutto">
 <g class="pc-piedi" stroke="#f07a2c" stroke-width="11" stroke-linecap="round" fill="none">
  <path d="M220 466 q-6 16 -20 22 M220 466 q0 18 -6 24 M220 466 q8 16 6 24"/>
  <path d="M292 466 q6 16 20 22 M292 466 q0 18 6 24 M292 466 q-8 16 -6 24"/>
 </g>
 <path d="M352 420 C386 424 414 446 420 470 C398 474 368 462 346 444 Z" fill="#4f60c8"/>
 <path d="M346 432 C376 444 396 462 400 482 C378 480 354 466 338 450 Z" fill="#6476d8"/>
 <path d="M256 206 C338 206 386 292 386 362 C386 434 330 478 256 478 C182 478 126 434 126 362 C126 292 174 206 256 206 Z" fill="url(#pc-corpo)"/>
 <path d="M366 304 C386 342 388 400 364 440" stroke="#e6ebff" stroke-width="6" stroke-linecap="round" fill="none" opacity="0.45"/>
 <ellipse cx="256" cy="384" rx="90" ry="80" fill="url(#pc-pancia)"/>
 <path d="M226 368 q9 7 18 0 M268 368 q9 7 18 0 M247 398 q9 7 18 0 M226 428 q9 7 18 0 M268 428 q9 7 18 0" stroke="#c8d1fb" stroke-width="5" stroke-linecap="round" fill="none"/>
 <ellipse cx="256" cy="292" rx="118" ry="30" fill="url(#pc-ao)"/>
 <g class="pc-ala-sx">
  <path d="M148 276 C106 302 98 386 126 432 C136 446 154 440 156 426 C166 436 184 428 182 414 C194 414 200 400 194 390 C200 344 190 300 148 276 Z" fill="url(#pc-ala)"/>
  <path d="M140 310 C126 338 124 374 134 402" stroke="#b4c1ff" stroke-width="6" stroke-linecap="round" fill="none" opacity="0.6"/>
 </g>
 <g class="pc-testa">
  <circle cx="256" cy="186" r="100" fill="url(#pc-testa)"/>
  <ellipse cx="214" cy="124" rx="40" ry="24" transform="rotate(-28 214 124)" fill="url(#pc-luce)" opacity="0.7"/>
  <path d="M176 272 Q256 312 336 272" stroke="url(#pc-collo)" stroke-width="24" stroke-linecap="round" fill="none"/>
  <path d="M184 266 Q256 300 328 266" stroke="#ffffff" stroke-width="5" stroke-linecap="round" fill="none" opacity="0.45"/>
  <path d="M190 284 Q256 318 324 284" stroke="#3b2f80" stroke-width="4" stroke-linecap="round" fill="none" opacity="0.18"/>
  <path d="M196 290 C184 310 180 334 186 350 C196 350 206 342 210 332 C212 318 212 302 210 292 Z" fill="#2dd4bf"/>
  <path d="M208 292 C214 312 226 328 240 334 C246 324 240 308 228 296 Z" fill="#1fb5a3"/>
  <circle cx="204" cy="290" r="14" fill="#14b8a6"/>
  <circle cx="200" cy="286" r="5" fill="#ffffff" opacity="0.5"/>
  <g class="pc-occhi">
   <ellipse cx="216" cy="182" rx="35" ry="39" fill="url(#pc-bianco)"/><ellipse cx="296" cy="182" rx="35" ry="39" fill="url(#pc-bianco)"/>
   <g class="pc-pupille">
    <circle cx="220" cy="190" r="23" fill="url(#pc-pupilla)"/><circle cx="292" cy="190" r="23" fill="url(#pc-pupilla)"/>
    <ellipse cx="230" cy="178" rx="9" ry="10" fill="#ffffff"/><ellipse cx="302" cy="178" rx="9" ry="10" fill="#ffffff"/>
    <circle cx="211" cy="201" r="4" fill="#ffffff" opacity="0.9"/><circle cx="283" cy="201" r="4" fill="#ffffff" opacity="0.9"/>
   </g>
  </g>
  <ellipse cx="180" cy="234" rx="26" ry="16" fill="url(#pc-guancia)"/>
  <ellipse cx="332" cy="234" rx="26" ry="16" fill="url(#pc-guancia)"/>
  <path d="M240 222 q16 -11 32 0 q-3 18 -16 26 q-13 -8 -16 -26 z" fill="url(#pc-becco)"/>
  <ellipse cx="251" cy="221" rx="7" ry="3.5" fill="#ffffff" opacity="0.75"/>
  <g class="pc-cappello" transform="rotate(-9 256 110)">
   <path d="M168 122 Q170 46 256 44 Q342 46 344 122 Z" fill="url(#pc-cappello)"/>
   <ellipse cx="216" cy="70" rx="30" ry="12" transform="rotate(-14 216 70)" fill="url(#pc-luce)" opacity="0.6"/>
   <path d="M148 124 Q256 100 374 124 Q380 142 364 144 Q256 126 160 144 Q144 142 148 124 Z" fill="url(#pc-visiera)"/>
   <path d="M156 126 Q256 106 366 126" stroke="#ffffff" stroke-width="3" stroke-linecap="round" fill="none" opacity="0.35"/>
   <rect x="236" y="68" width="40" height="28" rx="6" fill="#ffd84d"/>
   <path d="M240 72 L256 85 L272 72" fill="none" stroke="#d99a00" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
   <circle cx="256" cy="42" r="11" fill="#ffd84d"/>
   <circle cx="252" cy="38" r="4" fill="#ffffff" opacity="0.6"/>
  </g>
 </g>
 <g class="pc-lettera">
  <g transform="rotate(-12 352 324)">
   <rect x="296" y="286" width="116" height="80" rx="12" fill="url(#pc-carta)" stroke="#e2dcf5" stroke-width="3"/>
   <path d="M302 292 L354 330 L406 292" fill="none" stroke="#d4cbef" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"/>
   <path class="pc-cuore" d="M354 350 c-11 -9 -20 -15 -20 -24 a10 10 0 0 1 20 -4 a10 10 0 0 1 20 4 c0 9 -9 15 -20 24 z" fill="#ff4d6d"/>
  </g>
  <g class="pc-ala-dx">
   <path d="M272 358 C296 326 354 336 374 364 C382 376 370 388 358 384 C362 398 348 406 338 398 C336 412 318 414 312 402 C290 404 270 382 272 358 Z" fill="url(#pc-ala)"/>
   <path d="M290 352 C310 340 336 342 352 352" stroke="#b4c1ff" stroke-width="5" stroke-linecap="round" fill="none" opacity="0.6"/>
  </g>
 </g>
</g>'''

svg = lambda vb, body: f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}">{body}</svg>'
(root / 'piccio.svg').write_text(svg('64 22 384 490', pilu))
icon = f'''<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe066"/><stop offset="0.55" stop-color="#ffb347"/><stop offset="1" stop-color="#ff7eb3"/></linearGradient></defs>
<rect width="512" height="512" fill="url(#bg)"/><g transform="translate(256 266) scale(0.88) translate(-256 -266)">{pilu}</g>'''
(root / 'icon.svg').write_text(svg('0 0 512 512', icon))
