/**
 * Edits a recording here, on this machine, with ffmpeg — no render service.
 *
 *   npx tsx --conditions=react-server scripts/edit.ts job.json
 *
 * The job file says where the recording is, what the top half should show
 * and when, and what the cover says. Words come from the job if present,
 * otherwise the recording is sent to AssemblyAI for a word-level transcript.
 *
 * Layout: his face fills the bottom half, a visual fills the top half and
 * changes with what he is saying, captions sit over him as he speaks.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { Thumbnail, Visual, Word } from "../db/schema";
import { keptSegments, planEdit } from "../lib/video/plan";
import {
  fetchTranscription,
  startTranscription,
} from "../lib/video/transcribe";

const W = 1080;
const H = 1920;
const HALF = H / 2;
const FONT = "Inter Display ExtraBold";

type Job = {
  recording: string;
  outDir: string;
  name?: string;
  words?: Word[];
  transcriptId?: string;
  /** On the output timeline, after the cuts. */
  visuals: Visual[];
  thumbnail: Thumbnail & { company?: string; colour?: string };
};

function sh(cmd: string, args: string[], quiet = true): string {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 1 << 26 });
  if (r.status !== 0)
    throw new Error(`${cmd} failed:\n${r.stderr.slice(-2000)}`);
  if (!quiet) process.stderr.write(r.stderr);
  return r.stdout;
}

function duration(file: string): number {
  const out = execFileSync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format=duration",
    "-of",
    "default=nw=1:nk=1",
    file,
  ]).toString();
  return Number(out.trim());
}

/* ------------------------------------------------------------- transcript */

async function uploadToAssembly(file: string): Promise<string> {
  const key = process.env.ASSEMBLYAI_API_KEY ?? "proxy";
  const res = await fetch("https://api.assemblyai.com/v2/upload", {
    method: "POST",
    headers: { authorization: key, "content-type": "application/octet-stream" },
    body: readFileSync(file),
  });
  if (!res.ok) throw new Error(`Upload to AssemblyAI failed (${res.status}).`);
  const data = (await res.json()) as { upload_url: string };
  return data.upload_url;
}

async function transcribe(job: Job): Promise<Word[]> {
  if (job.words?.length) return job.words;
  let id = job.transcriptId;
  if (!id) {
    const url = await uploadToAssembly(job.recording);
    id = await startTranscription(url);
    console.error(`transcript started: ${id}`);
  }
  for (let i = 0; i < 120; i++) {
    const r = await fetchTranscription(id);
    if (r.status !== "processing") {
      if (!r.words.length) throw new Error("No speech found in the recording.");
      return r.words;
    }
    await new Promise((res) => setTimeout(res, 3000));
  }
  throw new Error("Transcription took too long.");
}

/* ------------------------------------------------------------------ cards */

function esc(s: string): string {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
}

function cardHtml(v: Visual, colour: string): string {
  const badge = v.domain
    ? `<div class="badge">${esc((v.domain.split(".")[0] ?? "").slice(0, 2).toUpperCase())}</div>`
    : "";
  const main =
    v.kind === "stat"
      ? `<div class="stat">${esc(v.text)}</div>`
      : v.kind === "logo"
        ? `<div class="company">${esc(v.text)}</div>`
        : `<div class="phrase">${esc(v.text)}</div>`;
  return `<!doctype html><meta charset="utf-8"><style>
  html,body{margin:0;width:${W}px;height:${HALF}px;background:#0E0F14;overflow:hidden}
  .wrap{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:28px;padding:80px;box-sizing:border-box;font-family:"${FONT}","Inter Display",sans-serif;color:#fff;text-align:center}
  .badge{width:220px;height:220px;border-radius:52px;background:${colour};display:flex;align-items:center;justify-content:center;font-size:110px;letter-spacing:-0.02em;box-shadow:0 30px 80px rgba(0,0,0,.5)}
  .company{font-size:96px;line-height:1.05;letter-spacing:-0.02em}
  .stat{font-size:200px;line-height:1;letter-spacing:-0.03em;color:${colour}}
  .phrase{font-size:88px;line-height:1.08;letter-spacing:-0.02em;max-width:920px}
  .sub{font-size:44px;line-height:1.2;color:#B9BCC8;font-family:"Inter Display SemiBold","Inter Display",sans-serif;max-width:900px}
  .bar{position:absolute;left:0;right:0;bottom:0;height:10px;background:${colour}}
  </style><div class="wrap">${badge}${main}${v.sub ? `<div class="sub">${esc(v.sub)}</div>` : ""}</div><div class="bar"></div>`;
}

function coverHtml(t: Job["thumbnail"]): string {
  const colour = t.colour ?? "#FF7A1A";
  const badge = t.company
    ? `<div class="badge">${esc(t.company.slice(0, 2).toUpperCase())}</div><div class="company">${esc(t.company)}</div>`
    : "";
  return `<!doctype html><meta charset="utf-8"><style>
  html,body{margin:0;width:${W}px;height:${H}px;background:radial-gradient(120% 80% at 50% 30%,#1C1E29 0%,#0E0F14 70%);overflow:hidden}
  .wrap{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:36px;padding:90px;box-sizing:border-box;font-family:"${FONT}","Inter Display",sans-serif;color:#fff;text-align:center}
  .badge{width:300px;height:300px;border-radius:72px;background:${colour};display:flex;align-items:center;justify-content:center;font-size:150px;letter-spacing:-0.02em;box-shadow:0 40px 100px rgba(0,0,0,.55)}
  .company{font-size:52px;color:#B9BCC8;font-family:"Inter Display SemiBold","Inter Display",sans-serif;margin-top:-10px}
  .title{font-size:150px;line-height:1;letter-spacing:-0.03em;text-transform:uppercase;text-shadow:0 10px 40px rgba(0,0,0,.6);margin-top:30px}
  .sub{font-size:62px;line-height:1.15;color:${colour};max-width:900px}
  </style><div class="wrap">${badge}<div class="title">${esc(t.title)}</div>${t.subtitle ? `<div class="sub">${esc(t.subtitle)}</div>` : ""}</div>`;
}

