import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { escapeXml } from "./xml.mjs";

const GENERATOR_VERSION = "will-andrew-style-ascii-v3";
const WIDTH = 985;
const HEIGHT = 530;
const ART_X = 15;
const ART_Y = 50;
const LINE_HEIGHT = 20;

// Andrew Grant's portrait is a fixed, hand-retouched text illustration.
// These matrices follow the same approach: text-image.com supplied the draft,
// then the silhouette and facial features were edited by hand for this card.
const DARK_PORTRAIT = `               ,|jjj||;;;|jk|'
            ;;j|;,,,,,,,,,,|jj|,
           ;j|;,''',;||;;;,,,;;|,
           ;j,'',,|k%%kj|;,,,,,;;
           ,|,',%MHWHHHMM%kj;'',,
            ,''kWHM%MMMM%kk%k'','
            '',M%j;;|%Mj;;j%M,,
             ;kWWHMMHWWMHHMWMk,
             ;WWHM%jkkkkj%MHWMM
              ;%M%j|%%%%|j%M%;
               '|%MMMMMM%%|;'
            ',;;MH%MHM%%M%%M;'
      ,;||;;|||;kBH%kjkkk%MMM;|;;,,'
 ,;||jkj|;;;;|;;;MBHM%kk%%MWH;;;;;;;;,,
jjjjj||;,,;;;;,;;;WBWMMkMHWWHj,;;;;,,;;
|;;;;;;;,;;;;;;;;,%H%|;|j|MWWM,,,,,,,,,
;,,;;;;;;;,,;;;;;,jMM%j|;%HWWM,,,,,,,,,
;,,,;;;,,;;;;;;;;,;HHkjj;kHWBM,,,,,,,,,
,,'',;,,,,;;;;;;;;,MHk||j|MWBH,,,,,,,,,
,,''';,,,;;;;;;;;;,kHk||||%WNH;,,,,,,''`;

const LIGHT_PORTRAIT = `               ,|jk%HWWHHM%j;'
            |kMWNNNN@@@@N@NBWH%|
           |WBN@@@@@NBBBBN@@NNNW;
           |WN@@@NBHMMHWWBN@@@NN%
           ,B@@NMkjjjjkk%MHWN@@@k
            H$$Hjjk%%kk%MMMMH@$@,
            'B@kHBNNW%%HBNBWMW@H
             |H||k%%k||k%%kjj%H,
             ,jjj%MkkMMMMkkM%kkj
              ,jkMMMHMMMHMMM%;
               'kkkk%MMM%%%%|
            ;|kHkj%kk%%%%%%%k,
      ,jk%HBBBBNM;kMHHHHM%%%%NWHMk|,
 ,|j%MHWBNNNBBNBNk;j%MMM%%k|kNNBNNNBHk|
HWWWWWBBNNNNBNNBNBj;|k%M%j|jkW@BBNNNNNN
WBBBBNNNNNNNNNNBBNMkMBNBWW%jj%@NNNNN@@N
BN@NBBNNNNNNNNNBBNW%kMHBB%kj|k@NNN@@@@@
NN@NBBNNNNNNNNNNNNBjkMHWNMjj|k@NNNN@@@@
NN@@NNNNNNNNNNNNNNN%kHBBHWkj;kNNNNNN@@@
N@@$@NNNNNBNNNNNNN@HjMWWBWM|;kNNN@NN@@@`;

const THEMES = {
  dark: {
    background: "#161b22",
    text: "#c9d1d9",
    key: "#ffa657",
    value: "#a5d6ff",
    connector: "#616e7f"
  },
  light: {
    background: "#f6f8fa",
    text: "#24292f",
    key: "#953800",
    value: "#0a3069",
    connector: "#8c959f"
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

function portraitRows(portrait) {
  const rows = portrait.split("\n");
  if (rows.length !== 20) throw new Error(`Portrait must contain 20 rows; received ${rows.length}.`);
  for (const row of rows) {
    if (row.length > 39) throw new Error(`Portrait rows must not exceed 39 characters: ${row}`);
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
  return `<tspan x="450" y="${y}" class="connector">. </tspan><tspan class="key">${escapeXml(label)}</tspan>:<tspan class="connector"> ${".".repeat(dots)} </tspan><tspan class="value">${escapeXml(value)}</tspan>`;
}

function createCardSvg(config, theme, portrait) {
  const art = renderPortrait(portrait);
  const contacts = [
    contactRow("Website", firstLink(config, "Website"), 210, 23),
    contactRow("LinkedIn", firstLink(config, "LinkedIn"), 240, 24),
    contactRow("X", firstLink(config, "X"), 270, 33),
    contactRow("GitHub", firstLink(config, "GitHub"), 300, 27)
  ].join("\n");

  return `<svg xmlns="http://www.w3.org/2000/svg" font-family="ConsolasFallback,Consolas,'Liberation Mono',monospace" width="${WIDTH}px" height="${HEIGHT}px" viewBox="0 0 ${WIDTH} ${HEIGHT}" font-size="16px" role="img" aria-labelledby="title description">
<title id="title">${escapeXml(config.profile.name)} — contact</title>
<desc id="description">A hand-retouched ASCII portrait of ${escapeXml(config.profile.name)} beside his contact links.</desc>
<style>
@font-face {
  src: local('Consolas'), local('Consolas Bold');
  font-family: 'ConsolasFallback';
  font-display: swap;
  -webkit-size-adjust: 109%;
  size-adjust: 109%;
}
.key { fill: ${theme.key}; }
.value { fill: ${theme.value}; }
.connector { fill: ${theme.connector}; }
text, tspan { white-space: pre; }
</style>
<rect width="${WIDTH}" height="${HEIGHT}" fill="${theme.background}" rx="15"/>
<text x="${ART_X}" y="${ART_Y}" fill="${theme.text}" class="ascii">
${art}
</text>
<text x="450" y="160" fill="${theme.text}">
<tspan x="450" y="160">- Contact</tspan> -——————————————————————————————-—-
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
  portraitRows(DARK_PORTRAIT);
  portraitRows(LIGHT_PORTRAIT);

  const version = createHash("sha256")
    .update(GENERATOR_VERSION)
    .update(JSON.stringify(config))
    .update(DARK_PORTRAIT)
    .update(LIGHT_PORTRAIT)
    .update(sourceBuffer)
    .digest("hex")
    .slice(0, 8);
  const assets = {
    desktopDark: `agent-console-${version}-dark.svg`,
    desktopLight: `agent-console-${version}-light.svg`,
    mobileDark: `agent-console-${version}-mobile-dark.svg`,
    mobileLight: `agent-console-${version}-mobile-light.svg`
  };
  const dark = createCardSvg(config, THEMES.dark, DARK_PORTRAIT);
  const light = createCardSvg(config, THEMES.light, LIGHT_PORTRAIT);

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
