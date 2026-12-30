//! The brand's own artwork (`style-templates/assets/`): loaded once from the backend, told to the models, and
//! injected into the clips that use it. With no assets nothing changes anywhere.

/** File name without extension -> SVG markup or a data URI. */
export type BrandAssets = Record<string, string>;

const MASCOT = "mascot";
let assets: BrandAssets = {};

export function setBrandAssets(next: BrandAssets) {
  assets = next ?? {};
}

const images = () => Object.keys(assets).filter((n) => n !== MASCOT).sort();

/** A director's "visual" that exists only while there is artwork for it. */
export const isBrandVisual = (name: string) => (name === "mascot" && MASCOT in assets) || (name === "image" && images().length > 0);

const quoted = (s: string) => JSON.stringify(s);

/** A picture moves as a whole; only a rigged SVG can wave a paw, talk or blink. */
const stillMascot = () => assets[MASCOT].startsWith("data:");
const STILL_CAT = "the brand's cat (white, sunglasses, bandana, one paw raised), shown as its real artwork";

/** Only the assets a clip refers to: by element for the mascot, by name anywhere in its code or props for a picture. */
export function assetsFor(html: string, props: unknown): BrandAssets | undefined {
  const text = `${html}\n${JSON.stringify(props ?? {})}`;
  const used = Object.keys(assets).filter((name) => (name === MASCOT && /visual\s*\.\s*mascot\b/.test(text)) || text.includes(quoted(name)) || text.includes(`'${name}'`));
  return used.length ? Object.fromEntries(used.map((n) => [n, assets[n]])) : undefined;
}

/** What a director or script planner is told. Empty without assets. */
export function brandPlannerRule(): string {
  const lines: string[] = [];
  if (MASCOT in assets && stillMascot()) {
    lines.push(
      `- "mascot" is one more "visual": ${STILL_CAT}. It only appears, bobs and sways. Use it where a character just needs to be there or react (a greeting, a punchline), and always when the user asks for the cat or mascot, as its own "mascot" step. Someone who has to do something (hold, read, walk, point, search) is a stick figure in a "custom" step. Never describe a hand-drawn cat for the living mascot; only a changed state of it (a skeleton) is "custom". Put "idle", "talk" or "wave" in "content".`,
    );
  } else if (MASCOT in assets) {
    lines.push(
      `- "mascot" is one more "visual": the brand's cat (white, sunglasses, bandana). It can wave, talk, blink (its glasses slide down) or point. It is the preferred character: use it whenever it fits (a greeting, a reaction, a punchline, a comparison or everyday scene, anywhere a person or an animal would be drawn), as its own "mascot" step, with the scene's objects in a "custom" step beside it. It never replaces the diagram, and steps that are only code or data do not need it. A change of the character itself (it grows a beard, turns into a skeleton) is beyond it: draw that character with "custom". Always use it when the user asks for the cat or mascot. Put the action in "content".`,
    );
  }
  if (images().length) {
    lines.push(`- "image" is one more "visual": one of the brand's own pictures, wherever one illustrates what is said. Put its name in "content": ${images().map(quoted).join(", ")}.`);
  }
  return lines.length ? `\n\nBRAND ARTWORK (in addition to the visuals listed above):\n${lines.join("\n")}` : "";
}

/** What the Script generator is told, for its animation directions. Empty without assets. */
export function brandScriptRule(): string {
  const lines: string[] = [];
  if (MASCOT in assets && stillMascot()) lines.push(`- The brand has a mascot, ${STILL_CAT}. Use it in "direction" where a character only appears or reacts; someone who has to do something is a stick figure.`);
  else if (MASCOT in assets) lines.push(`- The brand has a mascot, a cat (white, sunglasses, bandana) that can wave, talk, blink or point. Use it in "direction" whenever it fits, above all where a person or an animal would appear.`);
  if (images().length) lines.push(`- The brand's own pictures, for "direction" where one illustrates what is said: ${images().map(quoted).join(", ")}.`);
  return lines.length ? `\n\nBRAND ARTWORK:\n${lines.join("\n")}` : "";
}

/** What the clip writer is told. Empty without assets. */
export function brandClipReference(): string {
  const lines: string[] = [];
  if (MASCOT in assets && stillMascot()) {
    lines.push(
      `- \`Motion.visual.mascot(root, { name, x, y, w, action, flip })\`: ${STILL_CAT}. It is square (h = w). \`action\`: "idle" | "talk" | "wave" (the whole picture bobs or sways). In render call \`cat.update(reveal, ctx.t)\`: the second argument (seconds) is what moves it. Never draw the living cat yourself, and add it only when the animation script asks for it or a mascot is already in the clip.`,
    );
  } else if (MASCOT in assets) {
    lines.push(
      `- \`Motion.visual.mascot(root, { name, x, y, w, action, flip })\`: the brand's cat, about 0.86 as wide as it is tall (h = w * 1.16). \`action\`: "idle" | "wave" | "talk" | "blink" | "point". In render call \`cat.update(reveal, ctx.t)\`: the second argument (seconds) is what moves it. Never draw a cat or the mascot yourself, and add it only when the animation script asks for it or a mascot is already in the clip.`,
    );
  }
  if (images().length) {
    lines.push(`- \`Motion.visual.image(root, { name, x, y, w, asset })\`: a brand picture; \`asset\` is one of ${images().map(quoted).join(", ")}, written as a string literal. Call \`update(reveal)\`.`);
  }
  return lines.length ? `BRAND ARTWORK:\n${lines.join("\n")}` : "";
}
