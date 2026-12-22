// High-detail 2.5D isometric vector SVG art for the "modern" theme and upgraded character cast.
// Uses smooth geometricPrecision SVG paths, warm studio lighting gradients, ambient occlusion
// shadows, 2.5-head 3/4 isometric illustrated characters, and real frosted-glass office backdrops.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARCHETYPES, ISO_WALK_FACES, POSE_H, RUGS } from "../logic.js";

const INK = "#243042";
const INK_SOFT = "#3b495e";

function svgWrap(w, h, body, mult = 2, extra = "") {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${Math.round(w * mult)}" height="${Math.round(h * mult)}"${extra} shape-rendering="geometricPrecision">${body}</svg>\n`;
}

// ---------- 2.5D Isometric Modern Room (400 x 264) ----------

const ROOM_PHASES = {
  day: {
    skyTop: "#cfe3f2", skyMid: "#eaf1f5", skyBot: "#f7e3c3", sun: "#fff2c6",
    cityFar: "#c7d3de", cityNear: "#b2c2d1", windowTint: "rgba(255,255,255,0.24)",
    sunBeam: "rgba(255,243,210,0.38)", wallLTop: "#ced9e5", wallLBot: "#e0e8f0",
    wallRTop: "#c4d0dd", wallRBot: "#d6e0ea", wallTrim: "#9fb0c4",
    floorA: "#efeae2", floorB: "#e3ddd2", floorSpeck: "#cfc7ba",
    treeA: "#8db278", treeB: "#6e9660", treeSun: "#e3c374",
    sofaHi: "#eee9df", sofaMid: "#dfd8cb", sofaLo: "#c4bba9",
  },
  dusk: {
    skyTop: "#6d74a8", skyMid: "#be8c9a", skyBot: "#f6ae72", sun: "#ffd584",
    cityFar: "#817a99", cityNear: "#625e7d", windowTint: "rgba(255,186,125,0.22)",
    sunBeam: "rgba(255,178,108,0.28)", wallLTop: "#bfc8d9", wallLBot: "#d3dae6",
    wallRTop: "#b3bdd0", wallRBot: "#c7cfdd", wallTrim: "#8a97ad",
    floorA: "#e5ddd3", floorB: "#d7cec3", floorSpeck: "#bfb4a6",
    treeA: "#74915e", treeB: "#557248", treeSun: "#e69f54",
    sofaHi: "#e2dad0", sofaMid: "#d3c9bc", sofaLo: "#b5aa9c",
  },
  night: {
    skyTop: "#121b30", skyMid: "#1b2947", skyBot: "#293c63", sun: "#e2e8f0",
    cityFar: "#1f2e4a", cityNear: "#162136", windowTint: "rgba(110,165,240,0.12)",
    sunBeam: "rgba(120,170,245,0.10)", wallLTop: "#253143", wallLBot: "#2e3c50",
    wallRTop: "#1f2a3a", wallRBot: "#283548", wallTrim: "#192230",
    floorA: "#313d4e", floorB: "#293444", floorSpeck: "#222b39",
    treeA: "#29473d", treeB: "#1e3730", treeSun: "#365a4c",
    sofaHi: "#566376", sofaMid: "#475365", sofaLo: "#333d4d",
  },
};

