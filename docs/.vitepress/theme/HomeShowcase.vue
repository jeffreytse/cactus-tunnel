<template>
  <section class="showcase">
    <svg class="scene" viewBox="0 0 1200 560" preserveAspectRatio="xMidYMid slice" role="img" aria-label="A pipe runs from your app and the client, under a firewall and through your browser, up to the tunnel server and the target.">
    <defs>
      <pattern id="bricks" width="40" height="28" patternUnits="userSpaceOnUse">
        <path class="wall" d="M0 0h40v28H0z"/>
        <path class="mortar" d="M0 1.5h40M0 15.5h40M10 1.5v14M30 15.5v14" fill="none" stroke-width="3"/>
      </pattern>
      <g id="cactus">
        <path fill="#85d153" d="M332 556V300A95 86 0 0 1 427 214.5H447A39 35.75 0 0 1 447 286H425A15 15 0 0 0 410 301V556Z"/>
        <path fill="#98d964" d="M293 556V127A95 86 0 0 1 388 41H408A39 35.75 0 0 1 408 112.5H386A15 15 0 0 0 371 127.5V556Z"/>
        <path fill="#52f0b0" d="M337.5 556V211A95 86 0 0 0 242.5 125H222A39 35.75 0 0 0 222 196.5H244A15 15 0 0 1 259.5 211.5V556Z"/>
        <path fill="#85d153" d="M291.5 556V371A95 86 0 0 0 196.5 285H176A39 35.75 0 0 0 176 356.5H198A15 15 0 0 1 213 371.5V556Z"/>
        <path fill="#98d964" d="M316 556V356A39.25 36 0 0 1 394.5 356V556ZM428.5 556V426A39.25 36 0 0 1 507 426V556Z"/>
        <g fill="#2d8364"><ellipse cx="408.5" cy="77" rx="25" ry="23"/><ellipse cx="222" cy="161" rx="25" ry="23"/><ellipse cx="447.5" cy="250.5" rx="25" ry="23"/><ellipse cx="175.5" cy="321" rx="25" ry="23"/><ellipse cx="355.5" cy="356.5" rx="25" ry="23"/><ellipse cx="468" cy="425.5" rx="25" ry="23"/></g>
      </g>
    </defs>
    <circle class="sun" cx="985" cy="120" r="66"/>
    <path class="far" d="M-600 250C-400 170-250 215-60 235S240 130 420 205 700 250 860 190s330-30 480 30 300-20 460 10V320H-600Z"/>
    <path class="near" d="M-600 280C-380 235-160 275 40 262S330 225 560 268s420-20 640-8 360 10 600-5V320H-600Z"/>
    <path class="deep" d="M-600 300H1800V600H-600Z"/>
    <path class="crust" d="M-600 296H1800V312H-600Z"/>

    <path class="pipe" d="M170 300V350a30 30 0 0 0 30 30H330a30 30 0 0 0 30-30V300M840 300V350a30 30 0 0 0 30 30H1000a30 30 0 0 0 30-30V300" stroke-width="18"/>
    <path class="flow" d="M170 300V350a30 30 0 0 0 30 30H330a30 30 0 0 0 30-30V300M840 300V350a30 30 0 0 0 30 30H1000a30 30 0 0 0 30-30V300" stroke-width="6"/>
    <path class="pipe" d="M400 300V400a45 45 0 0 0 45 45H755a45 45 0 0 0 45-45V300" stroke-width="42"/>
    <path class="shine" d="M389 300V400a56 56 0 0 0 56 56" stroke-width="5"/>
    <path class="flow" d="M400 300V400a45 45 0 0 0 45 45H755a45 45 0 0 0 45-45V300" stroke-width="13"/>

    <path fill="url(#bricks)" d="M560 60h80v280h-80z"/>
    <path class="shade" d="M622 60h18v280h-18z"/>
    <path class="cap" d="M550 48h100v16H550z"/>

    <use href="#cactus" transform="translate(249 66.5) scale(.42)"/>
    <use href="#cactus" transform="translate(951 66.5) scale(-.42 .42)"/>

    <g class="laptop"><rect x="112" y="212" width="116" height="78" rx="8"/><path class="screen" d="M121 221h98v60h-98z"/><path d="M92 290h156l8 12H84z"/><path class="prompt" d="M133 238l12 9-12 9M152 258h22"/></g>
    <g class="rack"><rect x="988" y="180" width="84" height="122" rx="8"/><path class="slot" d="M998 192h64v26h-64zM998 226h64v26h-64zM998 260h64v26h-64z"/><path class="led" d="M1006 205h10M1006 239h10M1006 273h10"/></g>

    <g class="window"><rect x="497" y="372" width="206" height="146" rx="12"/><path class="bar" d="M497 402V384a12 12 0 0 1 12-12H691a12 12 0 0 1 12 12V402Z"/><circle cx="515" cy="387" r="5"/><circle cx="532" cy="387" r="5"/><circle cx="549" cy="387" r="5"/></g>
    <path class="flow through" d="M505 445H695" stroke-width="13"/>
    <text class="on-paper" x="600" y="496" text-anchor="middle">Your browser</text>
    <text transform="translate(592 185) rotate(-90)" text-anchor="middle" dominant-baseline="central" class="on-wall">Firewall</text>
    <text x="432" y="346">Client</text>
    <text x="768" y="346" text-anchor="end">Server</text>
    <text x="150" y="346" text-anchor="end">Your app</text>
    <text x="1050" y="346">Target</text>
  </svg>
    <p class="proof">
      <a href="https://www.npmjs.com/package/cactus-tunnel">On npm</a>
      <span aria-hidden="true">·</span>
      <span>MIT licensed</span>
      <span aria-hidden="true">·</span>
      <span>No account, no browser extension</span>
    </p>
  </section>
