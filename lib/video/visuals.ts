import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import * as z from "zod/v4";
import type { Caption, Thumbnail, Visual } from "@/db/schema";

/**
 * Decides what the top half of the frame shows while he talks, and what the
 * cover image says. Works from the captions, which already sit on the output
 * timeline, so every visual lands exactly where the words it illustrates do.
 */
const MODEL = "claude-opus-5";

let cached: Anthropic | null = null;
function client(): Anthropic {
  cached ??= new Anthropic();
  return cached;
}

const Schema = z.object({
  visuals: z.array(
    z.object({
      fromCaption: z
        .number()
        .int()
        .describe("Index of the first caption this visual covers"),
      toCaption: z
        .number()
        .int()
        .describe("Index of the last caption this visual covers"),
      kind: z.enum(["logo", "stat", "phrase"]),
      text: z
        .string()
        .describe(
          "logo: the company name. stat: the number exactly as said, like '$17 billion' or '83%'. phrase: three to five words that sum up what is being said.",
        ),
      sub: z
        .string()
        .optional()
        .describe("One short line under it, if it helps. Usually blank."),
      domain: z
        .string()
        .optional()
        .describe(
          "For a logo, or a stat about one company: the company's main website, like 'openai.com'.",
        ),
    }),
  ),
  thumbnail: z.object({
    title: z
      .string()
      .describe(
        "The subject, two to five words, as it would appear on a cover. 'GPT-6.3 Astra', not a sentence.",
      ),
    subtitle: z
      .string()
      .optional()
      .describe(
        "Only when the title needs it to make sense. Under six words. Otherwise blank.",
      ),
    domain: z
      .string()
      .optional()
      .describe("The main company's website, like 'openai.com', for the icon."),
  }),
});

export async function planVisuals(opts: {
  captions: Caption[];
  transcript: string;
  title?: string | null;
}): Promise<{ visuals: Visual[]; thumbnail: Thumbnail }> {
  const { captions, transcript, title } = opts;
  if (!captions.length) {
    return {
      visuals: [],
      thumbnail: { title: title ?? "AI news", subtitle: undefined },
    };
  }

  const numbered = captions
    .map(
      (c, i) => `${i}. [${c.start.toFixed(1)}–${c.end.toFixed(1)}s] ${c.text}`,
    )
    .join("\n");

  const response = await client().messages.parse({
    model: MODEL,
    max_tokens: 6000,
    output_config: { effort: "medium", format: zodOutputFormat(Schema) },
    messages: [
      {
        role: "user",
        content: [
          `A TikTok is laid out with the host's face in the bottom half and a visual in the top half. Decide the visuals.`,
          ``,
          title ? `VIDEO TITLE: ${title}\n` : ``,
          `WHAT HE SAYS, AS CAPTIONS WITH TIMES:`,
          numbered,
          ``,
          `FULL TRANSCRIPT:`,
          transcript,
          ``,
          `Rules:`,
          `- Cover the whole video, start to finish, with 4 to 8 visuals in order, each spanning a run of captions. No gaps, no overlaps.`,
          `- Each visual changes when the subject changes. When he names a company, show its logo. When he says a number, show the number big. Otherwise show the phrase that sums up that stretch.`,
          `- The first visual, over the hook and the introduction, is the logo of the main company in the story, or the headline phrase if there is no company.`,
          `- Domains are the company's real main website only. If unsure, leave it blank rather than guess.`,
          `- The thumbnail title is the subject itself — the product, the model, the deal — not a sentence. Add a subtitle only if the title alone would not tell a stranger what the video is about.`,
        ].join("\n"),
      },
    ],
  });

  const out = response.parsed_output;
  if (!out) return { visuals: [], thumbnail: { title: title ?? "AI news" } };

  const visuals: Visual[] = [];
  for (const v of out.visuals) {
    const from =
      captions[Math.max(0, Math.min(captions.length - 1, v.fromCaption))];
    const to =
      captions[Math.max(0, Math.min(captions.length - 1, v.toCaption))];
    if (!from || !to || to.end <= from.start) continue;
    visuals.push({
      start: from.start,
      end: to.end,
      kind: v.kind,
      text: v.text,
      sub: v.sub || undefined,
      domain: cleanDomain(v.domain),
    });
  }

  // Close any gaps so the top half is never empty: each visual runs until the
  // next one starts, and the last one to the end of the video.
  visuals.sort((a, b) => a.start - b.start);
  const last = captions[captions.length - 1].end;
  for (let i = 0; i < visuals.length; i++) {
    const next = visuals[i + 1];
    visuals[i].end = next ? next.start : Math.max(visuals[i].end, last);
    if (i === 0) visuals[i].start = 0;
  }

  return {
    visuals,
    thumbnail: {
      title: out.thumbnail.title,
      subtitle: out.thumbnail.subtitle || undefined,
      domain: cleanDomain(out.thumbnail.domain),
    },
  };
}

function cleanDomain(d?: string): string | undefined {
  if (!d) return undefined;
  const m = d
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(m) ? m : undefined;
}

const CoverSchema = z.object({
  title: z
    .string()
    .describe("The subject, two to five words, as it would appear on a cover."),
  subtitle: z
    .string()
    .optional()
    .describe("Only when the title needs it. Under six words."),
  domain: z
    .string()
    .optional()
    .describe("The main company's website, like 'openai.com'."),
});

/** The cover for a story that has no recording yet: from its title and summary. */
export async function thumbnailForStory(opts: {
  title: string;
  premise?: string | null;
}): Promise<Thumbnail> {
  const response = await client().messages.parse({
    model: MODEL,
    max_tokens: 1000,
    output_config: { effort: "low", format: zodOutputFormat(CoverSchema) },
    messages: [
      {
        role: "user",
        content: [
          `Write the cover for a TikTok about this story.`,
          ``,
          `TITLE: ${opts.title}`,
          opts.premise ? `WHAT HAPPENED: ${opts.premise}` : ``,
          ``,
          `The cover title is the subject itself — the product, the model, the deal — in two to five words, not a sentence and without the date. Add a subtitle only if the title alone would not tell a stranger what the video is about. The domain is the main company's real website, or blank if unsure.`,
        ].join("\n"),
      },
    ],
  });
  const out = response.parsed_output;
  return {
    title: out?.title || opts.title.replace(/^[A-Z][a-z]{2} \d{1,2} — /, ""),
    subtitle: out?.subtitle || undefined,
    domain: cleanDomain(out?.domain),
  };
}