function drawIsoRoom(phase = "day") {
  const p = ROOM_PHASES[phase] ?? ROOM_PHASES.day;
  const isNight = phase === "night";

  // Delicate warm terrazzo floor speckles
  const floorSpecks = [];
  for (let i = 0; i < 180; i++) {
    const x = (i * 53 + 11) % 394 + 3;
    const y = 62 + ((i * 37 + 19) % 198);
    const r = (i % 3 === 0) ? 1.1 : 0.68;
    const col = (i % 5 === 0) ? "#ffffff" : p.floorSpeck;
    const op = (i % 5 === 0) ? 0.36 : 0.44;
    floorSpecks.push(`<circle cx="${x}" cy="${y}" r="${r}" fill="${col}" opacity="${op}"/>`);
  }

  const nightWindows = isNight
    ? `<g fill="#e8bb76" opacity="0.88">
        <rect x="22" y="64" width="3" height="4" rx="0.5"/><rect x="28" y="70" width="3" height="4" rx="0.5"/>
        <rect x="46" y="54" width="3" height="4" rx="0.5"/><rect x="52" y="60" width="3" height="4" rx="0.5"/>
        <rect x="84" y="42" width="3" height="4" rx="0.5"/><rect x="92" y="48" width="3" height="4" rx="0.5"/>
        <rect x="132" y="20" width="3" height="4" rx="0.5"/><rect x="148" y="24" width="3" height="4" rx="0.5"/>
      </g>
      <g fill="#e2e8f0" opacity="0.72">
        <circle cx="28" cy="40" r="1"/><circle cx="62" cy="24" r="1.1"/><circle cx="104" cy="18" r="0.9"/><circle cx="152" cy="10" r="1"/>
      </g>`
    : "";

  const parts = [
    `<defs>
      <linearGradient id="sky-${phase}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${p.skyTop}"/><stop offset="55%" stop-color="${p.skyMid}"/><stop offset="100%" stop-color="${p.skyBot}"/>
      </linearGradient>
      <linearGradient id="wallL-${phase}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${p.wallLTop}"/><stop offset="100%" stop-color="${p.wallLBot}"/>
      </linearGradient>
      <linearGradient id="wallR-${phase}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${p.wallRTop}"/><stop offset="100%" stop-color="${p.wallRBot}"/>
      </linearGradient>
      <linearGradient id="floor-${phase}" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${p.floorA}"/><stop offset="100%" stop-color="${p.floorB}"/>
      </linearGradient>
      <linearGradient id="beam-${phase}" x1="0" y1="0" x2="1" y2="0.68">
        <stop offset="0%" stop-color="${p.sunBeam}"/><stop offset="100%" stop-color="rgba(255,255,255,0)"/>
      </linearGradient>
      <linearGradient id="wood-front" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${isNight ? "#6a4c36" : "#c79462"}"/><stop offset="100%" stop-color="${isNight ? "#4f3726" : "#a37043"}"/>
      </linearGradient>
      <linearGradient id="wood-side" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${isNight ? "#533b2a" : "#ab794b"}"/><stop offset="100%" stop-color="${isNight ? "#3d2a1d" : "#895c34"}"/>
      </linearGradient>
      <clipPath id="win-clip-1"><polygon points="0,44 108,0 108,72 0,124"/></clipPath>
      <clipPath id="win-clip-2"><polygon points="122,0 206,0 206,28 122,66"/></clipPath>
    </defs>`,

    // Warm terrazzo floor base + subtle warm wood corner strip under right side
    `<rect x="0" y="0" width="400" height="264" fill="url(#floor-${phase})"/>`,
    `<g>${floorSpecks.join("")}</g>`,

    // Warm oak plank zone on the far right foreground leading into YOUR DESK
    `<polygon points="212,264 400,170 400,264" fill="${isNight ? "#374252" : "#dfcfb8"}" opacity="0.65"/>`,
    `<g stroke="${isNight ? "#293342" : "#cbb89c"}" stroke-width="0.8" opacity="0.48">
      <line x1="234" y1="264" x2="400" y2="181"/><line x1="268" y1="264" x2="400" y2="198"/>
      <line x1="302" y1="264" x2="400" y2="215"/><line x1="336" y1="264" x2="400" y2="232"/>
    </g>`,

    // Soft isometric sunlight bands from panoramic windows
    `<polygon points="0,124 108,72 228,128 106,198" fill="url(#beam-${phase})"/>`,
    `<polygon points="122,66 206,28 296,72 210,112" fill="url(#beam-${phase})" opacity="0.65"/>`,

    // Left angled wall + Right angled back wall
    `<polygon points="0,0 214,0 214,42 0,144" fill="url(#wallL-${phase})"/>`,
    `<polygon points="214,0 400,0 400,134 214,42" fill="url(#wallR-${phase})"/>`,
    // Ambient occlusion shadow where floor meets walls
    `<polygon points="0,144 214,42 214,51 0,153" fill="rgba(30,41,59,0.07)"/>`,
    `<polygon points="214,42 400,134 400,143 214,51" fill="rgba(30,41,59,0.07)"/>`,
    // Crisp baseboard trim
    `<polyline points="0,142 214,40 400,132" fill="none" stroke="${p.wallTrim}" stroke-width="3.2"/>`,
    `<polyline points="0,144 214,42 400,134" fill="none" stroke="${INK_SOFT}" stroke-width="1.15"/>`,
    `<line x1="214" y1="0" x2="214" y2="42" stroke="${p.wallTrim}" stroke-width="1.2"/>`,

    // ---- Panoramic Left Window 1 (soft layered skyline + painterly cloud-like foliage) ----
    `<g clip-path="url(#win-clip-1)">
      <rect x="0" y="0" width="116" height="128" fill="url(#sky-${phase})"/>
      <circle cx="88" cy="22" r="22" fill="${p.sun}" opacity="${isNight ? 0.25 : 0.78}"/>
      <!-- Low-saturation soft city skyline -->
      <polygon points="4,120 4,62 22,54 22,112" fill="${p.cityFar}" opacity="0.78"/>
      <polygon points="18,114 18,46 38,37 38,105" fill="${p.cityNear}" opacity="0.82"/>
      <polygon points="42,102 42,50 58,43 58,95" fill="${p.cityFar}" opacity="0.72"/>
      <polygon points="54,96 54,32 76,22 76,86" fill="${p.cityNear}" opacity="0.82"/>
      <polygon points="78,86 78,28 102,17 102,75" fill="${p.cityFar}" opacity="0.78"/>
      ${nightWindows}
      <!-- Layered painterly cloud canopy (natural autumn/summer foliage) -->
      <path d="M-4,124 Q6,98 20,102 Q30,86 45,92 Q56,74 72,76 Q84,58 100,64 Q112,56 116,74 L116,126 Z" fill="${p.treeB}" opacity="0.82"/>
      <path d="M-2,126 Q10,104 24,108 Q36,92 50,96 Q64,76 80,82 Q92,66 108,72 L114,126 Z" fill="${p.treeA}" opacity="0.88"/>
      <path d="M44,104 Q56,82 70,86 Q82,70 96,76 Q104,72 112,82 L112,114 Z" fill="${p.treeSun}" opacity="0.86"/>
      <!-- Soft diagonal glass reflections -->
      <polygon points="8,42 32,32 18,118 0,126" fill="${p.windowTint}"/>
      <polygon points="58,20 76,12 62,94 46,102" fill="${p.windowTint}"/>
    </g>`,
    // Architectural window sill & depth recess
    `<polygon points="0,124 108,72 114,75 0,131" fill="${isNight ? "#3c4b61" : "#f5f7fa"}" stroke="${INK_SOFT}" stroke-width="1.2" stroke-linejoin="round"/>`,
    `<polygon points="108,0 113,2 113,75 108,72" fill="${isNight ? "#2a3647" : "#c6d1de"}" stroke="${INK_SOFT}" stroke-width="1"/>`,
    `<polygon points="0,44 108,0 108,72 0,124" fill="none" stroke="${INK_SOFT}" stroke-width="2.4" stroke-linejoin="round"/>`,
    `<line x1="36" y1="29" x2="36" y2="107" stroke="${INK_SOFT}" stroke-width="2.1"/>`,
    `<line x1="72" y1="15" x2="72" y2="89" stroke="${INK_SOFT}" stroke-width="2.1"/>`,

    // ---- Upper Window 2 ----
    `<g clip-path="url(#win-clip-2)">
      <rect x="118" y="0" width="92" height="70" fill="url(#sky-${phase})"/>
      <polygon points="126,62 126,14 148,4 148,52" fill="${p.cityFar}" opacity="0.8"/>
      <polygon points="152,50 152,4 180,0 180,38" fill="${p.cityNear}" opacity="0.82"/>
      <path d="M120,66 Q134,44 150,48 Q166,30 184,36 Q198,26 208,34 L208,68 Z" fill="${p.treeA}" opacity="0.85"/>
      <path d="M154,54 Q170,34 188,38 Q198,32 208,40 L208,58 Z" fill="${p.treeSun}" opacity="0.84"/>
      <polygon points="132,0 152,0 140,58 122,66" fill="${p.windowTint}"/>
    </g>`,
    `<polygon points="122,66 206,28 211,30 122,71" fill="${isNight ? "#3c4b61" : "#f5f7fa"}" stroke="${INK_SOFT}" stroke-width="1"/>`,
    `<polygon points="122,0 206,0 206,28 122,66" fill="none" stroke="${INK_SOFT}" stroke-width="2.2"/>`,
    `<line x1="164" y1="0" x2="164" y2="47" stroke="${INK_SOFT}" stroke-width="2"/>`,

    // ---- Wall Art Frames ----
    `<polygon points="116,24 130,17 130,39 116,46" fill="${isNight ? "#3b495e" : "#fafaf8"}" stroke="#8d6a49" stroke-width="1.8" stroke-linejoin="round"/>`,
    `<polygon points="119,27 127,23 127,36 119,40" fill="${isNight ? "#2a3545" : "#d9cbb8"}"/>`,
    `<polygon points="244,4 267,15 267,45 244,34" fill="${isNight ? "#334155" : "#fafaf8"}" stroke="#8d6a49" stroke-width="1.8" stroke-linejoin="round"/>`,
    `<polygon points="248,10 263,18 263,40 248,32" fill="#89b8d9" opacity="0.72"/>`,
    `<path d="M248,27 Q256,22 263,31 L263,40 L248,32 Z" fill="#e89a54" opacity="0.85"/>`,
    `<polygon points="274,19 297,30 297,60 274,49" fill="${isNight ? "#334155" : "#fafaf8"}" stroke="#8d6a49" stroke-width="1.8" stroke-linejoin="round"/>`,
    `<circle cx="285" cy="36" r="5.5" fill="#e89a54" opacity="0.85"/>`,
    `<polygon points="278,43 293,51 293,56 278,48" fill="#89b8d9" opacity="0.62"/>`,

    // ---- Coffee Bar Cabinet + Espresso Machine + Grinder ----
    `<g id="coffee-bar">
      <polygon points="122,96 152,111 182,96 152,81" fill="rgba(15,23,42,0.16)"/>
      <polygon points="128,70 152,82 152,104 128,92" fill="url(#wood-front)" stroke="${INK}" stroke-width="1.25" stroke-linejoin="round"/>
      <polygon points="152,82 176,70 176,92 152,104" fill="url(#wood-side)" stroke="${INK}" stroke-width="1.25" stroke-linejoin="round"/>
      <line x1="164" y1="76" x2="164" y2="98" stroke="${INK}" stroke-width="0.85" opacity="0.72"/>
      <line x1="161" y1="84" x2="161" y2="88" stroke="#f8fafc" stroke-width="1.2" stroke-linecap="round"/>
      <line x1="167" y1="81" x2="167" y2="85" stroke="#f8fafc" stroke-width="1.2" stroke-linecap="round"/>
      <polygon points="126,69 151,57 178,70 153,82" fill="${isNight ? "#4b5a6e" : "#f8fafc"}" stroke="${INK}" stroke-width="1.25" stroke-linejoin="round"/>
      <polygon points="126,69 153,82 153,85 126,72" fill="${isNight ? "#334155" : "#cbd5e1"}" stroke="${INK}" stroke-width="0.9"/>
      <polygon points="136,52 150,45 161,51 147,58" fill="#f8fafc" stroke="${INK}" stroke-width="1.15" stroke-linejoin="round"/>
      <polygon points="136,52 147,58 147,73 136,67" fill="#d6dee8" stroke="${INK}" stroke-width="1.15" stroke-linejoin="round"/>
      <polygon points="147,58 161,51 161,66 147,73" fill="#9fb0c2" stroke="${INK}" stroke-width="1.15" stroke-linejoin="round"/>
      <polygon points="149,63 159,58 159,66 149,71" fill="#2c3748"/>
      <rect x="151.5" y="63.5" width="4" height="5" rx="1" fill="#ffffff" stroke="${INK}" stroke-width="0.8"/>
      <rect x="142" y="45" width="4" height="4.5" rx="0.8" fill="#ffffff" stroke="${INK}" stroke-width="0.8"/>
      <rect x="147" y="47.5" width="4" height="4.5" rx="0.8" fill="#ffffff" stroke="${INK}" stroke-width="0.8"/>
      <polygon points="163,55 171,51 176,54 168,58" fill="#475569" stroke="${INK}" stroke-width="1.05"/>
      <polygon points="163,55 168,58 168,70 163,67" fill="#334155" stroke="${INK}" stroke-width="1.05"/>
      <polygon points="168,58 176,54 176,66 168,70" fill="#1e293b" stroke="${INK}" stroke-width="1.05"/>
      <ellipse cx="170" cy="51" rx="4.5" ry="2.6" fill="#7c3a14" stroke="${INK}" stroke-width="0.95"/>
      <circle cx="158" cy="56" r="1.4" fill="#38bdf8"/>
    </g>`,

    // ---- Tall Lush Potted Plant ----
    `<g id="plant-back">
      <ellipse cx="217" cy="70" rx="11" ry="5.5" fill="rgba(15,23,42,0.16)"/>
      <path d="M210,54 L224,54 L222,69 Q217,73 212,69 Z" fill="${isNight ? "#4b5a6e" : "#f1f5f9"}" stroke="${INK}" stroke-width="1.2"/>
      <ellipse cx="217" cy="54" rx="7" ry="3" fill="#6b4f35" stroke="${INK}" stroke-width="1"/>
      <path d="M217,54 Q205,40 202,31 Q213,34 217,44 Q214,29 218,21 Q224,31 220,44 Q229,33 236,34 Q228,46 217,54 Z" fill="#4f9652" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="M217,52 Q210,43 206,42 Q214,42 217,49 Q224,42 231,43 Q224,49 217,52 Z" fill="#7dc26b"/>
    </g>`,

    // ---- Lounge Area ----
    `<g id="lounge-area">
      <polygon points="180,96 244,64 308,96 244,128" fill="${isNight ? "#364457" : "#dfd9ce"}" stroke="${isNight ? "#4b5c73" : "#c6beb0"}" stroke-width="1.5" stroke-linejoin="round"/>
      <polygon points="187,96 244,68 301,96 244,124" fill="none" stroke="${isNight ? "#4b5c73" : "#efebe3"}" stroke-width="1" stroke-dasharray="3 2.5"/>

      <polygon points="183,88 205,77 221,85 199,96" fill="rgba(15,23,42,0.15)"/>
      <polygon points="186,67 205,57 211,60 192,70" fill="${p.sofaHi}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="192,70 211,60 211,77 192,87" fill="${p.sofaMid}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="192,79 208,71 220,77 204,85" fill="${p.sofaHi}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="186,67 192,70 192,87 186,84" fill="${p.sofaMid}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="192,84 204,90 220,82 220,77 204,85 192,79" fill="${p.sofaLo}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>

      <polygon points="222,74 286,106 271,114 207,82" fill="rgba(15,23,42,0.16)"/>
      <polygon points="228,48 288,78 283,81 223,51" fill="${p.sofaHi}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="223,51 283,81 283,96 223,66" fill="${p.sofaMid}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="217,66 276,95 263,102 204,73" fill="${p.sofaHi}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <line x1="234" y1="88" x2="247" y2="81" stroke="${INK_SOFT}" stroke-width="0.9" opacity="0.6"/>
      <polygon points="204,73 263,102 263,109 204,80" fill="${p.sofaLo}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="221,50 228,54 214,61 207,57" fill="${p.sofaHi}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="207,57 214,61 214,76 207,72" fill="${p.sofaMid}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="275,79 288,86 275,93 262,86" fill="${p.sofaHi}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="262,86 275,93 275,107 262,100" fill="${p.sofaMid}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="275,93 288,86 288,100 275,107" fill="${p.sofaLo}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="232,63 246,59 248,73 235,76" fill="#5e87b3" stroke="${INK}" stroke-width="1.15" stroke-linejoin="round"/>
      <polygon points="235,64 244,61 245,69 236,71" fill="#81a9d1"/>

      <g id="sleeping-cat" transform="translate(251, 75)">
        <ellipse cx="9.5" cy="10.5" rx="11.5" ry="6.2" fill="#e99142" stroke="${INK}" stroke-width="1.15"/>
        <ellipse cx="6" cy="13" rx="5" ry="2.5" fill="#fff7ed"/>
        <path d="M5,5 Q9,7.5 11.5,5 M10,6 Q13.5,8.5 16,7" fill="none" stroke="#b45309" stroke-width="1.35" stroke-linecap="round"/>
        <circle cx="2" cy="8.5" r="5.4" fill="#f3a458" stroke="${INK}" stroke-width="1.15"/>
        <ellipse cx="2" cy="10.5" rx="3.2" ry="2" fill="#fff7ed"/>
        <polygon points="-2.5,5 -1.2,0.2 1.8,3.5" fill="#e99142" stroke="${INK}" stroke-width="1.05" stroke-linejoin="round"/>
        <polygon points="2.8,3.5 5.6,0.2 6.4,5" fill="#e99142" stroke="${INK}" stroke-width="1.05" stroke-linejoin="round"/>
        <path d="M-0.8,8.5 Q0.4,9.6 1.5,8.5 M2.8,8.8 Q4,9.9 5.1,8.8" fill="none" stroke="${INK}" stroke-width="0.95" stroke-linecap="round"/>
        <circle cx="2.1" cy="10.1" r="0.8" fill="#ea580c"/>
        <path d="M18.5,10 Q22,13.5 16,15.5" fill="none" stroke="#d9772c" stroke-width="2.5" stroke-linecap="round"/>
      </g>

      <polygon points="212,96 236,84 264,98 240,110" fill="rgba(15,23,42,0.14)"/>
      <line x1="216" y1="95" x2="216" y2="105" stroke="${INK}" stroke-width="1.4"/>
      <line x1="240" y1="107" x2="240" y2="116" stroke="${INK}" stroke-width="1.4"/>
      <line x1="260" y1="97" x2="260" y2="106" stroke="${INK}" stroke-width="1.4"/>
      <polygon points="212,91 236,79 264,93 240,105" fill="${isNight ? "#64748b" : "#fafaf9"}" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>
      <polygon points="212,91 240,105 240,108 212,94" fill="${isNight ? "#475569" : "#d4dce6"}" stroke="${INK}" stroke-width="0.9"/>
      <polygon points="240,105 264,93 264,96 240,108" fill="${isNight ? "#334155" : "#a3b1c2"}" stroke="${INK}" stroke-width="0.9"/>
      <ellipse cx="239" cy="94" rx="4.8" ry="2.3" fill="#e2e8f0" stroke="${INK}" stroke-width="0.85"/>
      <ellipse cx="239" cy="93.5" rx="2.8" ry="1.3" fill="#d97706"/>
      <rect x="224" y="85" width="5.2" height="6.2" rx="1.2" fill="#ffffff" stroke="${INK}" stroke-width="0.95"/>

      <ellipse cx="258" cy="117" rx="10.5" ry="5.4" fill="rgba(15,23,42,0.14)"/>
      <path d="M248,108 L248,115 A10,5 0 0,0 268,115 L268,108 Z" fill="${p.sofaLo}" stroke="${INK}" stroke-width="1.2"/>
      <ellipse cx="258" cy="108" rx="10" ry="5" fill="${p.sofaHi}" stroke="${INK}" stroke-width="1.2"/>
    </g>`,

    // ---- Right Architectural Glass Partition & Double Sliding Door (translucent corridor depth) ----
    `<g id="glass-door">
      <!-- Visible corridor interior behind glass -->
      <polygon points="304,8 399,56 399,134 304,86" fill="${isNight ? "#1c2839" : "#cfdce6"}"/>
      <polygon points="304,64 399,112 399,134 304,86" fill="${isNight ? "#243144" : "#ded7ca"}" opacity="0.85"/>
      <line x1="348" y1="30" x2="348" y2="96" stroke="${isNight ? "#33445c" : "#b4c3d1"}" stroke-width="1.4"/>
      <polygon points="354,48 392,67 392,102 354,83" fill="${isNight ? "#28384d" : "#dce6ee"}" opacity="0.65"/>
      <!-- Frosted glass panes + reflections -->
      <polygon points="304,8 399,56 399,134 304,86" fill="${isNight ? "rgba(56,189,248,0.08)" : "rgba(218,236,248,0.34)"}" stroke="${INK_SOFT}" stroke-width="2.4" stroke-linejoin="round"/>
      <polygon points="310,14 326,22 317,90 307,85" fill="rgba(255,255,255,0.28)"/>
      <polygon points="344,31 360,39 351,108 339,102" fill="rgba(255,255,255,0.22)"/>
      <polygon points="376,47 390,54 382,122 372,117" fill="rgba(255,255,255,0.18)"/>
      <line x1="336" y1="24" x2="336" y2="102" stroke="${INK_SOFT}" stroke-width="2.2"/>
      <line x1="368" y1="40" x2="368" y2="118" stroke="${INK_SOFT}" stroke-width="2.2"/>
      <line x1="304" y1="47" x2="399" y2="95" stroke="${INK_SOFT}" stroke-width="1.6"/>
      <line x1="332" y1="68" x2="332" y2="80" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>
      <line x1="340" y1="72" x2="340" y2="84" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>
    </g>`,

    // ---- Left Foreground Potted Monstera ----
    `<g id="plant-left">
      <ellipse cx="22" cy="186" rx="14" ry="7" fill="rgba(15,23,42,0.18)"/>
      <path d="M12,165 L32,165 L29,185 Q22,190 15,185 Z" fill="${isNight ? "#475569" : "#f1f5f9"}" stroke="${INK}" stroke-width="1.3"/>
      <ellipse cx="22" cy="165" rx="10" ry="4" fill="#6b4f35" stroke="${INK}" stroke-width="1.05"/>
      <path d="M22,165 Q5,152 3,139 Q16,141 22,154 Q11,135 15,122 Q26,131 24,151 Q31,132 42,135 Q34,152 22,165 Z" fill="#4f9652" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
      <path d="M22,163 Q9,151 9,144 Q17,146 22,157 Q31,144 37,146 Q31,156 22,163 Z" fill="#7ec46d"/>
      <path d="M22,157 L16,136 M22,157 L34,142 M22,158 L9,146" stroke="#2d5c31" stroke-width="0.95" stroke-linecap="round"/>
    </g>`,

    isNight
      ? `<circle cx="256" cy="84" r="56" fill="#fbbf24" opacity="0.09"/>
         <circle cx="154" cy="70" r="34" fill="#38bdf8" opacity="0.08"/>`
      : "",
  ];
  return svgWrap(400, 264, parts.join(""), 2);
}

