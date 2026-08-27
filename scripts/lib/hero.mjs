import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { escapeXml } from "./xml.mjs";

const GENERATOR_VERSION = "will-visual-showcase-v1";
const WIDTH = 1180;
const HEIGHT = 500;

const THEMES = {
  dark: {
    backgroundStart: "#0b0f14",
    backgroundEnd: "#121a23",
    border: "#2b3642",
    primary: "#f3f5f7",
    muted: "#8e9aa8",
    accent: "#d7b46a",
    rule: "#364452",
    halo: "#315a78",
    shadow: "#000000"
  },
  light: {
    backgroundStart: "#f5f7fa",
    backgroundEnd: "#ffffff",
    border: "#d7dde5",
    primary: "#17202a",
    muted: "#687585",
    accent: "#9a6b24",
    rule: "#cbd3dc",
    halo: "#b9d3e4",
    shadow: "#52606d"
  }
};

async function validatePortrait(sourceBuffer, sourcePath) {
  const metadata = await sharp(sourceBuffer).metadata();
  if (!metadata.hasAlpha) {
    throw new Error(`Portrait must have a transparent background. ${sourcePath} does not contain an alpha channel.`);
  }

  const { channels } = await sharp(sourceBuffer).ensureAlpha().extractChannel("alpha").stats();
  if (channels[0].min === 255) {
    throw new Error(`Portrait must contain transparent pixels. Remove the background from ${sourcePath} before generating.`);
  }
}

async function preparePortrait(sourceBuffer) {
  return sharp(sourceBuffer)
    .ensureAlpha()
    .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 8 })
    .resize({ width: 430, height: 468, fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
}

function firstLink(config, label) {
  return config.links.find((link) => link.label.toLowerCase() === label.toLowerCase())?.value || "";
}

function contactRow(label, value, y, colors) {
  return `<text x="620" y="${y}" class="label" fill="${colors.muted}">${escapeXml(label.toUpperCase())}</text>
<text x="620" y="${y + 27}" class="value" fill="${colors.primary}">${escapeXml(value)}</text>`;
}

function createCardSvg(config, colors, portraitBase64) {
  const contacts = [
    contactRow("Website", firstLink(config, "Website"), 185, colors),
    contactRow("LinkedIn", firstLink(config, "LinkedIn"), 255, colors),
    contactRow("X", firstLink(config, "X"), 325, colors),
    contactRow("GitHub", firstLink(config, "GitHub"), 395, colors)
  ].join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="title description">
<title id="title">${escapeXml(config.profile.name)} — contact</title>
<desc id="description">A portrait of ${escapeXml(config.profile.name)} beside links to his website, LinkedIn, X, and GitHub.</desc>
<defs>
  <linearGradient id="background" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${colors.backgroundStart}"/>
    <stop offset="1" stop-color="${colors.backgroundEnd}"/>
  </linearGradient>
  <radialGradient id="portraitHalo" cx="50%" cy="46%" r="58%">
    <stop offset="0" stop-color="${colors.halo}" stop-opacity="0.30"/>
    <stop offset="0.62" stop-color="${colors.halo}" stop-opacity="0.08"/>
    <stop offset="1" stop-color="${colors.halo}" stop-opacity="0"/>
  </radialGradient>
  <filter id="portraitShadow" x="-30%" y="-20%" width="160%" height="160%">
    <feDropShadow dx="0" dy="12" stdDeviation="12" flood-color="${colors.shadow}" flood-opacity="0.28"/>
  </filter>
</defs>
<style>
  .heading, .label, .value { font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
  .heading { font-size: 18px; font-weight: 650; letter-spacing: 5px; }
  .label { font-size: 11px; font-weight: 650; letter-spacing: 2.4px; }
  .value { font-size: 22px; font-weight: 520; letter-spacing: 0.2px; }
</style>
<rect x="0.5" y="0.5" width="1179" height="499" rx="16" fill="url(#background)" stroke="${colors.border}"/>
<ellipse cx="258" cy="248" rx="245" ry="232" fill="url(#portraitHalo)"/>
<image x="44" y="20" width="430" height="468" preserveAspectRatio="xMidYMid meet" filter="url(#portraitShadow)" href="data:image/png;base64,${portraitBase64}" xlink:href="data:image/png;base64,${portraitBase64}"/>
<line x1="550" y1="96" x2="550" y2="424" stroke="${colors.rule}" stroke-width="1"/>
<text x="620" y="120" class="heading" fill="${colors.accent}">CONTACT</text>
<line x1="620" y1="142" x2="1120" y2="142" stroke="${colors.rule}" stroke-width="1"/>
${contacts}
</svg>`;
}

async function cleanOldAssets(outputDirectory, currentFiles) {
  const entries = await readdir(outputDirectory).catch(() => []);
  const generatedPattern = /^agent-console-[a-f0-9]{8}-(?:mobile-)?(?:dark|light)\.svg$/;
  await Promise.all(entries
    .filter((entry) => generatedPattern.test(entry) && !currentFiles.includes(entry))
    .map((entry) => unlink(resolve(outputDirectory, entry))));
}

export async function generateHeroAssets({ config, sourcePath, outputDirectory }) {
  const sourceBuffer = await readFile(sourcePath);
  await validatePortrait(sourceBuffer, sourcePath);
  const portrait = await preparePortrait(sourceBuffer);
  const version = createHash("sha256")
    .update(GENERATOR_VERSION)
    .update(JSON.stringify(config))
    .update(sourceBuffer)
    .digest("hex")
    .slice(0, 8);
  const assets = {
    desktopDark: `agent-console-${version}-dark.svg`,
    desktopLight: `agent-console-${version}-light.svg`,
    mobileDark: `agent-console-${version}-mobile-dark.svg`,
    mobileLight: `agent-console-${version}-mobile-light.svg`
  };
  const portraitBase64 = portrait.toString("base64");
  const dark = createCardSvg(config, THEMES.dark, portraitBase64);
  const light = createCardSvg(config, THEMES.light, portraitBase64);

  await mkdir(outputDirectory, { recursive: true });
  await Promise.all([
    writeFile(resolve(outputDirectory, assets.desktopDark), dark),
    writeFile(resolve(outputDirectory, assets.desktopLight), light),
    writeFile(resolve(outputDirectory, assets.mobileDark), dark),
    writeFile(resolve(outputDirectory, assets.mobileLight), light)
  ]);
  await cleanOldAssets(outputDirectory, Object.values(assets));

  const manifest = { generator: GENERATOR_VERSION, version, assets };
  await writeFile(resolve(outputDirectory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
