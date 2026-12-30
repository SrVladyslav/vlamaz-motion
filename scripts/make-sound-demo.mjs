// Copies the sound design demo (a 22.9 s binary search clip) into projects/sound-demo, to open it in the app.
//   node scripts/make-sound-demo.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "projects", "sound-demo");
if (existsSync(join(dir, "project.json"))) {
  console.error(`${dir} already exists: delete it first to start over.`);
  process.exit(1);
}
const batch = "0001-demo";
const html = readFileSync(join(root, "app", "test", "fixtures", "sound-demo-clip.html"), "utf8");
mkdirSync(join(dir, "history", batch), { recursive: true });
mkdirSync(join(dir, "clips"), { recursive: true });
writeFileSync(join(dir, "history", batch, "c-demo.html"), html);
writeFileSync(join(dir, "history", batch, "c-demo.props.json"), "{}");
const project = {
  id: "sound-demo",
  name: "Sound demo",
  aspect: "16:9",
  fps: 60,
  styleId: "default_style",
  cameraEnabled: false,
  library: [],
  connectorId: null,
  model: null,
  nextBatch: 2,
  clips: [{ id: "c-demo", name: "Binary search", promptMode: "manual", prompt: "Sound design demo", durationSec: 22.9, autoDuration: false, cameraOn: false, layoutCamera: false, versions: [{ id: "v-demo", batch, createdAt: 0, note: "demo" }], current: 0, props: null }],
};
writeFileSync(join(dir, "project.json"), JSON.stringify(project, null, 2));
console.log(`Demo project written to ${dir}. Open "Sound demo" in the app and press Add Effects.`);