function drawIsoDoorOpen() {
  const body = `
    <polygon points="2,8 96,56 96,118 2,70" fill="rgba(134,205,155,0.22)" stroke="${INK_SOFT}" stroke-width="2"/>
    <polygon points="2,8 34,24 34,86 2,70" fill="rgba(214,232,244,0.62)" stroke="${INK_SOFT}" stroke-width="2.2"/>
    <polygon points="66,40 96,56 96,118 66,102" fill="rgba(214,232,244,0.62)" stroke="${INK_SOFT}" stroke-width="2.2"/>
    <polygon points="34,24 66,40 66,102 34,86" fill="rgba(167,243,208,0.26)"/>
  `;
  return svgWrap(100, 120, body, 2);
}

// ---------- Isometric Plush Colored Rug (166 x 116) ----------
function drawIsoRug(hex) {
  const body = `
    <g>
      <path d="M80,14 L146,47 Q151,50 146,53 L78,87 Q73,90 68,87 L12,59 Q7,56 12,53 L72,14 Q76,11 80,14 Z"
        fill="rgba(15,23,42,0.22)" transform="translate(0, 4)"/>
      <path d="M80,14 L146,47 Q151,50 146,53 L78,87 Q73,90 68,87 L12,59 Q7,56 12,53 L72,14 Q76,11 80,14 Z"
        fill="${hex}" fill-opacity="0.86" stroke="${INK_SOFT}" stroke-opacity="0.35" stroke-width="1.4" stroke-linejoin="round"/>
      <path d="M79,18.5 L140,49 Q143,50.5 140,52 L77,83.5 Q74,85 71,83.5 L18,57 Q15,55.5 18,54 L73,18.5 Q76,17 79,18.5 Z"
        fill="none" stroke="rgba(255,255,255,0.48)" stroke-width="1.15" stroke-dasharray="4 2.5"/>
    </g>
  `;
  return svgWrap(166, 116, body, 2);
}

// ---------- Isometric 4-Seat Workstation Pod (148 x 112) ----------
function drawIsoMonitor(x, y, facingSE = true) {
  if (facingSE) {
    return `<g transform="translate(${x},${y})">
      <polygon points="8,18 15,14.5 20,17 13,20.5" fill="#475569" stroke="${INK}" stroke-width="0.95"/>
      <rect x="11.5" y="11" width="3.5" height="6.5" fill="#64748b" stroke="${INK}" stroke-width="0.85"/>
      <polygon points="-1,7 24,-5.5 24,13 0,25" fill="#233042" stroke="${INK}" stroke-width="1.35" stroke-linejoin="round"/>
      <polygon points="1.5,8.5 22,-2 22,11 1.5,21.5" fill="#101827"/>
      <polygon points="1.5,8.5 11,3.5 6.5,19 1.5,21.5" fill="rgba(255,255,255,0.06)"/>
      <line x1="3.5" y1="11" x2="12" y2="6.5" stroke="#38bdf8" stroke-width="1.35" stroke-linecap="round"/>
      <line x1="3.5" y1="14" x2="18.5" y2="6.5" stroke="#4ade80" stroke-width="1.35" stroke-linecap="round"/>
      <line x1="6" y1="16.5" x2="15" y2="12" stroke="#fbbf24" stroke-width="1.25" stroke-linecap="round"/>
      <line x1="3.5" y1="19" x2="10" y2="15.5" stroke="#c084fc" stroke-width="1.15" stroke-linecap="round"/>
    </g>`;
  }
  return `<g transform="translate(${x},${y})">
    <polygon points="7,17 14,13.5 19,16 12,19.5" fill="#475569" stroke="${INK}" stroke-width="0.95"/>
    <rect x="10.5" y="10" width="3.5" height="6.5" fill="#64748b" stroke="${INK}" stroke-width="0.85"/>
    <polygon points="-1,7 24,-5.5 24,13 0,25" fill="#3a4759" stroke="${INK}" stroke-width="1.35" stroke-linejoin="round"/>
    <polygon points="2.5,8.5 21,-1 21,11 2.5,20.5" fill="#4b5a6e"/>
  </g>`;
}

function drawIsoChairBase(x, y, back = false) {
  return `<g transform="translate(${x},${y})">
    <ellipse cx="0" cy="15.5" rx="10" ry="5" fill="rgba(15,23,42,0.22)"/>
    <path d="M-7.5,15.5 L7.5,13.5 M-5.5,12.5 L5.5,16.5" stroke="${INK}" stroke-width="1.5" stroke-linecap="round"/>
    <circle cx="-7.5" cy="16" r="1.2" fill="${INK}"/><circle cx="7.5" cy="14" r="1.2" fill="${INK}"/>
    <circle cx="-5.5" cy="13" r="1.2" fill="${INK}"/><circle cx="5.5" cy="17" r="1.2" fill="${INK}"/>
    <line x1="0" y1="8" x2="0" y2="14.5" stroke="${INK}" stroke-width="2.1"/>
    <ellipse cx="0" cy="7" rx="9" ry="4.8" fill="#334155" stroke="${INK}" stroke-width="1.25"/>
    <ellipse cx="0" cy="6" rx="7" ry="3.3" fill="#4b5a6e"/>
    ${back
      ? ""
      : `<path d="M-8,-1 Q-9,-9 -2,-10 Q4,-10 5,-3" fill="#3a4a5e" stroke="${INK}" stroke-width="1.25"/>`}
  </g>`;
}

// Low, narrow and pale enough to leave the sitter's shirt in sight and stand out from dark hair and trousers.
function drawIsoChairBackrest(x, y) {
  return `<g transform="translate(${x},${y})">
    <path d="M-6.2,7 Q-6.8,2 0,1.4 Q6.8,2 6.2,7 Q0,9 -6.2,7 Z" fill="#5d7189" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
    <path d="M-4.4,5.8 Q-4.7,3.2 0,2.8 Q4.7,3.2 4.4,5.8 Q0,6.9 -4.4,5.8 Z" fill="#8fa3b8"/>
    <line x1="0" y1="8.8" x2="0" y2="10.5" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>
  </g>`;
}

function drawSteelLeg(x, y, h = 17) {
  return `<rect x="${x - 1.6}" y="${y}" width="3.2" height="${h}" rx="0.8" fill="#64748b" stroke="${INK}" stroke-width="1.1"/>
    <line x1="${x - 0.5}" y1="${y + 1}" x2="${x - 0.5}" y2="${y + h - 1}" stroke="#94a3b8" stroke-width="0.7"/>`;
}

function drawIsoPod() {
  const parts = [
    // Soft grounded ambient occlusion shadow under desk island
    `<polygon points="15,64 95,24 137,45 57,85" fill="rgba(15,23,42,0.22)"/>`,
    drawIsoChairBase(42, 34, false),
    drawIsoChairBase(80, 15, false),
    // Thick architectural grey steel desk legs
    drawSteelLeg(22, 54, 17),
    drawSteelLeg(58, 72, 17),
    drawSteelLeg(94, 28, 17),
    drawSteelLeg(128, 45, 17),
    // Mini workstation PC tower under desk
    `<g transform="translate(86, 46)">
      <polygon points="0,4 8,0 14,3 6,7" fill="#475569" stroke="${INK}" stroke-width="1"/>
      <polygon points="0,4 6,7 6,18 0,15" fill="#334155" stroke="${INK}" stroke-width="1"/>
      <polygon points="6,7 14,3 14,14 6,18" fill="#1e293b" stroke="${INK}" stroke-width="1"/>
      <circle cx="3" cy="8" r="1" fill="#4ade80"/>
    </g>`,
    // Crisp white bevelled desktop
    `<polygon points="18,52 94,14 132,33 56,71" fill="#f8fafc" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>`,
    `<polygon points="18,52 56,71 56,76.5 18,57.5" fill="#d3dce6" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>`,
    `<polygon points="56,71 132,33 132,38.5 56,76.5" fill="#9fb0c4" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>`,
    // Subtle desk divider seams
    `<line x1="37" y1="61" x2="113" y2="23" stroke="#cbd5e1" stroke-width="1"/>`,
    `<line x1="56" y1="33" x2="94" y2="52" stroke="#cbd5e1" stroke-width="1"/>`,
    // Keyboards + Mice
    `<polygon points="54,59 66,53 71,56 59,62" fill="#334155" stroke="${INK}" stroke-width="0.85"/>`,
    `<ellipse cx="73" cy="52" rx="2.4" ry="1.4" fill="#64748b" stroke="${INK}" stroke-width="0.75"/>`,
    `<polygon points="92,40 104,34 109,37 97,43" fill="#334155" stroke="${INK}" stroke-width="0.85"/>`,
    `<ellipse cx="111" cy="33" rx="2.4" ry="1.4" fill="#64748b" stroke="${INK}" stroke-width="0.75"/>`,
    `<polygon points="38,44 48,39 53,42 43,47" fill="#334155" stroke="${INK}" stroke-width="0.85"/>`,
    `<polygon points="76,25 86,20 91,23 81,28" fill="#334155" stroke="${INK}" stroke-width="0.85"/>`,
    // Desk props (orange notebook, blue notebook, mug, tiny plant)
    `<polygon points="43,61 51,57 56,60 48,64" fill="#ea580c" stroke="${INK}" stroke-width="0.9"/>`,
    `<polygon points="81,43 88,39.5 92,41.5 85,45" fill="#3b82f6" stroke="${INK}" stroke-width="0.85"/>`,
    `<rect x="115" y="31.5" width="4.5" height="5" rx="1" fill="#ffffff" stroke="${INK}" stroke-width="0.85"/>`,
    `<circle cx="72" cy="40" r="3.6" fill="#4f9451" stroke="${INK}" stroke-width="0.9"/>`,
    // Larger monitors for south seats (facing viewer/SE seats)
    drawIsoMonitor(51, 34, true),
    drawIsoMonitor(89, 15, true),
    // South seat chair bases (their backrests live in podfront.svg so seated characters sit INSIDE the chairs!)
    drawIsoChairBase(74, 72, true),
    drawIsoChairBase(112, 53, true),
  ];
  return svgWrap(148, 112, parts.join(""), 2);
}