async function screenshot(
  html: string,
  file: string,
  width: number,
  height: number,
) {
  // Playwright is installed machine-wide here, not in the project.
  const { chromium } = await import(
    process.env.PLAYWRIGHT_MODULE ??
      "/opt/node22/lib/node_modules/playwright/index.mjs"
  );
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width, height },
    deviceScaleFactor: 1,
  });
  await page.setContent(html, { waitUntil: "load" });
  await page.screenshot({ path: file, type: "png" });
  await browser.close();
}

/* --------------------------------------------------------------- captions */

function assTime(s: number): string {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = (s % 60).toFixed(2).padStart(5, "0");
  return `${h}:${String(m).padStart(2, "0")}:${sec}`;
}

function assFile(
  captions: { text: string; start: number; end: number }[],
): string {
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${FONT},64,&H00FFFFFF,&H00FFFFFF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,7,0,2,60,60,230,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const lines = captions.map(
    (c) =>
      `Dialogue: 0,${assTime(c.start)},${assTime(Math.max(c.start + 0.3, c.end))},Cap,,0,0,0,,${c.text.toUpperCase().replace(/\n/g, " ")}`,
  );
  return head + lines.join("\n") + "\n";
}

/* ------------------------------------------------------------------- main */

async function main() {
  const jobFile = process.argv[2];
  if (!jobFile) throw new Error("usage: edit.ts job.json");
  const job = JSON.parse(readFileSync(jobFile, "utf8")) as Job;
  const out = resolve(job.outDir);
  mkdirSync(out, { recursive: true });
  const name = job.name ?? basename(job.recording).replace(/\.[^.]+$/, "");
  const colour = job.thumbnail.colour ?? "#FF7A1A";

  const src = resolve(job.recording);
  const srcDuration = duration(src);
  const words = await transcribe(job);
  const plan = planEdit(words, srcDuration);
  const segments = keptSegments(plan.cuts, srcDuration);
  const total = segments.reduce((n, s) => n + (s.end - s.start), 0);
  console.error(
    `kept ${total.toFixed(1)}s of ${srcDuration.toFixed(1)}s, ${plan.captions.length} captions`,
  );

  // Cards for the top half, one PNG each.
  const visuals = (
    job.visuals.length
      ? job.visuals
      : [{ start: 0, end: total, kind: "phrase", text: "" } as Visual]
  ).map((v, i, all) => ({
    ...v,
    end: all[i + 1] ? all[i + 1].start : Math.max(v.end, total),
  }));
  const cardFiles: string[] = [];
  for (let i = 0; i < visuals.length; i++) {
    const f = join(out, `card-${i}.png`);
    await screenshot(cardHtml(visuals[i], colour), f, W, HALF);
    cardFiles.push(f);
  }

  // The cover.
  const cover = join(out, `${name}-cover.png`);
  await screenshot(coverHtml(job.thumbnail), cover, W, H);

  // Captions.
  const ass = join(out, "captions.ass");
  writeFileSync(ass, assFile(plan.captions));

  // The video: keep the segments, stack the face into the bottom half, lay
  // the cards over the top half by time, then burn the captions.
  const keep = segments
    .map(
      (s, i) =>
        `[0:v]trim=${s.start}:${s.end},setpts=PTS-STARTPTS[v${i}];[0:a]atrim=${s.start}:${s.end},asetpts=PTS-STARTPTS[a${i}]`,
    )
    .join(";");
  const concatIn = segments.map((_, i) => `[v${i}][a${i}]`).join("");
  const faceChain = `[vcat]scale=${W}:-2,crop=${W}:${HALF}:0:(ih-${HALF})/2[face];color=c=#0E0F14:s=${W}x${H}:d=${total.toFixed(2)}[bg];[bg][face]overlay=0:${HALF}[base0]`;
  const overlays = cardFiles
    .map((_, i) => {
      const v = visuals[i];
      return `[base${i}][${i + 1}:v]overlay=0:0:enable='between(t,${v.start.toFixed(2)},${v.end.toFixed(2)})'[base${i + 1}]`;
    })
    .join(";");
  const filter = `${keep};${concatIn}concat=n=${segments.length}:v=1:a=1[vcat][acat];${faceChain};${overlays};[base${cardFiles.length}]subtitles='${ass.replace(/'/g, "\\'")}'[vout]`;

  const outFile = join(out, `${name}-edited.mp4`);
  // Each card is a still looped for exactly the edit's length; without the
  // limit the loop never ends and neither does the encode.
  const len = total.toFixed(2);
  const args = [
    "-y",
    "-i",
    src,
    ...cardFiles.flatMap((f) => ["-loop", "1", "-t", len, "-i", f]),
    "-filter_complex",
    filter,
    "-map",
    "[vout]",
    "-map",
    "[acat]",
    "-t",
    len,
    "-r",
    "30",
    "-c:v",
    "libx264",
    "-preset",
    "medium",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "160k",
    outFile,
  ];
  sh("ffmpeg", args);
  console.log(
    JSON.stringify(
      { video: outFile, cover, kept: total, captions: plan.captions.length },
      null,
      2,
    ),
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
