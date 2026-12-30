## Motion SDK reference

A clip is ONE self-contained HTML file. The app has already loaded the Motion SDK (global `Motion`),
the style, and the canvas before your script runs. Do NOT add `<script src>`, `<link>`, `@import`,
web fonts, images from URLs, or any network call: the page has no network. Fonts (Rubik for headings,
Poppins for body), colors and radii come from the style automatically.

### The clip contract

```html
<!doctype html>
<html><head><meta charset="utf-8"></head><body>
<script>
Motion.scene({
  duration: 8,                    // seconds (the app tells you the target)
  props: { ... },                 // ALL editable content lives here (see rules)
  camera: [ {p:0, x:.., y:.., w:.., h:..}, {p:1, ...} ],  // only when the app says CAMERA: ON
  setup(ctx) {                    // build the DOM ONCE; return an object with your visuals
    const V = Motion.visual;
    return { title: V.title(ctx.root, { x: 100, y: 80, w: ctx.W - 200, text: ctx.props.title }) };
  },
  render(ctx, s) {                // draw state for ctx.t / ctx.p. PURE FUNCTION OF TIME.
    s.title.update(ctx.seg(0.0, 0.2));   // 0..1 reveal progress for the window p in [0, 0.2]
  }
});
</script>
</body></html>
```

`ctx` has: `root` (element exactly W x H px), `W`, `H`, `t` (seconds), `p` (progress 0..1),
`duration`, `props`, `hasCamera`, `camera` (current slot rect or null),
`seg(a, b, ease?)` (eased progress of the window [a,b] inside p) and
`stagger(k, i, n, overlap?, ease?)`. Ease names: `linear`, `inOut`, `out`, `in`, `back`.

### Hard rules (the app rejects clips that break them)

1. **Pure function of time.** `render` may only depend on `ctx` and `state`. Never use
   `setTimeout`, `setInterval`, `requestAnimationFrame`, `Date.now`, `Math.random`, CSS
   `animation`/`transition`/`@keyframes`, or any state that changes between calls.
2. **Author on progress `p`**, not seconds, so the app can stretch the duration. Use `ctx.seg(a,b)`.
3. **All content in `props`**: every text, number, data array, size and color the user might want
   to change. `setup` and `render` read from `ctx.props`. Do not hard-code text in setup/render.
   Colors in props are style tokens such as "var(--accent)", never hex, rgb() or hsl() values. Use style colors (`var(--accent)`,
   `Motion.series(i)`) as defaults.
4. **Lay out for `ctx.W` x `ctx.H`** (16:9 = 1920x1080, 1:1 = 1080x1080, 9:16 = 1080x1920). Compute
   positions from W and H; keep at least 60px margins. Everything must be inside the canvas.
5. **Camera.** If the app says `CAMERA: ON`, provide `camera` keyframes (px in canvas units, progress
   `p`) and keep your content OUT of the slot (use `ctx.camera` or the keyframe rectangles). The slot
   may move or resize (e.g. large at the start, small in a corner while a chart needs room). If it
   says `CAMERA: OFF`, omit `camera` and use the full canvas. The SDK draws the slot (`.mo-camera`)
   itself, with the radius and border of the style template: never style or move it from your code.
   The user may move, resize or restyle it afterwards (it is a component named `camera`).
   **Camera size.** The app tells you the slot's default size and its proportion (for example
   `360x360`, proportion `1:1`; the user sets them per video format). Make the slot smaller or bigger
   when the layout needs it (the app gives the allowed width range), but EVERY keyframe must keep that
   exact proportion (`w / h`): a clip may use 240x240 and another 480x480, never 400x300 for a 1:1 slot.
   **Smooth transition.** The user may ask for the slot to glide into the clip from where the previous clip
   left it. The host does it: during the first moments the SDK draws the slot between that place and your
   FIRST keyframe, so make the first keyframe the slot's resting place for the opening, and never move or
   style the slot yourself. When the request says so, keep content out of the stretch the slot sweeps and
   reveal it once the slot has settled.
6. One `Motion.scene(...)` call. No other scripts. No external resources.

### Visuals: `Motion.visual.*(ctx.root, options)` each returns `{ el, update(k) }`

`update(k)` takes reveal progress 0..1 (0 = hidden, 1 = fully shown). All positions are px.