</template>

<style scoped>
.showcase {
  --sky: #fddd02;
  --far: #fbc400;
  --near: #f2a900;
  --sun: #fff3a3;
  --deep: #0f4c73;
  --crust: #0b3a59;
  --wall: #e2553a;
  max-width: 1152px;
  margin: 0 auto;
  padding: 8px 24px 48px;
}
.dark .showcase {
  --sky: #0b2a41;
  --far: #11405f;
  --near: #17527a;
  --sun: #fddd02;
  --deep: #071d2e;
  --crust: #04131f;
  --wall: #a93d2a;
}
@media (min-width: 640px) {
  .showcase { padding: 8px 48px 56px; }
}
@media (min-width: 960px) {
  .showcase { padding: 8px 64px 64px; }
}
.scene {
  display: block;
  width: 100%;
  height: clamp(320px, 42vw, 478px);
  border-radius: 12px;
  background: var(--sky);
  box-shadow: var(--vp-shadow-3);
}
.scene text { font: 600 21px var(--vp-font-family-base); fill: #fff; }
.scene .on-wall { font-size: 28px; }
.scene .on-paper { fill: #0b2f47; }
.sun { fill: var(--sun); }
.far { fill: var(--far); }
.near { fill: var(--near); }
.deep { fill: var(--deep); }
.crust, .cap { fill: var(--crust); }
.pipe, .shine, .flow { fill: none; }
.pipe { stroke: #47a583; }
.shine { stroke: #7fd0b3; stroke-linecap: round; }
.flow { stroke: #52f0b0; stroke-linecap: round; stroke-dasharray: 1 37; animation: flow 1.2s linear infinite; }
.through { stroke: #1f9d6c; }
@keyframes flow { from { stroke-dashoffset: 38; } }
.wall { fill: var(--wall); }
.mortar { stroke: #0003; }
.shade { fill: #0002; }
.laptop, .rack { fill: #0b2f47; }
.screen, .slot { fill: #0f5f91; }
.dark .laptop, .dark .rack { fill: #04131f; }
.prompt, .led { fill: none; stroke: #52f0b0; stroke-width: 5; stroke-linecap: round; stroke-linejoin: round; }
.window { fill: #fff; }
.window .bar { fill: #cfe3ef; }
.window circle { fill: #0f4c73; }
@media (prefers-reduced-motion: reduce) {
  .flow { animation: none; }
}
.proof {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px 10px;
  margin-top: 20px;
  font-size: 15px;
  color: var(--vp-c-text-2);
}
.proof a { color: var(--vp-c-text-1); font-weight: 500; text-decoration: none; }
.proof a:hover { color: var(--vp-c-brand-1); }
</style>