function drawIsoPodFront() {
  const parts = [
    // North monitors overlap seated north characters naturally
    drawIsoMonitor(39, 30, false),
    drawIsoMonitor(77, 11, false),
    // South chair backrests overlap the lower waist of south seated characters for true 2.5D depth!
    drawIsoChairBackrest(74, 72),
    drawIsoChairBackrest(112, 53),
  ];
  return svgWrap(148, 112, parts.join(""), 2);
}

// ---------- Your Desk Inset Scene (128 x 108) ----------
function drawIsoYourDesk() {
  const parts = [
    `<defs>
      <linearGradient id="yd-floor" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f3e9d8"/><stop offset="100%" stop-color="#dfd0b8"/>
      </linearGradient>
    </defs>`,
    `<rect x="0" y="0" width="128" height="108" fill="url(#yd-floor)"/>`,
    // Warm subtle wood floor planks matching the main office right corner
    `<g stroke="#c6b193" stroke-width="0.8" opacity="0.58">
      <line x1="-10" y1="32" x2="128" y2="100"/><line x1="-10" y1="54" x2="108" y2="112"/>
      <line x1="12" y1="20" x2="138" y2="82"/><line x1="40" y1="10" x2="142" y2="62"/>
      <line x1="68" y1="0" x2="142" y2="38"/>
    </g>`,
    `<polygon points="0,0 128,0 128,28 0,56" fill="#edf2f7" opacity="0.68"/>`,
    `<line x1="0" y1="56" x2="128" y2="28" stroke="#b8c4d4" stroke-width="1.4"/>`,
    // Desk grounded shadow
    `<polygon points="8,62 78,27 114,45 44,80" fill="rgba(15,23,42,0.18)"/>`,
    // Steel square-tube desk legs
    drawSteelLeg(14, 52, 23),
    drawSteelLeg(44, 67, 23),
    drawSteelLeg(76, 34, 22),
    drawSteelLeg(108, 49, 22),
    // Crisp white desktop (larger focal proportion matching reference)
    `<polygon points="10,48 78,14 112,31 44,65" fill="#ffffff" stroke="${INK}" stroke-width="1.45" stroke-linejoin="round"/>`,
    `<polygon points="10,48 44,65 44,70 10,53" fill="#d3dce6" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>`,
    `<polygon points="44,65 112,31 112,36 44,70" fill="#9fb0c4" stroke="${INK}" stroke-width="1.2" stroke-linejoin="round"/>`,
    // Focal monitor with glowing code lines
    `<g transform="translate(36, 12) scale(1.12)">
      <polygon points="8,18 15,14.5 20,17 13,20.5" fill="#475569" stroke="${INK}" stroke-width="0.95"/>
      <rect x="11.5" y="11" width="3.5" height="6.5" fill="#64748b" stroke="${INK}" stroke-width="0.85"/>
      <polygon points="-1,7 24,-5.5 24,13 0,25" fill="#233042" stroke="${INK}" stroke-width="1.3" stroke-linejoin="round"/>
      <polygon points="1.5,8.5 22,-2 22,11 1.5,21.5" fill="#101827"/>
      <line x1="3.5" y1="11" x2="12" y2="6.5" stroke="#38bdf8" stroke-width="1.35" stroke-linecap="round"/>
      <line x1="3.5" y1="14" x2="18.5" y2="6.5" stroke="#4ade80" stroke-width="1.35" stroke-linecap="round"/>
      <line x1="6" y1="16.5" x2="15" y2="12" stroke="#fbbf24" stroke-width="1.25" stroke-linecap="round"/>
    </g>`,
    // Keyboard, mouse, desk plant, notebook, pen holder
    `<polygon points="48,44 64,36 70,39 54,47" fill="#334155" stroke="${INK}" stroke-width="0.95"/>`,
    `<ellipse cx="75" cy="35" rx="3" ry="1.8" fill="#475569" stroke="${INK}" stroke-width="0.85"/>`,
    `<polygon points="30,49 39,44.5 45,47.5 36,52" fill="#e2e8f0" stroke="${INK}" stroke-width="0.9"/>`,
    `<path d="M18,41 L26,41 L25,48 Q22,50 19,48 Z" fill="#f1f5f9" stroke="${INK}" stroke-width="1.05"/>`,
    `<path d="M22,42 Q15,35 17,30 Q21,33 22,38 Q24,31 28,32 Q27,39 22,42 Z" fill="#4f9451" stroke="${INK}" stroke-width="1.05"/>`,
    `<rect x="85" y="24" width="6" height="8" rx="1.2" fill="#e2e8f0" stroke="${INK}" stroke-width="0.95"/>`,
    `<line x1="86" y1="24" x2="85" y2="19" stroke="#ef4444" stroke-width="1.5" stroke-linecap="round"/>`,
    `<line x1="89" y1="24" x2="91" y2="19" stroke="#3b82f6" stroke-width="1.5" stroke-linecap="round"/>`,
    // Swivel chair base + backrest (front backrest also exported separately so seated protagonist sits INSIDE!)
    drawIsoChairBase(80, 62, true),
    drawIsoChairBackrest(80, 62),
  ];
  return svgWrap(128, 108, parts.join(""), 2);
}

function drawIsoYourDeskFront() {
  return svgWrap(128, 108, drawIsoChairBackrest(80, 62), 2);
}

// ---------- High-Detail 2.5-Head-Tall 3/4 Isometric Developer Cast (12 designs, 15 poses) ----------
const CAST = [
  { skin: "#fde2c8", blush: "#f9a8a8", hair: "#6b3e26", top: "#f07c3e", topLo: "#c85a20", accent: "#38bdf8", pants: "#334155", hat: "hoodie-phones", hatMain: "#ea6d2f", hatHi: "#38bdf8" },
  { skin: "#fde3ca", blush: "#f7a4a4", hair: "#273449", top: "#4f86c6", topLo: "#35649c", accent: "#e2e8f0", pants: "#1e293b", hat: "cap", hatMain: "#2563eb", hatHi: "#60a5fa" },
  { skin: "#fae0c8", blush: "#f4a2b2", hair: "#4a3728", top: "#dce4ee", topLo: "#a8b6c7", accent: "#38bdf8", pants: "#334155", hat: "headphones", hatMain: "#ef4444", hatHi: "#38bdf8" },
  { skin: "#ffe4cc", blush: "#f99fa8", hair: "#5a3424", top: "#e25866", topLo: "#b83a47", accent: "#fde68a", pants: "#334155", hat: "bob-hair", hatMain: "#5a3424", hatHi: "#85523b" },
  { skin: "#fde2c8", blush: "#f5a0a6", hair: "#3d2c22", top: "#e5b243", topLo: "#be8c22", accent: "#f8fafc", pants: "#475569", hat: "sprout", hatMain: "#4ade80", hatHi: "#86efac" },
  { skin: "#fce6ee", blush: "#f49cb8", hair: "#3b2f54", top: "#8b72d4", topLo: "#664eb0", accent: "#fbcfe8", pants: "#3b3252", hat: "cat-ears", hatMain: "#7c3aed", hatHi: "#f472b6" },
  { skin: "#fde2c8", blush: "#f7a2a8", hair: "#332924", top: "#4eb089", topLo: "#338a67", accent: "#fef3c7", pants: "#334155", hat: "cap-back", hatMain: "#dc2626", hatHi: "#f87171" },
  { skin: "#f9d9bd", blush: "#f59e9e", hair: "#523322", top: "#c9834d", topLo: "#9c5e2e", accent: "#fde68a", pants: "#3d4654", hat: "goggles", hatMain: "#ea580c", hatHi: "#fde047" },
  { skin: "#ffe5d0", blush: "#f6a0aa", hair: "#2f3a59", top: "#5670c2", topLo: "#3b529c", accent: "#fde68a", pants: "#2b324a", hat: "crown", hatMain: "#f59e0b", hatHi: "#fef08a" },
  { skin: "#ffe4d4", blush: "#f4889e", hair: "#59352c", top: "#eb839d", topLo: "#c45e78", accent: "#fff3c4", pants: "#4d3842", hat: "bow", hatMain: "#facc15", hatHi: "#fef08a" },
  { skin: "#f4e6db", blush: "#f0a8ba", hair: "#475569", top: "#7c8fa6", topLo: "#566980", accent: "#bae6fd", pants: "#334155", hat: "halo", hatMain: "#38bdf8", hatHi: "#e0f2fe" },
  { skin: "#ffe3cc", blush: "#f79ea6", hair: "#543326", top: "#3fa3a8", topLo: "#287d82", accent: "#fed7aa", pants: "#2f474a", hat: "buns", hatMain: "#543326", hatHi: "#7d4f3d" },
];