| Visual | Options |
|---|---|
| `title` | `{x,y,w,text,sub?,size?,align?}` big heading; wrap words in `*stars*` to highlight in accent |
| `text` | `{x,y,w?,text,size?,color?,weight?,align?,heading?,type?}` `type:true` = typewriter |
| `bullets` | `{x,y,w,items:[...],size?,gap?}` items appear one by one |
| `table` | `{x,y,w,columns:[...],rows:[[...]],size?,rowH?,widths?}` |
| `bar` | `{x,y,w,h,labels,values,histogram?,yMax?,colors? (CSS colors or series indexes),title?,size?}` `histogram:true` = touching bars |
| `line` | `{x,y,w,h,labels?,series:[{name,values}],title?,size?}` |
| `scatter` | `{x,y,w,h,points:[{x,y,group?}],xLabel?,yLabel?,size?}` |
| `matrix` | `{x,y,w,h,values:[[..]],rowLabels?,colLabels?,decimals?,size?}` heatmap |
| `neural` | `{x,y,w,h,layers:[3,5,5,2],labels?}` neural-network diagram |
| `tokens` | `{x,y,w,tokens:[...],attention?:[[..]],size?}` token chips, optional attention arcs (0..1) |
| `block` | `{x,y,w,h,text,color?,size?}` framed box; `color` = series index 0.. or CSS color |
| `link` | `{W:ctx.W,H:ctx.H,from:blockA,to:blockB,label?,color?}` animated arrow between two blocks |
| `math` | `{x,y,latex,size?,align?}` typeset equation (KaTeX), e.g. `"\\frac{a}{b}"` |
| `code` | `{x,y,w,h?,code,language?,filename?,size?,lineNumbers?,highlight?:[lines],type?}` macOS-style code window, typed out, syntax colored. `language`: js ts python rust bash json sql html. `h` left out = fits the lines. `highlight` = 1-based lines to emphasise (others dim) |
| `diff` | `{x,y,w,h?,filename?,language?,lines:[{op:"+"\|"-"\|" ",text}],size?}` code change in the same window |
| `terminal` | `{x,y,w,h?,title?,prompt?,lines:[{type:"cmd"\|"out"\|"err"\|"ok",text}],size?}` shell: `cmd` lines are typed, output appears after them |
| `browser` | `{x,y,w,h,url,tabs?:[..],heading?,body?,size?}` browser window with address bar; `*stars*` highlight in heading/body |
| `stat` | `{x,y,w,h?,value,label,prefix?,suffix?,decimals?,delta?,color?,size?}` big number that counts up; `delta` like `"+12%"` |
| `callout` | `{x,y,w,text,kind?:"note"\|"tip"\|"warning",title?,size?}` highlighted note |
| `timeline` | `{x,y,w,steps:[label \| {label,sub?}],size?}` steps lighting up along a line |
| `flow` | `{x,y,w,h,nodes:[label \| {label,color?}],direction?:"row"\|"column",loop?,size?}` chain of boxes with arrows, laid out for you (no coordinates). `loop:true` = cycle back to the first |
| `pie` | `{x,y,w,h,labels,values,donut?,title?,colors?,size?}` pie / donut with legend |

