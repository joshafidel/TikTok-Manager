import type { EditPlan, Thumbnail, Visual } from "@/db/schema";
import { keptSegments } from "./plan";

/**
 * Builds the provider's edit document from an EditPlan. Pure and free of any
 * network or server-only imports, so it can be unit tested directly — this is
 * where the timeline maths would go wrong silently.
 *
 * The layout: his face fills the bottom half of the frame, a visual fills the
 * top half and changes with what he is saying, and the captions sit over him
 * so they read as he speaks.
 */
const WIDTH = 1080;
const HEIGHT = 1920;
const HALF = HEIGHT / 2;

function esc(text: string): string {
  return text.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
  );
}

/** Captions styled the way short-form captions actually read: big, centred, heavy stroke. */
function captionHtml(text: string): string {
  return `<p data-html-type="text">${esc(text)}</p>`;
}

const CAPTION_CSS = `
p {
  color: #ffffff;
  font-family: "Montserrat ExtraBold";
  font-size: 62px;
  line-height: 76px;
  text-align: center;
  text-transform: uppercase;
  -webkit-text-stroke: 8px #000000;
  paint-order: stroke fill;
}`.trim();

/** The top half: a dark card the visual sits on. */
const CARD_HTML = `<div data-html-type="text"></div>`;
const CARD_CSS = `div { width: ${WIDTH}px; height: ${HALF}px; background: #0E0F14; }`;

function statCss(size: number): string {
  return `
p { color: #ffffff; font-family: "Montserrat ExtraBold"; font-size: ${size}px; line-height: ${Math.round(size * 1.1)}px; text-align: center; }
span { display: block; color: #B9BCC8; font-family: "Montserrat SemiBold"; font-size: 44px; line-height: 56px; margin-top: 18px; }`.trim();
}

/** Google serves a clean square icon for any site; no key, no account. */
export function logoUrl(domain: string): string {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=256`;
}

type Clip = Record<string, unknown>;

function textClip(
  text: string,
  sub: string | undefined,
  size: number,
  start: number,
  length: number,
  offsetY: number,
): Clip {
  return {
    asset: {
      type: "html",
      html: `<p data-html-type="text">${esc(text)}${sub ? `<span>${esc(sub)}</span>` : ""}</p>`,
      css: statCss(size),
      width: 960,
      height: 520,
    },
    start: round(start),
    length: round(length),
    position: "top",
    offset: { y: offsetY },
  };
}

function visualClips(visuals: Visual[]): { art: Clip[]; logos: Clip[] } {
  const art: Clip[] = [];
  const logos: Clip[] = [];

  for (const v of visuals) {
    const length = Math.max(0.3, v.end - v.start);
    if (v.kind === "logo" && v.domain) {
      logos.push({
        asset: { type: "image", src: logoUrl(v.domain) },
        start: round(v.start),
        length: round(length),
        fit: "contain",
        scale: 0.3,
        position: "top",
        offset: { y: -0.11 },
      });
      art.push(textClip(v.text, v.sub, 64, v.start, length, -0.33));
    } else if (v.kind === "stat") {
      if (v.domain) {
        logos.push({
          asset: { type: "image", src: logoUrl(v.domain) },
          start: round(v.start),
          length: round(length),
          fit: "contain",
          scale: 0.12,
          position: "top",
          offset: { y: -0.04 },
        });
      }
      art.push(textClip(v.text, v.sub, 150, v.start, length, -0.2));
    } else {
      art.push(textClip(v.text, v.sub, 84, v.start, length, -0.18));
    }
  }
  return { art, logos };
}

/** Builds the provider's edit document from our plan. */
export function buildEdit(sourceUrl: string, plan: EditPlan) {
  const segments = keptSegments(plan.cuts, plan.sourceDuration);
  const total = segments.reduce((n, s) => n + (s.end - s.start), 0);

  // The recording fills the frame and is pushed down by a quarter, so the
  // middle of the shot — his face — lands in the middle of the bottom half.
  const videoClips: Clip[] = segments.map((s) => ({
    asset: { type: "video", src: sourceUrl, trim: round(s.start), volume: 1 },
    start: round(s.outStart),
    length: round(s.end - s.start),
    fit: "cover",
    offset: { y: -0.25 },
  }));

  const captionClips: Clip[] = plan.captions.map((c) => ({
    asset: {
      type: "html",
      html: captionHtml(c.text),
      css: CAPTION_CSS,
      width: 900,
      height: 320,
    },
    start: round(c.start),
    length: round(Math.max(0.3, c.end - c.start)),
    position: "bottom",
    offset: { y: 0.12 },
  }));

  const visuals = plan.visuals?.length
    ? plan.visuals
    : [{ start: 0, end: total, kind: "phrase" as const, text: "" }];
  const { art, logos } = visualClips(visuals.filter((v) => v.text || v.domain));

  const card: Clip[] = [
    {
      asset: {
        type: "html",
        html: CARD_HTML,
        css: CARD_CSS,
        width: WIDTH,
        height: HALF,
      },
      start: 0,
      length: round(Math.max(0.3, total)),
      position: "top",
    },
  ];

  return {
    timeline: {
      background: "#000000",
      // Later tracks render underneath, so what must be on top comes first.
      tracks: [
        { clips: captionClips },
        { clips: logos },
        { clips: art },
        { clips: card },
        { clips: videoClips },
      ],
    },
    output: { format: "mp4", size: { width: WIDTH, height: HEIGHT }, fps: 30 },
  };
}

/**
 * The cover image: the company's icon, the title, and a subtitle when one is
 * needed. Rendered by the same provider as a single frame.
 */
export function buildThumbnail(t: Thumbnail) {
  const clips: Clip[] = [];

  clips.push({
    asset: {
      type: "html",
      html: `<p data-html-type="text">${esc(t.title)}${t.subtitle ? `<span>${esc(t.subtitle)}</span>` : ""}</p>`,
      css: `
p { color: #ffffff; font-family: "Montserrat ExtraBold"; font-size: 118px; line-height: 128px; text-align: center; text-transform: uppercase; -webkit-text-stroke: 6px #000000; paint-order: stroke fill; }
span { display: block; color: #FFD166; font-family: "Montserrat SemiBold"; font-size: 60px; line-height: 72px; margin-top: 26px; text-transform: none; -webkit-text-stroke: 0; }`.trim(),
      width: 980,
      height: 700,
    },
    start: 0,
    length: 1,
    position: "center",
    offset: { y: -0.12 },
  });

  if (t.domain) {
    clips.push({
      asset: { type: "image", src: logoUrl(t.domain) },
      start: 0,
      length: 1,
      fit: "contain",
      scale: 0.42,
      position: "center",
      offset: { y: 0.2 },
    });
  }

  const bg: Clip = {
    asset: {
      type: "html",
      html: `<div data-html-type="text"></div>`,
      css: `div { width: ${WIDTH}px; height: ${HEIGHT}px; background: #0E0F14; }`,
      width: WIDTH,
      height: HEIGHT,
    },
    start: 0,
    length: 1,
  };

  return {
    timeline: { background: "#0E0F14", tracks: [{ clips }, { clips: [bg] }] },
    output: { format: "png", size: { width: WIDTH, height: HEIGHT } },
  };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