function drawHeadgear(c, back, yOff = 0, dir = 0) {
  // dir: +1 means 3/4 facing SE (right), -1 means 3/4 facing NW (back-left), 0 means front
  const y = yOff;
  const dx = dir * 2;
  if (c.hat === "hoodie-phones") {
    return `<g transform="translate(${dx},${y})">
      <path d="M16,25 C15,10 22,5 32,5 C42,5 49,10 48,25 L48,34 C48,37 43,39 39,38 L25,38 C21,39 16,37 16,34 Z"
        fill="${c.hatMain}" stroke="${INK}" stroke-width="1.9" stroke-linejoin="round"/>
      ${!back ? `<ellipse cx="${32 + dir * 2.5}" cy="24" rx="12.5" ry="11" fill="${c.skin}" stroke="${INK}" stroke-width="1.6"/>
        <path d="M${21 + dir * 2},20 Q${27 + dir * 2},13 ${33 + dir * 2},15 Q${39 + dir * 2},13 ${44 + dir * 2},20 Q${42 + dir * 2},12 ${32 + dir * 2},12 Q${22 + dir * 2},12 ${21 + dir * 2},20 Z" fill="${c.hair}"/>` : `<path d="M22,34 Q32,37 42,34" fill="none" stroke="${c.topLo}" stroke-width="2" stroke-linecap="round"/>`}
    </g>`;
  }
  if (c.hat === "cap" || c.hat === "cap-back") {
    const brim = c.hat === "cap"
      ? (back
          ? `<path d="M14,18 L24,14 Q34,13 44,17 L18,22 Z" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`
          : `<path d="M18,17 Q33,13 48,18 L54,21.5 Q35,20 17,20 Z" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`)
      : `<path d="${back ? "M22,16 L10,20 Q12,24 20,23 Z" : "M42,16 L54,20 Q52,24 44,23 Z"}" fill="${c.hatHi}" stroke="${INK}" stroke-width="1.6"/>`;
    return `<g transform="translate(${dx},${y})">
      <path d="M18,19 C18,9 24,5 32,5 C40,5 46,9 46,19 Z" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.8"/>
      <path d="M24,11 Q32,8 40,11" fill="none" stroke="${c.hatHi}" stroke-width="2" stroke-linecap="round"/>
      ${brim}
    </g>`;
  }
  if (c.hat === "headphones") {
    return `<g transform="translate(${dx},${y})">
      <path d="M16,24 C16,8 23,4 32,4 C41,4 48,8 48,24" fill="none" stroke="url(#rb-band)" stroke-width="3.6" stroke-linecap="round"/>
      <path d="M16,24 C16,8 23,4 32,4 C41,4 48,8 48,24" fill="none" stroke="${INK}" stroke-width="1.1"/>
      <rect x="12" y="19" width="6.5" height="11.5" rx="3.2" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.6"/>
      <rect x="45.5" y="19" width="6.5" height="11.5" rx="3.2" fill="${c.hatHi}" stroke="${INK}" stroke-width="1.6"/>
    </g>`;
  }
  if (c.hat === "bob-hair") {
    return `<g transform="translate(${dx},${y})">
      ${back
        ? `<path d="M16,21 C16,8 23,6 32,6 C41,6 48,8 48,21 L50,36 Q32,42 14,36 Z" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>`
        : `<path d="M17,22 C16,9 23,6 32,6 C41,6 48,9 47,22 L49,35 Q45,38 42,35 L42,22 L22,22 L22,35 Q19,38 15,35 Z" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>`}
      <path d="M23,13 Q32,9 41,13" fill="none" stroke="${c.hatHi}" stroke-width="1.8" stroke-linecap="round" opacity="0.72"/>
    </g>`;
  }
  if (c.hat === "cat-ears") {
    return `<g transform="translate(${dx},${y})">
      <polygon points="18,16 17,5 26,12" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.7" stroke-linejoin="round"/>
      <polygon points="46,16 47,5 38,12" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.7" stroke-linejoin="round"/>
      <polygon points="20,14 20,9 24,12" fill="${c.hatHi}"/>
      <polygon points="44,14 44,9 40,12" fill="${c.hatHi}"/>
    </g>`;
  }
  if (c.hat === "sprout") {
    return `<g transform="translate(${dx},${y})">
      <path d="M32,10 L32,4.5" stroke="${INK}" stroke-width="1.9" stroke-linecap="round"/>
      <ellipse cx="26.5" cy="4.5" rx="5.5" ry="2.8" transform="rotate(-18 26.5 4.5)" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.5"/>
      <ellipse cx="37.5" cy="4.5" rx="5.5" ry="2.8" transform="rotate(18 37.5 4.5)" fill="${c.hatHi}" stroke="${INK}" stroke-width="1.5"/>
    </g>`;
  }
  if (c.hat === "goggles") {
    return `<g transform="translate(${dx},${y})">
      <rect x="17" y="12" width="30" height="7" rx="3" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.6"/>
      ${!back ? `<circle cx="${26 + dir * 1.5}" cy="15.5" r="4.3" fill="${c.hatHi}" stroke="${INK}" stroke-width="1.6"/>
        <circle cx="${38 + dir * 1.5}" cy="15.5" r="4.3" fill="${c.hatHi}" stroke="${INK}" stroke-width="1.6"/>` : ""}
    </g>`;
  }
  if (c.hat === "crown") {
    return `<g transform="translate(${dx},${y})">
      <polygon points="22,12 24,3.5 29,9 32,2.5 35,9 40,3.5 42,12" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>
      <polygon points="25,11 32,6 39,11" fill="${c.hatHi}" opacity="0.7"/>
    </g>`;
  }
  if (c.hat === "bow") {
    return `<g transform="translate(${dx},${y})">
      <ellipse cx="37" cy="8.5" rx="5.2" ry="3.8" transform="rotate(-20 37 8.5)" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.5"/>
      <ellipse cx="46" cy="11" rx="5.2" ry="3.8" transform="rotate(20 46 11)" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.5"/>
      <circle cx="41.5" cy="9.8" r="2.6" fill="${c.hatHi}" stroke="${INK}" stroke-width="1.3"/>
    </g>`;
  }
  if (c.hat === "halo") {
    return `<ellipse cx="32" cy="4.5" rx="12" ry="3" fill="none" stroke="${c.hatMain}" stroke-width="2.6" transform="translate(${dx},${y})"/>
      <ellipse cx="32" cy="4.5" rx="12" ry="3" fill="none" stroke="${c.hatHi}" stroke-width="1" transform="translate(${dx},${y})"/>`;
  }
  if (c.hat === "buns") {
    return `<g transform="translate(${dx},${y})">
      <circle cx="17" cy="11" r="5.5" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.7"/>
      <circle cx="47" cy="11" r="5.5" fill="${c.hatMain}" stroke="${INK}" stroke-width="1.7"/>
      <circle cx="16" cy="9.5" r="1.8" fill="${c.hatHi}"/>
      <circle cx="46" cy="9.5" r="1.8" fill="${c.hatHi}"/>
    </g>`;
  }
  return "";
}

