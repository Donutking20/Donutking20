import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { escapeXml } from "./xml.mjs";

const GENERATOR_VERSION = "will-ascii-option-3-dark-v1";
const WIDTH = 1100;
const HEIGHT = 530;
const ART_X = 15;
const ART_Y = 42;
const LINE_HEIGHT = 16;
const CONTACT_X = 570;

// Option 3 dark, selected by Will from the six-panel comparison.
// This fixed text portrait is used in every color-scheme slot so GitHub
// cannot substitute a different light-mode rendering.
const SELECTED_PORTRAIT = `                                ''
                        ,||;|jjjkj||||||jkkkk|,
                     ,|j%M%k%kj||;;;;;;;||jk%MMj,
                '',;j%j|;;;,;;;;,,''',,,,,;;;jjkkj;,
               ,||jjjj|,'',',,,,,,,,,,,;,',,;;;;||jj|,
               |kj|;|;,,''''',,,;|j|;|||;;,'',,;;;;|||'
              'j|||;,''',,,,,,,;||||;;;;;;;,,,,,;;;;|;,
              ,kk|;,''''''',,;|jjkkj||;;;,,,,,,,,,,,;|;'
              'jk|,,'''',,;|k%MMMMM%%kkj|;;,,,,,,,,,,,|'
               |j;,,'',|jk%MHHHHHHMMM%%%kkj||;;,'',,,,;
               ,|;,''';kMHHHWWHHHHHHMMMM%%%kkj|,''''';,
               '|,''''|MWWBBBWWWHHHHHHHHHHMMM%k;'''',;'
                ,'''''%BWHH%kkkk%MMMM%kj||jjk%Mk'.'',;
                 ,''.;H%j|;,,,;|jk%%kj|;,,,;||j%|.'',,
                 ',''%Hk|;,,,;;|j%HH%j|;,,;;;|k%M,,;;'
                  ,|,MWWHM%kkk%MHWBBH%%%%k%%MHHHH;|%,
                  ,k|HBBNBWWWHHWWBBBWHMMMMHWWWWWH%kk'
                  ,HHHBBWWHM%kMHM%MM%%%%%kk%MHHHHMH%
                   MNWHMM%kjkMWM%jjjjjk%M%kjk%MMMHW|
                   ,j%HMMkjkMHMM%kkkkkk%%%kkjkMMk|;
                     'kWHM%k|;jkk%%%%kkk|;jkk%Mk'
                      '%HHMMHMMM%%%%%%kk%M%%%%%,
                       'kMMHHHHM%kkkkk%%MMM%%%|
                    '',,%HMMMHHHHMMMMMMMMM%%%M;
               ',,;;||||BWH%kMHHHHMMMMMM%kkMH%k'''
       .',,,;;|;|||||||;WNWH%kkjjjkkjjjjk%MMM|H;;|;;,,''
    ',;jkkjj|;;;|;;|||;;jNBWMM%kjjjjjkk%MMM%%HBk'||||||;;;,'
',;|jkkkjj|;;;;;;;||;;;;,MNBWHM%%kkkk%%MM%k%WWW%,,||;;;;;;;;
kkkkkjj||;;,,;;;;||;;;;;;;WBBWHM%kkkk%%kk%MWWWW%|';|;;;;;;;;`;

const DARK_THEME = {
  background: "#161b22",
  text: "#c9d1d9",
  key: "#ffa657",
  value: "#a5d6ff",
  connector: "#616e7f"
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

function portraitRows(portrait) {
  const rows = portrait.split("\n");
  if (rows.length !== 29) throw new Error(`Portrait must contain 29 rows; received ${rows.length}.`);
  for (const row of rows) {
    if (row.length > 60) throw new Error(`Portrait rows must not exceed 60 characters: ${row}`);
    if (!/^[\x20-\x7e]*$/.test(row)) throw new Error("Portrait must use printable ASCII characters only.");
  }
  return rows;
}

function renderPortrait(portrait) {
  return portraitRows(portrait)
    .map((row, index) => `<tspan x="${ART_X}" y="${ART_Y + index * LINE_HEIGHT}" xml:space="preserve">${escapeXml(row)}</tspan>`)
    .join("\n");
}

function firstLink(config, label) {
  return config.links.find((link) => link.label.toLowerCase() === label.toLowerCase())?.value || "";
}

function contactRow(label, value, y, dots) {
  return `<tspan x="${CONTACT_X}" y="${y}" class="connector">. </tspan><tspan class="key">${escapeXml(label)}</tspan>:<tspan class="connector"> ${".".repeat(dots)} </tspan><tspan class="value">${escapeXml(value)}</tspan>`;
}

function createCardSvg(config) {
  const art = renderPortrait(SELECTED_PORTRAIT);
  const contacts = [
    contactRow("Website", firstLink(config, "Website"), 210, 23),
    contactRow("LinkedIn", firstLink(config, "LinkedIn"), 240, 24),
    contactRow("X", firstLink(config, "X"), 270, 33),
    contactRow("GitHub", firstLink(config, "GitHub"), 300, 27)
  ].join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" font-family="ConsolasFallback,Consolas,'Liberation Mono',monospace" width="${WIDTH}px" height="${HEIGHT}px" viewBox="0 0 ${WIDTH} ${HEIGHT}" font-size="16px" role="img" aria-labelledby="title description">
<title id="title">${escapeXml(config.profile.name)} — contact</title>
<desc id="description">Will's selected option 3 dark ASCII portrait beside his contact links.</desc>
<style>
@font-face {
  src: local('Consolas'), local('Consolas Bold');
  font-family: 'ConsolasFallback';
  font-display: swap;
  -webkit-size-adjust: 109%;
  size-adjust: 109%;
}
.key { fill: ${DARK_THEME.key}; }
.value { fill: ${DARK_THEME.value}; }
.connector { fill: ${DARK_THEME.connector}; }
.ascii { font-size: 14px; }
text, tspan { white-space: pre; }
</style>
<rect width="${WIDTH}" height="${HEIGHT}" fill="${DARK_THEME.background}" rx="15"/>
<text x="${ART_X}" y="${ART_Y}" fill="${DARK_THEME.text}" class="ascii">
${art}
</text>
<text x="${CONTACT_X}" y="160" fill="${DARK_THEME.text}">
<tspan x="${CONTACT_X}" y="160">- Contact</tspan> -——————————————————————————————-—-
${contacts}
</text>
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
  portraitRows(SELECTED_PORTRAIT);

  const version = createHash("sha256")
    .update(GENERATOR_VERSION)
    .update(JSON.stringify(config))
    .update(SELECTED_PORTRAIT)
    .update(sourceBuffer)
    .digest("hex")
    .slice(0, 8);
  const assets = {
    desktopDark: `agent-console-${version}-dark.svg`,
    desktopLight: `agent-console-${version}-light.svg`,
    mobileDark: `agent-console-${version}-mobile-dark.svg`,
    mobileLight: `agent-console-${version}-mobile-light.svg`
  };
  const selected = createCardSvg(config);

  await mkdir(outputDirectory, { recursive: true });
  await Promise.all([
    writeFile(resolve(outputDirectory, assets.desktopDark), selected),
    writeFile(resolve(outputDirectory, assets.desktopLight), selected),
    writeFile(resolve(outputDirectory, assets.mobileDark), selected),
    writeFile(resolve(outputDirectory, assets.mobileLight), selected)
  ]);
  await cleanOldAssets(outputDirectory, Object.values(assets));

  const manifest = { generator: GENERATOR_VERSION, version, assets };
  await writeFile(resolve(outputDirectory, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}
