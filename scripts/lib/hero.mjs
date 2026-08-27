import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { clamp, escapeXml } from "./xml.mjs";

const GENERATOR_VERSION = "will-neofetch-v1";
const WIDTH = 1180;
const HEIGHT = 560;
const PORTRAIT = {
  columns: 90,
  rows: 66,
  x: 42,
  y: 50,
  lineHeight: 7.35,
  fontSize: 7.2
};

const THEMES = {
  dark: {
    background: "#0d1117",
    border: "#30363d",
    primary: "#c9d1d9",
    muted: "#8b949e",
    key: "#ffa657",
    value: "#a5d6ff",
    section: "#58a6ff",
    added: "#3fb950",
    deleted: "#f85149",
    portrait: "#c9d1d9"
  },
  light: {
    background: "#ffffff",
    border: "#d0d7de",
    primary: "#24292f",
    muted: "#57606a",
    key: "#953800",
    value: "#0a3069",
    section: "#0969da",
    added: "#1a7f37",
    deleted: "#cf222e",
    portrait: "#24292f"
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

async function samplePortrait(sourceBuffer, columns, rows) {
  const trimOptions = { background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 8 };
  const resizeOptions = { fit: "fill", kernel: sharp.kernel.lanczos3 };
  const luminancePipeline = sharp(sourceBuffer)
    .ensureAlpha()
    .trim(trimOptions)
    .flatten({ background: "#FFFFFF" })
    .greyscale()
    .normalise()
    .gamma(1.05)
    .sharpen()
    .resize(columns, rows, resizeOptions)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const alphaPipeline = sharp(sourceBuffer)
    .ensureAlpha()
    .trim(trimOptions)
    .extractChannel("alpha")
    .resize(columns, rows, resizeOptions)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const [{ data: luminance, info }, { data: alpha }] = await Promise.all([luminancePipeline, alphaPipeline]);
  const pixels = Buffer.alloc(luminance.length);

  for (let index = 0; index < luminance.length; index += 1) {
    const opacity = alpha[index] / 255;
    pixels[index] = Math.round(255 - opacity * (255 - luminance[index]));
  }

  return { pixels, width: info.width, height: info.height };
}

function createAsciiTspans({ pixels, width, height }, placement) {
  const characters = " .:-=+*#%@";
  const rows = [];

  for (let row = 0; row < height; row += 1) {
    let line = "";
    for (let column = 0; column < width; column += 1) {
      const index = row * width + column;
      const pixel = pixels[index];
      const left = pixels[row * width + Math.max(column - 1, 0)];
      const right = pixels[row * width + Math.min(column + 1, width - 1)];
      const above = pixels[Math.max(row - 1, 0) * width + column];
      const below = pixels[Math.min(row + 1, height - 1) * width + column];
      const darkness = (255 - pixel) / 255;
      const edge = (Math.abs(right - left) + Math.abs(below - above)) / 510;
      if (darkness < 0.045 && edge < 0.04) {
        line += " ";
        continue;
      }
      const ink = clamp(darkness * 1.02 + edge * 0.5 - 0.025, 0, 1);
      line += characters[Math.round(ink * (characters.length - 1))];
    }

    rows.push(`<tspan x="${placement.x}" y="${(placement.y + row * placement.lineHeight).toFixed(2)}" xml:space="preserve">${escapeXml(line)}</tspan>`);
  }

  return rows.join("\n");
}

function rowSvg(key, value, y, colors, totalCharacters = 66) {
  const label = `${key}:`;
  const dots = "·".repeat(Math.max(2, totalCharacters - label.length - String(value).length - 2));
  return `<text x="505" y="${y}" class="row"><tspan fill="${colors.key}">${escapeXml(label)}</tspan><tspan fill="${colors.muted}"> ${dots} </tspan><tspan fill="${colors.value}">${escapeXml(value)}</tspan></text>`;
}

function sectionSvg(title, y, colors) {
  const rule = "─".repeat(Math.max(8, 66 - title.length - 2));
  return `<text x="505" y="${y}" class="section"><tspan fill="${colors.section}">${escapeXml(title)}</tspan><tspan fill="${colors.muted}"> ${rule}</tspan></text>`;
}

function statsSvg(stats, y, colors) {
  return `<text x="505" y="${y}" class="row"><tspan fill="${colors.key}">Repos:</tspan><tspan fill="${colors.muted}"> ··············· </tspan><tspan fill="${colors.value}">${escapeXml(stats.repos)}</tspan><tspan fill="${colors.muted}">   │   </tspan><tspan fill="${colors.key}">Stars:</tspan><tspan fill="${colors.muted}"> ············· </tspan><tspan fill="${colors.value}">${escapeXml(stats.stars)}</tspan></text>
<text x="505" y="${y + 23}" class="row"><tspan fill="${colors.key}">Commits:</tspan><tspan fill="${colors.muted}"> ············ </tspan><tspan fill="${colors.value}">${escapeXml(stats.commits)}</tspan><tspan fill="${colors.muted}">   │   </tspan><tspan fill="${colors.key}">Followers:</tspan><tspan fill="${colors.muted}"> ········· </tspan><tspan fill="${colors.value}">${escapeXml(stats.followers)}</tspan></text>`;
}

function firstLink(config, label) {
  return config.links.find((link) => link.label.toLowerCase() === label.toLowerCase())?.value || "";
}

function createCardSvg(config, colors, portrait) {
  const ascii = createAsciiTspans(portrait, PORTRAIT);
  const handle = `${config.profile.name.split(" ")[0].toLowerCase()}@yashar`;
  const stack = config.techStack.slice(0, 4).join(", ");
  const lanes = config.focus.slice(0, 3).map((item) => item.name).join(", ");
  const lines = [
    sectionSvg(handle, 55, colors),
    rowSvg("Role", config.profile.headline, 84, colors),
    rowSvg("Building", `${config.projects[0].name} Technologies`, 107, colors),
    rowSvg("Focus", config.research.themes, 130, colors),
    rowSvg("Base", config.profile.location, 153, colors),
    rowSvg("Uptime", config.githubStats.uptime, 176, colors),
    sectionSvg("Stack", 218, colors),
    rowSvg("Languages", stack, 247, colors),
    rowSvg("Focus", config.research.themes, 270, colors),
    rowSvg("Lanes", lanes, 293, colors),
    sectionSvg("Contact", 335, colors),
    rowSvg("Website", firstLink(config, "Website"), 364, colors),
    rowSvg("LinkedIn", firstLink(config, "LinkedIn"), 387, colors),
    rowSvg("X", firstLink(config, "X"), 410, colors),
    sectionSvg("GitHub Stats", 452, colors),
    statsSvg(config.githubStats, 481, colors)
  ].join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-labelledby="title description">
<title id="title">${escapeXml(config.profile.name)} — GitHub profile</title>
<desc id="description">A neofetch-style profile card with an ASCII portrait, profile details, contact links, and GitHub stats.</desc>
<style>
  .mono, .row, .section, .ascii { font-family: Consolas, Menlo, 'DejaVu Sans Mono', monospace; }
  .row { font-size: 14px; white-space: pre; }
  .section { font-size: 14px; font-weight: 700; white-space: pre; }
  .ascii { font-size: ${PORTRAIT.fontSize}px; letter-spacing: -0.15px; fill: ${colors.portrait}; }
  text, tspan { white-space: pre; }
</style>
<rect x="0.5" y="0.5" width="1179" height="559" rx="12" fill="${colors.background}" stroke="${colors.border}"/>
<text class="ascii">${ascii}</text>
${lines}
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
  const portrait = await samplePortrait(sourceBuffer, PORTRAIT.columns, PORTRAIT.rows);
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
  const dark = createCardSvg(config, THEMES.dark, portrait);
  const light = createCardSvg(config, THEMES.light, portrait);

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