function drawCharacterHead(c, back, pose, yOff = 0, dir = 0) {
  const slump = pose.startsWith("slump");
  const cheer = pose === "cheer";
  const isHoodie = c.hat === "hoodie-phones";
  const cx = 32 + dir * 2;
  const cy = 22 + yOff;
  const parts = [];
  if (!isHoodie) {
    // 3/4 subtle ear on the trailing side for realistic depth
    if (!back && dir !== 0) {
      parts.push(`<circle cx="${cx - dir * 13}" cy="${cy + 2}" r="3.4" fill="${c.skin}" stroke="${INK}" stroke-width="1.6"/>`);
    }
    if (back && dir !== 0) {
      parts.push(`<circle cx="${cx + dir * 12}" cy="${cy + 2}" r="3.2" fill="${c.skin}" stroke="${INK}" stroke-width="1.5"/>`);
    }
    parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="14" ry="13.5" fill="${back ? c.hair : c.skin}" stroke="${INK}" stroke-width="1.9"/>`);
    if (!back && c.hat !== "bob-hair") {
      parts.push(`<path d="M${cx - 14},${cy - 2} C${cx - 14},${cy - 13} ${cx - 6},${cy - 15} ${cx},${cy - 15} C${cx + 8},${cy - 15} ${cx + 14},${cy - 12} ${cx + 14},${cy - 2} C${cx + 9},${cy - 6} ${cx + 4},${cy - 7} ${cx + dir * 2},${cy - 5} C${cx - 5},${cy - 7} ${cx - 10},${cy - 6} ${cx - 14},${cy - 2} Z" fill="${c.hair}" stroke="${INK}" stroke-width="1.6" stroke-linejoin="round"/>`);
    }
    if (back) {
      parts.push(`<path d="M${cx - 8},${cy - 7} Q${cx},${cy - 11} ${cx + 8},${cy - 7}" fill="none" stroke="rgba(255,255,255,0.24)" stroke-width="1.8" stroke-linecap="round"/>`);
    }
  }
  parts.push(drawHeadgear(c, back, yOff - 1, dir));
  if (!back) {
    const ey = cy + 2;
    const fx = cx + dir * (c.hat === "bob-hair" ? 0.5 : 2.5); // a fringe leaves less room to turn
    if (slump) {
      parts.push(`<line x1="${fx - 7.5}" y1="${ey}" x2="${fx - 2.5}" y2="${ey}" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>`);
      parts.push(`<line x1="${fx + 2.5}" y1="${ey}" x2="${fx + 7.5}" y2="${ey}" stroke="${INK}" stroke-width="2" stroke-linecap="round"/>`);
      // Tired sweat drop beside temple (Brushwild-style expressive state cue)
      parts.push(`<path d="M${fx + 11},${ey - 7} Q${fx + 13.5},${ey - 2.5} ${fx + 11},${ey - 1} Q${fx + 8.5},${ey - 2.5} ${fx + 11},${ey - 7} Z" fill="#7dd3fc" stroke="${INK}" stroke-width="1"/>`);
    } else if (cheer) {
      parts.push(`<path d="M${fx - 7.5},${ey + 1} Q${fx - 5},${ey - 2.5} ${fx - 2.5},${ey + 1}" fill="none" stroke="${INK}" stroke-width="1.9" stroke-linecap="round"/>`);
      parts.push(`<path d="M${fx + 2.5},${ey + 1} Q${fx + 5},${ey - 2.5} ${fx + 7.5},${ey + 1}" fill="none" stroke="${INK}" stroke-width="1.9" stroke-linecap="round"/>`);
      parts.push(`<path d="M${fx - 2.2},${ey + 4.2} Q${fx},${ey + 7.8} ${fx + 2.2},${ey + 4.2}" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linecap="round"/>`);
    } else if (pose === "typeFront") {
      // Focused coding expression: determined brows + subtle cyan monitor screen-light highlight
      parts.push(`<ellipse cx="${fx + 3}" cy="${ey + 2}" rx="8" ry="6" fill="#38bdf8" opacity="0.14"/>`);
      parts.push(`<line x1="${fx - 7.2}" y1="${ey - 3.6}" x2="${fx - 2.8}" y2="${ey - 2.4}" stroke="${INK}" stroke-width="1.4" stroke-linecap="round"/>`);
      parts.push(`<line x1="${fx + 2.8}" y1="${ey - 2.4}" x2="${fx + 7.2}" y2="${ey - 3.6}" stroke="${INK}" stroke-width="1.4" stroke-linecap="round"/>`);
      parts.push(`<circle cx="${fx - 4.6}" cy="${ey + 0.3}" r="2.2" fill="${INK}"/><circle cx="${fx - 5.2}" cy="${ey - 0.5}" r="0.8" fill="#e0f2fe"/>`);
      parts.push(`<circle cx="${fx + 5.2}" cy="${ey + 0.3}" r="2.2" fill="${INK}"/><circle cx="${fx + 4.6}" cy="${ey - 0.5}" r="0.8" fill="#e0f2fe"/>`);
      parts.push(`<line x1="${fx - 1.5}" y1="${ey + 4.5}" x2="${fx + 1.8}" y2="${ey + 4.2}" stroke="${INK}" stroke-width="1.4" stroke-linecap="round"/>`);
    } else if (pose === "sofa") {
      // Relaxed resting smile on the lounge sofa
      parts.push(`<path d="M${fx - 7.2},${ey + 0.6} Q${fx - 5},${ey - 2} ${fx - 2.8},${ey + 0.6}" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/>`);
      parts.push(`<path d="M${fx + 2.8},${ey + 0.6} Q${fx + 5},${ey - 2} ${fx + 7.2},${ey + 0.6}" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/>`);
      parts.push(`<path d="M${fx - 2.2},${ey + 4} Q${fx},${ey + 6.4} ${fx + 2.2},${ey + 4}" fill="none" stroke="${INK}" stroke-width="1.45" stroke-linecap="round"/>`);
    } else {
      parts.push(`<circle cx="${fx - 5}" cy="${ey}" r="2.2" fill="${INK}"/><circle cx="${fx - 5.7}" cy="${ey - 0.8}" r="0.8" fill="#ffffff"/>`);
      parts.push(`<circle cx="${fx + 5}" cy="${ey}" r="2.2" fill="${INK}"/><circle cx="${fx + 4.3}" cy="${ey - 0.8}" r="0.8" fill="#ffffff"/>`);
      parts.push(`<path d="M${fx - 1.8},${ey + 4} Q${fx},${ey + 5.8} ${fx + 1.8},${ey + 4}" fill="none" stroke="${INK}" stroke-width="1.4" stroke-linecap="round"/>`);
    }
    parts.push(`<ellipse cx="${fx - 8.5}" cy="${ey + 3}" rx="2.3" ry="1.3" fill="${c.blush}" opacity="0.62"/>`);
    parts.push(`<ellipse cx="${fx + 8.5}" cy="${ey + 3}" rx="2.3" ry="1.3" fill="${c.blush}" opacity="0.62"/>`);
  }
  return parts.join("");
}

// Walking at an angle: seen from the front going down-right, or from behind (`up`) going up-left.
// `wide`: the feet stride apart, else they pass each other.
function drawStride(c, up, wide) {
  const ahead = up ? -1 : 1, x = (n) => 32 + ahead * n;
  const limb = (d, color, width) => `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${width + 3.4}" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;
  const shoe = (sx, sy) => `<ellipse cx="${sx}" cy="${sy}" rx="6.4" ry="3.2" fill="#f8fafc" stroke="${INK}" stroke-width="1.5"/>`;
  const [front, rear] = wide ? [[11, up ? 73 : 76], [-10, up ? 77 : 73]] : [[4, 76], [-2, 74]];
  const leg = ([lx, ly], hip) => limb(`M${x(hip)},58 Q${x((lx + hip) / 2 + 2)},${(58 + ly) / 2} ${x(lx)},${ly - 4}`, c.pants, 7) + shoe(x(lx + 1.5), ly);
  const arm = (hx, hy, hip, color) => limb(`M${x(hip)},41 Q${x((hx + hip) / 2 - 1)},${(41 + hy) / 2 + 2} ${x(hx)},${hy}`, color, 5.6) + `<circle cx="${x(hx)}" cy="${hy + 1}" r="3.1" fill="${c.skin}" stroke="${INK}" stroke-width="1.4"/>`;
  const parts = [`<ellipse cx="32" cy="80" rx="15" ry="4.2" fill="rgba(15,23,42,0.2)"/>`];
  parts.push(leg(rear, -4));
  parts.push(wide ? arm(15, 50, 9, c.topLo) : arm(12, 53, 9, c.topLo)); // the far arm
  parts.push(leg(front, 4));
  parts.push(`<path d="M19,36 Q32,33 45,36 L46,59 Q32,63 18,59 Z" fill="${c.top}" stroke="${INK}" stroke-width="1.9" stroke-linejoin="round"/>`);
  parts.push(`<path d="M18.6,52 Q32,56 45.4,52 L46,59 Q32,63 18,59 Z" fill="${c.topLo}"/>`);
  if (!up) parts.push(`<path d="M26,38 Q35,43 42,38" fill="none" stroke="${c.accent}" stroke-width="2.4" stroke-linecap="round"/>`);
  else if (c.hat === "hoodie-phones") parts.push(`<path d="M22,36 Q32,43 42,36" fill="${c.topLo}" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>`);
  parts.push(wide ? arm(-15, 52, -10, c.top) : arm(-9, 55, -9, c.top)); // the near arm
  parts.push(drawCharacterHead(c, up, "stand", 0, ahead));
  return parts.join("");
}

function drawCharacterSvg(index, pose) {
  const c = CAST[index % CAST.length];
  const rbDefs = c.hat === "headphones"
    ? `<defs><linearGradient id="rb-band" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#f43f5e"/><stop offset="50%" stop-color="#facc15"/><stop offset="100%" stop-color="#38bdf8"/></linearGradient></defs>`
    : "";
  if (pose === "head") {
    return svgWrap(48, 44, `${rbDefs}<title>${ARCHETYPES[index]} · head</title><g transform="translate(-8, 3)">${drawCharacterHead(c, false, "stand", 0, 0)}</g>`, 2);
  }

  const h = (POSE_H[pose] ?? 21) * 4;
  const stride = pose.match(/^walk(Up)?(Left|Right)([AB])$/);
  if (stride) {
    // Drawn going down-right and up-left; the other two are their mirror images.
    const [, up, side, frame] = stride, body = drawStride(c, !!up, frame === "A");
    const flipped = side === (up ? "Right" : "Left");
    return svgWrap(64, h, `${rbDefs}<title>${ARCHETYPES[index]} · ${pose}</title>${flipped ? `<g transform="translate(64,0) scale(-1,1)">${body}</g>` : body}`, 2);
  }
  // waveA/waveB/cheer are used for the YOUR DESK focal protagonist sitting in 3/4 back view facing the monitor!
  const deskSeatedWait = pose === "waveA" || pose === "waveB" || pose === "cheer";
  const back = ["back", "standBack", "typeA", "typeB", "slumpBack"].includes(pose) || deskSeatedWait;
  const slump = pose.startsWith("slump");
  const seated = ["back", "typeA", "typeB", "typeFront"].includes(pose);
  const sofa = pose === "sofa";
  const parts = [rbDefs, `<title>${ARCHETYPES[index]} · ${pose}</title>`];

  if (slump) {
    parts.push(`<ellipse cx="32" cy="54" rx="20" ry="6.5" fill="rgba(15,23,42,0.18)"/>`);
    parts.push(`<rect x="16" y="37" width="32" height="17" rx="8.5" fill="${c.top}" stroke="${INK}" stroke-width="1.9"/>`);
    parts.push(`<rect x="14" y="46" width="36" height="8" rx="4" fill="${c.topLo}" stroke="${INK}" stroke-width="1.7"/>`);
    parts.push(drawCharacterHead(c, back, pose, 12, 0));
    return svgWrap(64, h, parts.join(""), 2);
  }

  // ---- 3/4 SE seated typing pose (north seats facing down-right monitor) ----
  if (pose === "typeFront") {
    // Seated thighs / hips angled toward SE
    parts.push(`<path d="M18,52 Q32,48 48,55 L45,62 Q30,63 18,59 Z" fill="${c.pants}" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>`);
    // 3/4 angled torso with rounded shoulders & subtle shade fold
    parts.push(`<path d="M18,35 Q31,32 43,36 L46,55 Q31,58 17,54 Z" fill="${c.top}" stroke="${INK}" stroke-width="1.9" stroke-linejoin="round"/>`);
    parts.push(`<path d="M18,48 Q31,51 45,49 L46,55 Q31,58 17,54 Z" fill="${c.topLo}"/>`);
    parts.push(`<path d="M24,37 Q33,43 40,38" fill="none" stroke="${c.accent}" stroke-width="2.2" stroke-linecap="round"/>`);
    // Trailing left arm & forward right arm reaching down-right onto keyboard
    parts.push(`<path d="M19,40 Q14,49 26,54" fill="none" stroke="${c.topLo}" stroke-width="7.5" stroke-linecap="round"/>`);
    parts.push(`<path d="M19,40 Q14,49 26,54" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/>`);
    parts.push(`<circle cx="28" cy="54" r="3.6" fill="${c.skin}" stroke="${INK}" stroke-width="1.5"/>`);
    parts.push(`<path d="M42,40 Q48,47 41,53" fill="none" stroke="${c.top}" stroke-width="7.5" stroke-linecap="round"/>`);
    parts.push(`<path d="M42,40 Q48,47 41,53" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/>`);
    parts.push(`<circle cx="40" cy="53" r="3.6" fill="${c.skin}" stroke="${INK}" stroke-width="1.5"/>`);
    parts.push(drawCharacterHead(c, false, pose, 0, 1));
    return svgWrap(64, h, parts.join(""), 2);
  }

  // ---- 3/4 NW back-seated typing pose (south seats + YOUR DESK focal protagonist!) ----
  if (pose === "typeA" || pose === "typeB" || deskSeatedWait) {
    const yBase = deskSeatedWait ? 8 : 0;
    const shiftA = (pose === "typeA" || pose === "waveA") ? -1.5 : 1.5;
    const shiftB = -shiftA;
    // Lower legs & shoes angled toward desk NW (for taller YOUR DESK view)
    if (deskSeatedWait) {
      parts.push(`<path d="M21,${59 + yBase} L18,${70 + yBase} L26,${71 + yBase} L29,${60 + yBase} Z" fill="${c.pants}" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>`);
      parts.push(`<path d="M35,${60 + yBase} L36,${71 + yBase} L44,${70 + yBase} L42,${59 + yBase} Z" fill="${c.pants}" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>`);
      parts.push(`<ellipse cx="21" cy="${72 + yBase}" rx="5" ry="2.6" fill="#475569" stroke="${INK}" stroke-width="1.5"/>`);
      parts.push(`<ellipse cx="40" cy="${72 + yBase}" rx="5" ry="2.6" fill="#475569" stroke="${INK}" stroke-width="1.5"/>`);
    }
    // Forward arms reaching up-left toward keyboard (drawn behind back torso for true 3/4 NW perspective!)
    parts.push(`<path d="M20,${40 + yBase} Q10,${36 + yBase + shiftA} 11,${31 + yBase + shiftA}" fill="none" stroke="${c.topLo}" stroke-width="7.2" stroke-linecap="round"/>`);
    parts.push(`<path d="M20,${40 + yBase} Q10,${36 + yBase + shiftA} 11,${31 + yBase + shiftA}" fill="none" stroke="${INK}" stroke-width="1.7" stroke-linecap="round"/>`);
    parts.push(`<circle cx="10.5" cy="${30.5 + yBase + shiftA}" r="3.4" fill="${c.skin}" stroke="${INK}" stroke-width="1.5"/>`);
    if (pose === "cheer") {
      // Celebratory raised right hand + bright sparkle for finished protagonist
      parts.push(`<path d="M44,${40 + yBase} Q54,${32 + yBase} 52,${22 + yBase}" fill="none" stroke="${c.top}" stroke-width="7.2" stroke-linecap="round"/>`);
      parts.push(`<path d="M44,${40 + yBase} Q54,${32 + yBase} 52,${22 + yBase}" fill="none" stroke="${INK}" stroke-width="1.7" stroke-linecap="round"/>`);
      parts.push(`<circle cx="52" cy="${21 + yBase}" r="3.6" fill="${c.skin}" stroke="${INK}" stroke-width="1.5"/>`);
      parts.push(`<path d="M56,${11 + yBase} L57.5,${14.5 + yBase} L61,${16 + yBase} L57.5,${17.5 + yBase} L56,${21 + yBase} L54.5,${17.5 + yBase} L51,${16 + yBase} L54.5,${14.5 + yBase} Z" fill="#facc15" stroke="${INK}" stroke-width="0.9"/>`);
    } else {
      parts.push(`<path d="M44,${41 + yBase} Q49,${36 + yBase + shiftB} 39,${33 + yBase + shiftB}" fill="none" stroke="${c.top}" stroke-width="7.2" stroke-linecap="round"/>`);
      parts.push(`<path d="M44,${41 + yBase} Q49,${36 + yBase + shiftB} 39,${33 + yBase + shiftB}" fill="none" stroke="${INK}" stroke-width="1.7" stroke-linecap="round"/>`);
    }
    // Seated hips / pants cushion contact
    parts.push(`<path d="M18,${52 + yBase} Q32,${49 + yBase} 46,${52 + yBase} L45,${61 + yBase} Q32,${63 + yBase} 19,${61 + yBase} Z" fill="${c.pants}" stroke="${INK}" stroke-width="1.8" stroke-linejoin="round"/>`);
    // 3/4 angled back torso with directional shading
    parts.push(`<path d="M19,${35 + yBase} Q32,${31 + yBase} 45,${36 + yBase} L47,${54 + yBase} Q32,${57 + yBase} 17,${54 + yBase} Z" fill="${c.top}" stroke="${INK}" stroke-width="1.9" stroke-linejoin="round"/>`);
    parts.push(`<path d="M34,${35 + yBase} L45,${36 + yBase} L47,${54 + yBase} L34,${55 + yBase} Z" fill="${c.topLo}" opacity="0.55"/>`);
    // Hoodie hood or collar detail on back
    if (c.hat === "hoodie-phones") {
      parts.push(`<path d="M22,${35 + yBase} Q32,${42 + yBase} 42,${35 + yBase}" fill="${c.topLo}" stroke="${INK}" stroke-width="1.4" stroke-linejoin="round"/>`);
    }
    parts.push(drawCharacterHead(c, true, pose, yBase, -1));
    return svgWrap(64, h, parts.join(""), 2);
  }

  // ---- Standing / Walking / Lounge Sofa 2.5-Head-Tall Poses ----
  if (!seated) {
    parts.push(`<ellipse cx="32" cy="${h - 4}" rx="15" ry="4.2" fill="rgba(15,23,42,0.2)"/>`);
  }
  if (!seated) {
    const legY = sofa ? 55 : 58;
    const legH = sofa ? 9 : 18;
    const lShift = pose === "walkA" ? -3 : pose === "walkB" ? 3 : 0;
    const rShift = -lShift;
    parts.push(`<rect x="${20 + lShift}" y="${legY}" width="10" height="${legH}" rx="4.5" fill="${c.pants}" stroke="${INK}" stroke-width="1.8"/>`);
    parts.push(`<rect x="${34 + rShift}" y="${legY}" width="10" height="${legH}" rx="4.5" fill="${c.pants}" stroke="${INK}" stroke-width="1.8"/>`);
    parts.push(`<rect x="${18.5 + lShift}" y="${legY + legH - 3}" width="12.5" height="4.5" rx="2.2" fill="#f8fafc" stroke="${INK}" stroke-width="1.5"/>`);
    parts.push(`<rect x="${33 + rShift}" y="${legY + legH - 3}" width="12.5" height="4.5" rx="2.2" fill="#f8fafc" stroke="${INK}" stroke-width="1.5"/>`);
  }

  const torsoH = seated ? 23 : sofa ? 23 : 26;
  parts.push(`<path d="M18,36 Q32,33 46,36 L47,${36 + torsoH - 2} Q32,${36 + torsoH + 2} 17,${36 + torsoH - 2} Z" fill="${c.top}" stroke="${INK}" stroke-width="1.9" stroke-linejoin="round"/>`);
  parts.push(`<path d="M18,${36 + torsoH - 7} Q32,${36 + torsoH - 4} 46,${36 + torsoH - 7} L47,${36 + torsoH - 2} Q32,${36 + torsoH + 2} 17,${36 + torsoH - 2} Z" fill="${c.topLo}"/>`);
  parts.push(`<path d="M24,38 Q32,43 40,38" fill="none" stroke="${c.accent}" stroke-width="2.4" stroke-linecap="round"/>`);

  const sw = pose === "walkA" ? -3 : pose === "walkB" ? 3 : 0;
  parts.push(`<rect x="12" y="${39 + sw}" width="7.2" height="15" rx="3.6" fill="${c.top}" stroke="${INK}" stroke-width="1.8"/>`);
  parts.push(`<circle cx="15.6" cy="${54 + sw}" r="3" fill="${c.skin}" stroke="${INK}" stroke-width="1.4"/>`);
  parts.push(`<rect x="44.8" y="${39 - sw}" width="7.2" height="15" rx="3.6" fill="${c.top}" stroke="${INK}" stroke-width="1.8"/>`);
  parts.push(`<circle cx="48.4" cy="${54 - sw}" r="3" fill="${c.skin}" stroke="${INK}" stroke-width="1.4"/>`);

  parts.push(drawCharacterHead(c, back, pose, 0, 0));
  return svgWrap(64, h, parts.join(""), 2);
}

// ---------- Continuous Frosted-Glass Office Architecture Backdrops ----------
// Instead of flat color blobs, these render the ACTUAL recognizable upper/lower/full office
// architecture (panoramic windows, diagonal mullions, sunlit trees, gallery frames, glass doors,
// terrazzo floor, cobalt/amber isometric rugs, desk silhouettes, and warm oak planks) behind a
// true frosted-glass Gaussian blur + cool-slate glaze so floating HUD panels genuinely look like
// frosted glass hovering over one continuous office!

function frostedPalette(phase) {
  if (phase === "night") {
    return {
      skyTop: "#132038", skyBot: "#24395e", sun: "#7aa2d4", wallL: "#233145", wallR: "#1d293b",
      mullion: "#0e1624", treeA: "#24423a", treeSun: "#3a5c54", floor: "#283446", wood: "#333f50",
      rugBlue: "#5e5399", rugGold: "#2c7f7c", desk: "#56687f", glass: "#2b425c",
      hazeTop: "#0f1928", hazeTopOp: 0.44, hazeBotA: "#121e2e", hazeBotB: "#0c1420",
    };
  }
  if (phase === "dusk") {
    return {
      skyTop: "#6d78aa", skyBot: "#f2ac72", sun: "#ffd88a", wallL: "#9daac0", wallR: "#8c99b0",
      mullion: "#3a4559", treeA: "#6b885b", treeSun: "#e29e56", floor: "#cbbeb0", wood: "#bda891",
      rugBlue: "#7c70bf", rugGold: "#389c98", desk: "#dde4ec", glass: "#869eb5",
      hazeTop: "#243144", hazeTopOp: 0.36, hazeBotA: "#1f2c3f", hazeBotB: "#172231",
    };
  }
  return {
    skyTop: "#b8d6eb", skyBot: "#f6e0ba", sun: "#fff1be", wallL: "#bac8d8", wallR: "#aebecd",
    mullion: "#45556b", treeA: "#7ea86e", treeSun: "#e3bf6a", floor: "#ddd7cd", wood: "#d2c0a8",
    rugBlue: "#8b7fd6", rugGold: "#3fb5b0", desk: "#f0f4f8", glass: "#9cb5c9",
    hazeTop: "#25364a", hazeTopOp: 0.34, hazeBotA: "#1c2b3c", hazeBotB: "#142130",
  };
}

function softPoly(pts, fill, op = 0.85, feather = 12) {
  return `<polygon points="${pts}" fill="${fill}" fill-opacity="${(op * 0.22).toFixed(2)}" stroke="${fill}" stroke-opacity="${(op * 0.16).toFixed(2)}" stroke-width="${feather * 1.4}" stroke-linejoin="round"/>
    <polygon points="${pts}" fill="${fill}" fill-opacity="${(op * 0.42).toFixed(2)}" stroke="${fill}" stroke-opacity="${(op * 0.28).toFixed(2)}" stroke-width="${feather * 0.7}" stroke-linejoin="round"/>
    <polygon points="${pts}" fill="${fill}" fill-opacity="${op.toFixed(2)}"/>`;
}

function softLine(x1, y1, x2, y2, color, w = 4.5, op = 0.55) {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-opacity="${(op * 0.18).toFixed(2)}" stroke-width="${(w * 3.4).toFixed(1)}" stroke-linecap="round"/>
    <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-opacity="${(op * 0.34).toFixed(2)}" stroke-width="${(w * 1.9).toFixed(1)}" stroke-linecap="round"/>
    <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-opacity="${(op * 0.62).toFixed(2)}" stroke-width="${w}" stroke-linecap="round"/>`;
}

// Upper continuation of the office behind Header + Floating Usage Card (aligns column-for-column with wall.svg!)
// Uses multi-layer feathered vector blur (zero <feGaussianBlur>) for silky frosted-glass optics at 60fps in both GPUI and headless Chrome.
function drawIsoGlassTop(phase = "day") {
  const c = frostedPalette(phase);
  const body = `
    <defs>
      <linearGradient id="ft-sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${c.skyTop}"/><stop offset="100%" stop-color="${c.skyBot}"/>
      </linearGradient>
      <radialGradient id="ft-sun1" cx="22%" cy="54%" r="24%">
        <stop offset="0%" stop-color="${c.sun}" stop-opacity="0.88"/>
        <stop offset="55%" stop-color="${c.sun}" stop-opacity="0.34"/>
        <stop offset="100%" stop-color="${c.sun}" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="ft-sun2" cx="46%" cy="48%" r="22%">
        <stop offset="0%" stop-color="${c.sun}" stop-opacity="0.72"/>
        <stop offset="60%" stop-color="${c.sun}" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="${c.sun}" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="ft-glaze" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${c.hazeTop}" stop-opacity="${c.hazeTopOp + 0.14}"/>
        <stop offset="55%" stop-color="${c.hazeTop}" stop-opacity="${c.hazeTopOp}"/>
        <stop offset="100%" stop-color="${c.hazeTop}" stop-opacity="${c.hazeTopOp - 0.08}"/>
      </linearGradient>
      <linearGradient id="ft-sheen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.16"/>
        <stop offset="45%" stop-color="#ffffff" stop-opacity="0.03"/>
        <stop offset="100%" stop-color="#0f172a" stop-opacity="0.18"/>
      </linearGradient>
    </defs>
    <!-- Architectural ceiling & left/right walls meeting at x=214 (matching wall.svg!) -->
    <polygon points="0,0 214,0 214,180 0,180" fill="${c.wallL}"/>
    <polygon points="214,0 400,0 400,180 214,180" fill="${c.wallR}"/>
    ${softPoly("0,0 400,0 400,26 214,10 0,34", c.mullion, 0.24, 10)}

    <!-- Left Panoramic Window 1 upper continuation (x=0..108, aligned directly with wall.svg window 1!) -->
    ${softPoly("0,58 108,14 108,180 0,180", c.skyTop, 0.92, 10)}
    <polygon points="0,58 108,14 108,180 0,180" fill="url(#ft-sky)" opacity="0.9"/>
    <rect width="400" height="180" fill="url(#ft-sun1)"/>
    ${softPoly("10,180 10,118 34,108 34,180", c.wallR, 0.56, 8)}
    ${softPoly("46,180 46,96 74,84 74,180", c.wallR, 0.48, 8)}
    ${softPoly("0,180 22,146 54,150 84,128 108,140 108,180", c.treeA, 0.72, 11)}
    ${softPoly("52,180 78,140 108,148 108,180", c.treeSun, 0.78, 11)}
    ${softPoly("10,56 36,44 20,180 0,180", "#ffffff", 0.2, 8)}
    <!-- Soft frosted dark window mullions aligned with x=36, 72, 108 -->
    ${softLine(0, 58, 108, 14, c.mullion, 4.5, 0.65)}
    ${softLine(36, 43, 36, 180, c.mullion, 4.2, 0.65)}
    ${softLine(72, 29, 72, 180, c.mullion, 4.2, 0.65)}
    ${softLine(108, 14, 108, 180, c.mullion, 4.8, 0.68)}

    <!-- Upper Window 2 continuation (x=122..206, aligned directly with wall.svg window 2!) -->
    ${softPoly("122,10 206,0 206,180 122,180", c.skyTop, 0.9, 10)}
    <polygon points="122,10 206,0 206,180 122,180" fill="url(#ft-sky)" opacity="0.86"/>
    <rect width="400" height="180" fill="url(#ft-sun2)"/>
    ${softPoly("122,180 156,142 184,148 206,140 206,180", c.treeSun, 0.68, 10)}
    ${softLine(122, 10, 206, 0, c.mullion, 4.2, 0.6)}
    ${softLine(122, 10, 122, 180, c.mullion, 4.2, 0.6)}
    ${softLine(164, 5, 164, 180, c.mullion, 4, 0.6)}
    ${softLine(206, 0, 206, 180, c.mullion, 4.4, 0.62)}

    <!-- Right Wall Gallery Frames (x=242..298) -->
    ${softPoly("242,104 268,116 268,176 242,164", "#f8fafc", 0.52, 8)}
    ${softPoly("246,116 264,125 264,168 246,159", "#89b8d9", 0.56, 7)}
    ${softPoly("274,120 298,132 298,180 274,172", "#f8fafc", 0.5, 8)}
    ${softPoly("278,136 294,144 294,164 278,156", "#e89a54", 0.58, 7)}

    <!-- Right Glass Partition Door upper continuation (x=304..400, aligned with wall.svg glass door!) -->
    ${softPoly("304,18 400,66 400,180 304,180", c.glass, 0.74, 10)}
    ${softPoly("312,26 332,36 320,180 306,180", "#ffffff", 0.22, 8)}
    ${softPoly("348,44 366,53 354,180 340,180", "#ffffff", 0.16, 8)}
    ${softLine(304, 18, 400, 66, c.mullion, 4.6, 0.62)}
    ${softLine(304, 18, 304, 180, c.mullion, 4.5, 0.62)}
    ${softLine(336, 34, 336, 180, c.mullion, 4.2, 0.6)}
    ${softLine(368, 50, 368, 180, c.mullion, 4.2, 0.6)}
    ${softLine(304, 108, 400, 156, c.mullion, 3.4, 0.52)}

    <!-- Soft cool-slate frosted glass glaze so HUD typography pops clearly -->
    <rect width="400" height="180" fill="url(#ft-glaze)"/>
    <rect width="400" height="180" fill="url(#ft-sheen)"/>
  `;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 180" width="400" height="180" preserveAspectRatio="xMidYMid slice" shape-rendering="geometricPrecision">${body}</svg>\n`;
}

// Lower continuation of the office behind Tabs + Floating Roster Card (aligns column-for-column with wall.svg bottom!)
function drawIsoGlassBottom(phase = "day") {
  const c = frostedPalette(phase);
  const body = `
    <defs>
      <radialGradient id="fb-sun" cx="24%" cy="22%" r="48%">
        <stop offset="0%" stop-color="${c.sun}" stop-opacity="0.34"/>
        <stop offset="100%" stop-color="${c.sun}" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="fb-glaze" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${c.hazeBotA}" stop-opacity="0.62"/>
        <stop offset="45%" stop-color="${c.hazeBotA}" stop-opacity="0.72"/>
        <stop offset="100%" stop-color="${c.hazeBotB}" stop-opacity="0.82"/>
      </linearGradient>
    </defs>
    <!-- Warm terrazzo office floor continuing below the scene -->
    <rect width="400" height="420" fill="${c.floor}"/>
    <!-- Warm oak plank zone on lower right continuing from YOUR DESK -->
    ${softPoly("210,0 400,0 400,420 120,420", c.wood, 0.72, 16)}
    ${softLine(0, 90, 400, 290, c.mullion, 2, 0.22)}
    ${softLine(0, 180, 400, 380, c.mullion, 2, 0.22)}
    ${softLine(400, 40, 0, 240, c.mullion, 2, 0.22)}
    ${softLine(400, 150, 0, 350, c.mullion, 2, 0.22)}
    ${softLine(400, 260, 80, 420, c.mullion, 2, 0.22)}

    <!-- Lower-left Rug continuation (softened for roster legibility) -->
    ${softPoly("78,-18 188,36 74,98 -22,48", c.rugBlue, 0.62, 18)}
    ${softPoly("20,16 116,-32 162,-8 66,40", c.desk, 0.48, 16)}

    <!-- Center Rug continuation -->
    ${softPoly("196,12 296,62 204,116 108,68", c.rugGold, 0.60, 18)}
    ${softPoly("148,26 240,-20 282,2 190,48", c.desk, 0.46, 16)}

    <!-- Second row blurred office desks deeper in the lower foreground -->
    ${softPoly("18,175 142,113 226,155 102,217", c.rugBlue, 0.40, 20)}
    ${softPoly("48,162 146,113 196,138 98,187", c.desk, 0.36, 16)}
    ${softPoly("228,230 348,170 416,204 296,264", c.rugGold, 0.38, 20)}
    ${softPoly("254,218 352,169 398,192 300,241", c.desk, 0.34, 16)}

    <!-- Warm sunlight sweep & soft white reflection from YOUR DESK card above -->
    <rect width="400" height="420" fill="url(#fb-sun)"/>
    ${softPoly("264,0 392,0 392,108 264,108", "#ffffff", 0.2, 16)}

    <!-- Translucent cool-slate frosted glass glaze so roster rows stay ultra-clean and readable -->
    <rect width="400" height="420" fill="url(#fb-glaze)"/>
  `;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 420" width="400" height="420" preserveAspectRatio="xMidYMid slice" shape-rendering="geometricPrecision">${body}</svg>\n`;
}

// Full-screen panoramic frosted-glass office backdrop (for wide desktop / horizontal dock)
function drawIsoGlassBackdrop(phase = "day") {
  const c = frostedPalette(phase);
  const body = `
    <defs>
      <linearGradient id="fg-sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${c.skyTop}"/><stop offset="100%" stop-color="${c.skyBot}"/>
      </linearGradient>
      <radialGradient id="fg-sun" cx="22%" cy="16%" r="32%">
        <stop offset="0%" stop-color="${c.sun}" stop-opacity="0.72"/>
        <stop offset="60%" stop-color="${c.sun}" stop-opacity="0.22"/>
        <stop offset="100%" stop-color="${c.sun}" stop-opacity="0"/>
      </radialGradient>
      <linearGradient id="fg-glaze" x1="0" y1="0" x2="0.1" y2="1">
        <stop offset="0%" stop-color="${c.hazeTop}" stop-opacity="${c.hazeTopOp + 0.14}"/>
        <stop offset="48%" stop-color="${c.hazeBotA}" stop-opacity="0.52"/>
        <stop offset="100%" stop-color="${c.hazeBotB}" stop-opacity="0.72"/>
      </linearGradient>
    </defs>
    <rect width="400" height="800" fill="${c.floor}"/>
    <polygon points="0,0 214,0 214,210 0,312" fill="${c.wallL}"/>
    <polygon points="214,0 400,0 400,300 214,210" fill="${c.wallR}"/>
    <!-- Panoramic windows & mullions -->
    ${softPoly("0,84 114,34 114,220 0,276", c.skyTop, 0.9, 12)}
    <polygon points="0,84 114,34 114,220 0,276" fill="url(#fg-sky)" opacity="0.88"/>
    <rect width="400" height="800" fill="url(#fg-sun)"/>
    ${softPoly("0,276 34,218 68,224 94,194 114,208 114,220", c.treeSun, 0.78, 12)}
    ${softLine(0, 84, 114, 34, c.mullion, 4.8, 0.62)}
    ${softLine(38, 67, 38, 257, c.mullion, 4.2, 0.6)}
    ${softLine(76, 50, 76, 238, c.mullion, 4.2, 0.6)}
    ${softLine(114, 34, 114, 220, c.mullion, 4.8, 0.62)}
    ${softPoly("128,28 208,0 208,176 128,214", c.skyTop, 0.86, 12)}
    <polygon points="128,28 208,0 208,176 128,214" fill="url(#fg-sky)" opacity="0.84"/>
    ${softLine(168, 14, 168, 195, c.mullion, 4, 0.56)}
    <!-- Right glass door -->
    ${softPoly("304,132 400,180 400,320 304,272", c.glass, 0.72, 12)}
    ${softLine(336, 148, 336, 288, c.mullion, 4.2, 0.58)}
    ${softLine(368, 164, 368, 304, c.mullion, 4.2, 0.58)}
    <!-- Sunbeam across room -->
    ${softPoly("0,276 114,220 280,310 120,420", c.sun, 0.34, 18)}
    <!-- Isometric blue & amber rugs + desks -->
    ${softPoly("88,430 210,492 92,556 -16,498", c.rugBlue, 0.78, 18)}
    ${softPoly("34,462 142,408 192,434 84,488", c.desk, 0.74, 14)}
    ${softPoly("224,492 344,552 238,610 122,552", c.rugGold, 0.76, 18)}
    ${softPoly("172,516 276,464 324,488 220,540", c.desk, 0.72, 14)}
    ${softPoly("180,660 400,550 400,800 100,800", c.wood, 0.72, 18)}
    <rect width="400" height="800" fill="url(#fg-glaze)"/>
  `;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 800" width="400" height="800" preserveAspectRatio="xMidYMid slice" shape-rendering="geometricPrecision">${body}</svg>\n`;
}

// Smooth vector mini companion sprites (matching 2.5D modern cast style, 12 cute mascots)
const ISO_INTERN_PALS = [
  { body: "#59c3f0", hi: "#b7ecff", cheek: "#f9a8d4", feat: "slime" },
  { body: "#a67c52", hi: "#d6b08c", cheek: "#fca5a5", feat: "puff" },
  { body: "#4f65b5", hi: "#fde047", cheek: "#93c5fd", feat: "wizard" },
  { body: "#f97316", hi: "#fde047", cheek: "#fca5a5", feat: "flame" },
  { body: "#facc15", hi: "#fef08a", cheek: "#ef4444", feat: "mouse" },
  { body: "#8b5cf6", hi: "#c4b5fd", cheek: "#f43f5e", feat: "imp" },
  { body: "#f472b6", hi: "#fbcfe8", cheek: "#fb7185", feat: "kirby" },
  { body: "#fb923c", hi: "#fef3c7", cheek: "#fda4af", feat: "shroom" },
  { body: "#334155", hi: "#f8fafc", cheek: "#94a3b8", feat: "spirit" },
  { body: "#94a3b8", hi: "#e2e8f0", cheek: "#fda4af", feat: "totoro" },
  { body: "#f59e0b", hi: "#fef3c7", cheek: "#fca5a5", feat: "fox" },
  { body: "#34d399", hi: "#fef08a", cheek: "#86efac", feat: "dragon" },
];

function drawIsoInternSvg(index, pose) {
  const c = ISO_INTERN_PALS[index % ISO_INTERN_PALS.length];
  const wave = pose === "waveA" || pose === "waveB" || pose === "cheer";
  const lift = pose === "waveB" || pose === "cheer" ? -4 : 0;
  const parts = [
    `<ellipse cx="32" cy="76" rx="16" ry="4.5" fill="rgba(15,23,42,0.22)"/>`,
    c.feat === "mouse" || c.feat === "fox" || c.feat === "imp" || c.feat === "totoro"
      ? `<polygon points="18,40 16,20 28,34" fill="${c.body}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>
         <polygon points="46,40 48,20 36,34" fill="${c.body}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`
      : c.feat === "wizard"
      ? `<polygon points="14,42 32,14 50,42" fill="${c.body}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>
         <rect x="12" y="39" width="40" height="5" rx="2.5" fill="${c.hi}" stroke="${INK}" stroke-width="1.6"/>`
      : c.feat === "flame"
      ? `<path d="M22,38 Q26,18 32,14 Q38,20 42,38" fill="${c.body}" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>`
      : `<circle cx="32" cy="24" r="4" fill="${c.hi}" stroke="${INK}" stroke-width="1.8"/><line x1="32" y1="28" x2="32" y2="35" stroke="${INK}" stroke-width="2"/>`,
    `<ellipse cx="32" cy="${54 + lift}" rx="18" ry="18" fill="${c.body}" stroke="${INK}" stroke-width="2.2"/>`,
    `<ellipse cx="26" cy="${44 + lift}" rx="6" ry="3.5" fill="${c.hi}" opacity="0.65"/>`,
    `<ellipse cx="23" cy="${72 + lift * 0.4}" rx="5" ry="3" fill="${INK}"/><ellipse cx="41" cy="${72 + lift * 0.4}" rx="5" ry="3" fill="${INK}"/>`,
    wave
      ? `<circle cx="52" cy="${42 + lift}" r="4.5" fill="${c.body}" stroke="${INK}" stroke-width="1.8"/>`
      : `<circle cx="14" cy="${56 + lift}" r="3.8" fill="${c.body}" stroke="${INK}" stroke-width="1.8"/><circle cx="50" cy="${56 + lift}" r="3.8" fill="${c.body}" stroke="${INK}" stroke-width="1.8"/>`,
    `<circle cx="25.5" cy="${52 + lift}" r="2.7" fill="${INK}"/><circle cx="24.6" cy="${51 + lift}" r="0.95" fill="#ffffff"/>`,
    `<circle cx="38.5" cy="${52 + lift}" r="2.7" fill="${INK}"/><circle cx="37.6" cy="${51 + lift}" r="0.95" fill="#ffffff"/>`,
    `<ellipse cx="20.5" cy="${56 + lift}" rx="2.8" ry="1.6" fill="${c.cheek}" opacity="0.72"/>`,
    `<ellipse cx="43.5" cy="${56 + lift}" rx="2.8" ry="1.6" fill="${c.cheek}" opacity="0.72"/>`,
    `<path d="M29,${56 + lift} Q32,${59 + lift} 35,${56 + lift}" fill="none" stroke="${INK}" stroke-width="1.6" stroke-linecap="round"/>`,
  ];
  return svgWrap(64, 84, parts.join(""), 2);
}

export function writeIsoModernAssets(outDir) {
  const modernDir = join(outDir, "modern");
  const isoDir = join(outDir, "iso");
  mkdirSync(isoDir, { recursive: true });
  writeFileSync(join(modernDir, "wall.svg"), drawIsoRoom("day"));
  writeFileSync(join(modernDir, "wall-dusk.svg"), drawIsoRoom("dusk"));
  writeFileSync(join(modernDir, "wall-night.svg"), drawIsoRoom("night"));
  writeFileSync(join(modernDir, "door-open.svg"), drawIsoDoorOpen());
  writeFileSync(join(modernDir, "pod.svg"), drawIsoPod());
  writeFileSync(join(modernDir, "podfront.svg"), drawIsoPodFront());
  writeFileSync(join(isoDir, "your-desk.svg"), drawIsoYourDesk());
  writeFileSync(join(isoDir, "your-desk-front.svg"), drawIsoYourDeskFront());
  for (const phase of ["day", "dusk", "night"]) {
    writeFileSync(join(isoDir, `glass-top-${phase}.svg`), drawIsoGlassTop(phase));
    writeFileSync(join(isoDir, `glass-bottom-${phase}.svg`), drawIsoGlassBottom(phase));
    writeFileSync(join(isoDir, `glass-bg-${phase}.svg`), drawIsoGlassBackdrop(phase));
  }
  RUGS.forEach((hex, idx) => writeFileSync(join(isoDir, `rug-${idx}.svg`), drawIsoRug(hex)));

  const poses = ["stand", ...ISO_WALK_FACES.flatMap((face) => [`walk${face}A`, `walk${face}B`]), "sofa", "back", "standBack", "typeFront", "typeA", "typeB", "slumpFront", "slumpBack", "waveA", "waveB", "cheer", "head"];
  const internPoses = ["stand", "waveA", "waveB", "cheer"];
  let count = 0;
  for (let i = 0; i < ARCHETYPES.length; i++) {
    for (const pose of poses) {
      writeFileSync(join(isoDir, `${pose}-${i}.svg`), drawCharacterSvg(i, pose));
      count++;
    }
    for (const pose of internPoses) {
      writeFileSync(join(isoDir, `intern-${pose}-${i}.svg`), drawIsoInternSvg(i, pose));
    }
  }
  return count;
}
