import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { escapeXml } from "./xml.mjs";

const execFileAsync = promisify(execFile);
const GENERATOR_VERSION = "will-chafa-character-art-v2";
const WIDTH = 1180;
const HEIGHT = 500;
const ART_COLUMNS = 82;
const ART_ROWS = 60;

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
    portraitPanel: "#0a0f15",
    mode: "dark"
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
    portraitPanel: "#0a0f15",
    mode: "dark"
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

async function generateChafaArt(sourceBuffer) {
  const source = sharp(sourceBuffer).ensureAlpha();
  const metadata = await source.metadata();
  const left = Math.min(20, Math.max(0, metadata.width - 1));
  const top = 0;
  const width = Math.max(1, metadata.width - left * 2);
  const height = Math.min(metadata.height, 540);
  const focused = await source
    .extract({ left, top, width, height })
    .png({ compressionLevel: 9 })
    .toBuffer();
  const directory = await mkdtemp(join(tmpdir(), "will-chafa-"));
  const inputPath = join(directory, "portrait.png");

  try {
    await writeFile(inputPath, focused);
    const { stdout } = await execFileAsync("chafa", [
      "-f", "symbols",
      "-c", "full",
      "--fg-only",
      "--symbols", "half+quad+sextant+ascii",
      "--preprocess", "off",
      "--size", `${ART_COLUMNS}x${ART_ROWS}`,
      "--stretch",
      inputPath
    ], { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
    return parseAnsiArt(stdout);
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error("Chafa is required to regenerate the character portrait. Install it with: sudo apt-get install chafa");
    }
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function parseAnsiArt(text) {
  const rows = [];
  let foreground = [0, 0, 0];
  const escapePattern = /^\x1b\[([0-9;?]*)([A-Za-z])/;

  for (const rawLine of text.split("\n").slice(0, ART_ROWS)) {
    const cells = [];
    let index = 0;
    while (index < rawLine.length) {
      if (rawLine[index] === "\x1b") {
        const match = rawLine.slice(index).match(escapePattern);
        if (match) {
          if (match[2] === "m") {
            const values = match[1].split(";").filter((value) => value && !value.startsWith("?")).map(Number);
            if (values[0] === 38 && values[1] === 2 && values.length >= 5) {
              foreground = values.slice(2, 5);
            } else if (values.includes(39) || values.includes(0)) {
              foreground = [0, 0, 0];
            }
          }
          index += match[0].length;
          continue;
        }
      }

      const codePoint = rawLine.codePointAt(index);
      const character = String.fromCodePoint(codePoint);
      cells.push({ character, color: [...foreground] });
      index += character.length;
    }
    while (cells.length < ART_COLUMNS) cells.push({ character: " ", color: [0, 0, 0] });
    rows.push(cells.slice(0, ART_COLUMNS));
  }
  while (rows.length < ART_ROWS) {
    rows.push(Array.from({ length: ART_COLUMNS }, () => ({ character: " ", color: [0, 0, 0] })));
  }
  return rows;
}

function adjustedHex([red, green, blue], mode) {
  const transform = mode === "dark"
    ? (channel) => Math.min(255, Math.round(58 + channel * 0.76))
    : (channel) => Math.max(0, Math.round(8 + channel * 0.70));
  return `#${[red, green, blue].map(transform).map((value) => value.toString(16).padStart(2, "0")).join("")}`;
}

function renderCharacterArt(rows, colors) {
  const startX = 28;
  const startY = 28;
  const cellWidth = 5.55;
  const lineHeight = 7.35;
  const output = [];

  rows.forEach((row, rowIndex) => {
    let segmentStart = 0;
    let segmentColor = adjustedHex(row[0].color, colors.mode);
    let segmentText = "";

    const flush = () => {
      if (segmentText.trim()) {
        const x = (startX + segmentStart * cellWidth).toFixed(2);
        output.push(`<tspan x="${x}" y="${(startY + rowIndex * lineHeight).toFixed(2)}" fill="${segmentColor}" xml:space="preserve">${escapeXml(segmentText)}</tspan>`);
      }
    };

    row.forEach((cell, columnIndex) => {
      const color = adjustedHex(cell.color, colors.mode);
      if (columnIndex > 0 && color !== segmentColor) {
        flush();
        segmentStart = columnIndex;
        segmentColor = color;
        segmentText = "";
      }
      segmentText += cell.character;
    });
    flush();
  });

  return output.join("\n");
}

function firstLink(config, label) {
  return config.links.find((link) => link.label.toLowerCase() === label.toLowerCase())?.value || "";
}

function contactRow(label, value, y, colors) {
  return `<text x="620" y="${y}" class="label" fill="${colors.muted}">${escapeXml(label.toUpperCase())}</text>
<text x="620" y="${y + 27}" class="value" fill="${colors.primary}">${escapeXml(value)}</text>`;
}

function createCardSvg(config, colors, characterArt) {
  const contacts = [
    contactRow("Website", firstLink(config, "Website"), 185, colors),
    contactRow("LinkedIn", firstLink(config, "LinkedIn"), 255, colors),
    contactRow("X", firstLink(config, "X"), 325, colors),
    contactRow("GitHub", firstLink(config, "GitHub"), 395, colors)
  ].join("\n");
  const art = renderCharacterArt(characterArt, colors);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="title description">
<title id="title">${escapeXml(config.profile.name)} — contact</title>
<desc id="description">A colored terminal character-art portrait of ${escapeXml(config.profile.name)} beside links to his website, LinkedIn, X, and GitHub.</desc>
<defs>
  <linearGradient id="background" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="${colors.backgroundStart}"/>
    <stop offset="1" stop-color="${colors.backgroundEnd}"/>
  </linearGradient>
  <radialGradient id="portraitHalo" cx="50%" cy="46%" r="58%">
    <stop offset="0" stop-color="${colors.halo}" stop-opacity="0.18"/>
    <stop offset="1" stop-color="${colors.halo}" stop-opacity="0"/>
  </radialGradient>
  <clipPath id="portraitClip"><rect x="14" y="14" width="492" height="472" rx="12"/></clipPath>
</defs>
<style>
  .heading, .label, .value { font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; }
  .heading { font-size: 18px; font-weight: 650; letter-spacing: 5px; }
  .label { font-size: 11px; font-weight: 650; letter-spacing: 2.4px; }
  .value { font-size: 22px; font-weight: 520; letter-spacing: 0.2px; }
  .character-art { font-family: 'DejaVu Sans Mono', Consolas, Menlo, monospace; font-size: 7px; }
  text, tspan { white-space: pre; }
</style>
<rect x="0.5" y="0.5" width="1179" height="499" rx="16" fill="url(#background)" stroke="${colors.border}"/>
<rect x="10" y="10" width="500" height="480" rx="12" fill="${colors.portraitPanel}" stroke="${colors.rule}" stroke-opacity="0.42"/>
<ellipse cx="255" cy="248" rx="245" ry="230" fill="url(#portraitHalo)"/>
<text class="character-art" clip-path="url(#portraitClip)">${art}</text>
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
  const characterArt = await generateChafaArt(sourceBuffer);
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
  const dark = createCardSvg(config, THEMES.dark, characterArt);
  const light = createCardSvg(config, THEMES.light, characterArt);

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