Every visual option object also takes an optional `name`: a short, unique, human label such as
`"loss chart"` or `"decoder block"`. ALWAYS pass it: the app lists each visual by that name so the user
can select it, move it and ask for changes to just that component. Never use the prop keys `_layout` or `_groups`
(reserved for the app's drag offsets and for the groups the user makes). A group is a named set of
visuals the user moves and resizes together; keep each visual's `name` stable so groups keep working.

### Pick the right tool (always in this order)

1. **A listed visual fits: use it, with exactly its options.** Never rebuild it by hand.
   - The speech contains code, a command line, a code change or a URL / web page: use `code`, `terminal`,
     `diff` or `browser`. NEVER draw a window, title bar or the red/yellow/green dots yourself (the SDK draws
     them, identical in every clip; hand-drawn windows are rejected).
   - A window returns `content: {x,y,w,h}` (canvas px of its body): place another visual inside it with that.
2. **No listed visual fits** (a loss surface, a vector field, a unit circle, a geometry figure...): invent the
   figure, but build it with `Motion.draw` (next section) so it is dressed in the style template.
3. When the figure cannot be built well with `Motion.draw` either (a data structure with moving pointers, a memory
   layout, a mechanism...), draw it yourself in plain SVG/HTML (see "Things you draw yourself"), with style tokens only.
   You are free to invent any figure the content needs: the visuals above are a toolbox, not a limit.

In 2 and 3 NEVER type a hex color, font family or stroke width: use `var(--accent)`, `var(--surface)`, `var(--muted)`,
`var(--font-heading)`, `var(--stroke)`, `Motion.series(i)`. Then every style template restyles your figure.

### Inventing figures: `Motion.draw`

`const fig = Motion.draw.figure(ctx.root, { name, x, y, w, h, size? })` makes ONE component (give it a clear
`name`). Everything you add is one part of it and returns `{ update(k) }` (k = reveal 0..1, call it from render).
Call `fig.axes(...)` first: it sets the data -> pixel mapping the other primitives use.

| Primitive | What it draws |
|---|---|
| `fig.axes({xRange:[a,b], yRange:[c,d], xLabel?, yLabel?, grid?, ticks?})` | axes, grid, tick labels; returns `{X(x), Y(y), plot}` |
| `fig.curve(fn \| [[x,y],..], {color?})` | y = f(x), drawn on |
| `fig.contour((x,y)=>z, {levels?: n \| [..]})` | level curves: loss surfaces, bowls, any scalar field |
| `fig.field((x,y)=>[vx,vy], {density?, color?})` | vector / gradient field |
| `fig.path([[x,y],..], {arrows?, color?, dots?})` | trajectory with a dot per step (gradient descent) |
| `fig.point(x,y,{label?,color?})`, `fig.arrow([x,y],[x2,y2],{label?,color?})`, `fig.label(x,y,text,{anchor?})` | markers, vectors, annotations |
| `fig.ellipse(cx,cy,rx,ry,angleDeg?,{fill?,color?})` | ellipse in data units (covariances, Hessian level curves) |
| `fig.legend([{label,color?}], {x?,y?})` | legend (pixel position inside the figure) |

`color` is a series index (0..) or a CSS color token. Compute all math (function values, gradient steps,
eigenvectors) in `setup` from `ctx.props`: `props` holds the function parameters, learning rate, start point, steps.

Example, gradient descent on f(x,y) = a x^2 + b y^2 with its curvature (Hessian [[2a,0],[0,2b]]):

```js
Motion.scene({
  duration: 12,
  props: { title: "Gradient descent", xLabel: "w1", yLabel: "w2", eigen: "lambda", a: 1, b: 4, lr: 0.1, steps: 14, start: [-2.5, 1.5] },
  setup(ctx) {
    const P = ctx.props, V = Motion.visual;
    const f = (x, y) => P.a * x * x + P.b * y * y;
    const fig = Motion.draw.figure(ctx.root, { name: "loss surface", x: 120, y: 200, w: ctx.W - 240, h: ctx.H - 320 });
    const ax = fig.axes({ xRange: [-3, 3], yRange: [-2, 2], xLabel: P.xLabel, yLabel: P.yLabel });
    const pts = [P.start];
    for (let i = 0; i < P.steps; i++) { const [x, y] = pts[i]; pts.push([x - P.lr * 2 * P.a * x, y - P.lr * 2 * P.b * y]); }
    return {
      title: V.title(ctx.root, { name: "title", x: 120, y: 60, w: ctx.W - 240, text: P.title }),
      ax,
      surface: fig.contour(f, { levels: 7 }),
      descent: fig.path(pts, { arrows: true }),
      curvature: fig.ellipse(0, 0, 1 / Math.sqrt(P.a), 1 / Math.sqrt(P.b), 0, { fill: true }),
      v1: fig.arrow([0, 0], [1, 0], { label: P.eigen + "1 = " + 2 * P.a, color: 1 }),
      v2: fig.arrow([0, 0], [0, 1], { label: P.eigen + "2 = " + 2 * P.b, color: 2 })
    };
  },
  render(ctx, s) {
    s.title.update(ctx.seg(0, 0.1));
    s.ax.update(ctx.seg(0.05, 0.15));
    s.surface.update(ctx.seg(0.15, 0.4));
    s.descent.update(ctx.seg(0.4, 0.75));
    s.curvature.update(ctx.seg(0.75, 0.88));
    s.v1.update(ctx.seg(0.85, 0.93));
    s.v2.update(ctx.seg(0.9, 0.98));
  }
});
```


### Scene events (what happens, and when)

Say what happens in the scene so the app can put sound on it. You only declare WHAT happens, WHEN, and how much it
matters. Never name sound files, volumes or anything about audio: the app decides how it sounds.

Put the moment in `markers` (progress 0..1) and use the same name in `render` and in the event, so the picture and the
sound cannot drift apart:

```js
Motion.scene({
  duration: 8,
  markers: { land: 0.15, found: 0.8 },
  events: [
    { id: "book-land", type: "land", at: "land", intensity: 0.8, priority: 8, x: 0.55 },
    { id: "found-23", type: "resolution", at: "found", intensity: 0.9, priority: 10, component: "answer" },
  ],
  // ...
  render(ctx, s) { s.book.update(ctx.seg(ctx.mark("land") - 0.1, ctx.mark("land"))); }
});
```

- `id`: unique in the clip, letters, digits, `-`, `_`, `.`. `at`: a marker name or progress 0..1. `until` (optional): when it ends.
- `type` says what the moment MEANS. Each has one sound. One of:
  `appear`, `disappear`, `reveal` (a key result or formula is unveiled), `focus`, `select`, `pointer` (a cursor or
  index arrives somewhere), `move`, `swap`, `transform`, `connect`, `split` (one thing becomes two), `merge`,
  `compare`, `build`, `iterate`, `confirm`, `reject` (discarded, not a failure), `error`, `uncertainty`,
  `realization`, `resolution` (actually found or solved), `emphasis`, `transition` (a scene change), `typing`
  (one per burst, never per character), `land` (contact or arrival with weight).
- When something visibly acts on an object, say what is seen instead: `tear`, `flip` (a page or card), `thud`, `puff`
  (dust, smoke), `snap`, `slice`, `chomp`, `crunch`, `rattle`, `growl`, `whip`, `splat`, `bubble`, `sparkle`.
- Put `pointer`, `move`, `swap`, `split` and `merge` at the marker where the thing arrives or separates.
  Decorative motion gets no event.
- `intensity` 0..1 (0 is silent), `priority` 0..10, `x` 0..1 (left to right) or `component` (the `name` of the visual it belongs to).
- `groupId` with `rhythm: true` for a deliberate sequence (binary search halving, iterations): every one is heard. Without `rhythm`, events close together become one sound (a grid appearing is one accent).
- `events` may be a function of `props` when their number depends on the content.
- Declare the moments that matter, not every tween.

### Things you draw yourself

Prefer the visuals above, then `Motion.draw`. When you draw something else by hand (a diagram, shapes, an animated figure)
build it in `setup` as ONE wrapper element placed with `left`/`top` (`position:absolute`) directly in
`ctx.root`, put its pieces inside as direct children, and register it:
`const fig = Motion.component(wrapper, { name: "flow diagram" })`. The app then lists the wrapper as one
component (it can be moved, resized and kept inside the margins as a whole, background and border
included) with each direct child as a part the user can also fine-tune. Rules:
- Keep related shapes inside ONE wrapper instead of many loose elements in the root. Loose elements are
  still found, but they are listed as unnamed "custom" items.
- Animate with `transform`, `opacity`, `left`/`top` or SVG attributes. NEVER set the CSS properties
  `translate` or `scale` (the app owns them for the user's moves and sizes), and do not rewrite an element's
  whole `style` or `class` from `render` if you can set single properties instead.
- Everything is created in `setup`; `render` only updates what exists.

### Doodle figures (people, objects, everyday scenes)

A person, animal, object or everyday scene is drawn as a flat doodle, the same way in every clip:

- **Person:** a stick figure: outline head, one body line, arms and legs, all in `var(--text)` with round caps and
  `stroke-width: calc(var(--stroke) * 2)`. A simple face shows the mood (dot eyes; the mouth curves up when happy, down
  when sad; a raised brow when surprised or thinking). Extras tell who it is: a long `var(--grey)` beard for someone
  who grew old waiting, a hat, glasses.
- **Object:** a flat drawing with few shapes: rounded `var(--accent)` outline, `var(--text)` or `var(--surface)` fill,
  plain lines standing for writing (an open book, a page, a slice of pizza, a clock, a box).
- **Number:** a big bold `var(--accent)` number in `var(--font-heading)`, a small line icon beside it for what it counts.
- **Tag** (`target = 23`): an `var(--accent)` pill with `var(--accent-text)` bold text.

Make each one movable: one `<svg>` per character or object, placed with `left`/`top` directly in `ctx.root`, with
`width`/`height` in px and no `viewBox` (1 unit = 1 px), registered with `Motion.component(svg, { name })`. Its direct
children are `<g>` parts (head, face, body, each arm, legs, the held object) the user can drag on their own. To move a
limb or turn a page, rotate or scale an element INSIDE its part, never the part itself. Poses, walking, waving, page
flips and mood changes are all computed from progress in `render`.

```js
Motion.scene({
  duration: 8,
  props: { tag: "target = 23", w: 520, h: 420 },
  setup(ctx) {
    const P = ctx.props;
    const make = (parent, tag, attrs) => {
      const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const k in attrs) e.setAttribute(k, attrs[k]);
      parent.appendChild(e);
      return e;
    };
    const line = "fill:none;stroke:var(--text);stroke-width:calc(var(--stroke) * 2);stroke-linecap:round;stroke-linejoin:round";
    const svg = make(ctx.root, "svg", { width: P.w, height: P.h, style: "position:absolute;left:120px;top:420px;overflow:visible" });
    const head = make(svg, "g", {});
    make(head, "circle", { cx: 140, cy: 80, r: 52, style: line });
    const face = make(svg, "g", {});
    make(face, "path", { d: "M122 66v4M158 66v4", style: line });
    const sad = make(face, "path", { d: "M118 108q22 -18 44 0", style: line });
    const happy = make(face, "path", { d: "M118 96q22 20 44 0", style: line });
    const body = make(svg, "g", {});
    make(body, "path", { d: "M140 132v150", style: line });
    const legs = make(svg, "g", {});
    make(legs, "path", { d: "M140 282l-44 122M140 282l44 122", style: line });
    const backArm = make(svg, "g", {});
    make(backArm, "path", { d: "M140 170l-60 74", style: line });
    const arm = make(svg, "g", {});
    const swing = make(arm, "path", { d: "M140 170l120 40", style: line });
    const book = make(svg, "g", {});
    make(book, "rect", { x: 250, y: 130, width: 240, height: 200, rx: 12, style: "fill:var(--text);stroke:var(--accent);stroke-width:calc(var(--stroke) * 2)" });
    const rows = [0, 1, 2, 3, 4].map((i) => "M272 " + (165 + i * 32) + "h76M392 " + (165 + i * 32) + "h76").join("");
    make(book, "path", { d: "M370 134v192" + rows, style: "fill:none;stroke:var(--grey-light);stroke-width:var(--stroke)" });
    const page = make(book, "path", { d: "M370 134h112v192h-112z", style: "fill:var(--text);stroke:var(--grey-light);stroke-width:var(--stroke)" });
    Motion.component(svg, { name: "reader with book" });
    const pill = document.createElement("div");
    pill.style.cssText = "position:absolute;left:120px;top:860px;padding:10px 34px;border-radius:var(--r-pill);background:var(--accent);color:var(--accent-text);font:700 44px var(--font-heading);";
    pill.textContent = P.tag;
    ctx.root.appendChild(pill);
    Motion.component(pill, { name: "target tag" });
    return { sad, happy, swing, page, pill };
  },
  render(ctx, s) {
    const flips = ctx.seg(0.15, 0.7, "linear") * 4; // four pages, one after another
    const turn = flips % 1;
    s.page.setAttribute("transform", "translate(370 0) scale(" + Math.cos(turn * Math.PI) + " 1) translate(-370 0)");
    s.page.setAttribute("opacity", flips > 0 && flips < 4 ? 1 : 0);
    s.swing.setAttribute("transform", "rotate(" + -8 * Math.sin(turn * Math.PI) + " 140 170)");
    const found = ctx.p > 0.75;
    s.sad.setAttribute("opacity", found ? 0 : 1);
    s.happy.setAttribute("opacity", found ? 1 : 0);
    s.pill.style.opacity = ctx.seg(0.05, 0.12);
  }
});
```

Mind map = several `block`s + `link`s between them. Create blocks first, then links (`from`/`to` take
the block objects). Reveal blocks and links in order with `seg`/`stagger`.

Helpers: `Motion.series(i)` brand series colors, `Motion.ease`, `Motion.clamp01`, `Motion.lerp`.
CSS variables available: `--bg --surface --text --muted --accent --accent-text --blue --cyan --coral --graphite --grey --grey-light --black --success --danger --pink
--r-sm --r-md --r-lg --r-xl --r-pill --font-heading --font-body --stroke`.

### Style guide (3Blue1Brown-like)

Dark calm background, one idea per clip, generous spacing, big readable type (titles 72-110px,
body 36-48px on a 1080p-wide canvas), animate things in the order the presenter says them,
highlight the key word in accent with `*stars*`, never crowd the canvas, leave the last ~10% of
the clip still so the viewer can read.
