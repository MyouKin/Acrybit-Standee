// Browser-only entry for the local pose exporter. Keep IDs in solved_pose.h order.
import { api } from "../../frontend/src/network/api";
import type { Data, Details } from "../../frontend/src/network/types";
import { renderer } from "../../frontend/src/avatar/avatar";
import { neutral, poseValues, toNative } from "../../frontend/src/motion/pose";
import type { Frame } from "../../frontend/src/motion/controller";
import { galleryTuning, place } from "../../frontend/src/compositor/framing";

function poses(upperOnly: boolean) {
  const gaze = upperOnly ? 0.8 : 0.85;
  return [
    {},
    upperOnly
      ? { form: 1, smile: 0.7, left: 0.85, right: 0.85, brow: 0.13 }
      : { form: 1, smile: 0.86, left: 0.78, right: 0.78 },
    { left: 0, right: 0 },
    { left: 0.46, right: 0.46 },
    { mouth: 0.86 },
    { mouth: 0.37 },
    { form: 1, mouth: 0.65, smile: upperOnly ? 0.8 : 0.7 },
    { form: -1, brow: upperOnly ? 0 : -0.4 },
    { left: 0 },
    { right: 0 },
    { x: -gaze },
    { x: gaze },
    { y: gaze },
    { y: -gaze },
    { left: 0, right: 0, form: 1, smile: upperOnly ? 0.6 : 1 },
  ];
}

async function main() {
  const id = new URL(location.href).searchParams.get("id");
  const data = await api<Data>("state");
  const character = data.characters.find((c) => c.id === id);
  if (!character) throw Error("未安装此角色");
  if (character.kind === "live2d" && !data.sdk)
    throw Error("缺少已授权的 Cubism SDK");
  const { profile } = await api<Details>("characters/" + character.id);
  const avatar = renderer(character.kind);
  try {
    await avatar.load(character, profile);
    const upperOnly = !!character.upper_only;
    document.body.dataset.upperOnly = String(upperOnly);
    avatar.canvas.width = upperOnly ? 900 : 960;
    avatar.canvas.height = upperOnly ? 1500 : 1440;
    for (const [i, spec] of poses(upperOnly).entries()) {
      const pose = neutral();
      pose.eyes = {
        left_open: spec.left ?? 1,
        right_open: spec.right ?? 1,
        smile: spec.smile ?? 0,
      };
      pose.mouth = { open: spec.mouth ?? 0, form: spec.form ?? 0 };
      if (
        !upperOnly &&
        spec.form === 1 &&
        character.kind === "live2d" &&
        !spec.mouth
      )
        pose.mouth.open = 0.23;
      pose.brows.left = pose.brows.right = spec.brow ?? 0;
      pose.gaze = { x: spec.x ?? 0, y: spec.y ?? 0 };
      const frame: Frame = {
        values: new Map(),
        weights: new Map(),
        pose,
        physics: false,
      };
      const values = poseValues(pose);
      for (const p of avatar.capabilities.parameters) {
        const value = values[p.semantic];
        frame.values.set(
          p.id,
          p.writable && value != null ? toNative(p, value) : p.default,
        );
        frame.weights.set(p.id, 1);
      }
      // Wait for WebGL shaders to finish loading before capturing either view.
      const copy = document.createElement("canvas");
      copy.width = avatar.canvas.width;
      copy.height = avatar.canvas.height;
      const ctx = copy.getContext("2d", { willReadFrequently: true })!;
      for (let attempt = 0; ; ++attempt) {
        avatar.render(frame, 1 / 60, false);
        ctx.clearRect(0, 0, copy.width, copy.height);
        ctx.drawImage(avatar.canvas, 0, 0);
        if (
          i ||
          ctx
            .getImageData(0, 0, copy.width, copy.height)
            .data.some((v, k) => k % 4 === 3 && v > 90)
        )
          break;
        if (attempt >= 100) throw Error("模型渲染超时");
        await new Promise((done) => setTimeout(done, 30));
      }
      if (upperOnly) {
        // Keep the native proofing resolution until Lanczos downsampling.
        copy.id = "pose-0-" + i;
        document.body.appendChild(copy);
        continue;
      }
      for (const [view, framing] of (["full", "upper"] as const).entries()) {
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 480;
        canvas.id = "pose-" + view + "-" + i;
        const g = canvas.getContext("2d", { willReadFrequently: true })!;
        // Mao's broom pulls the model centre away from her face. Acry's ears
        // leave more room above the crown than the taller human figures.
        const { bounds: b } = place(
          320,
          480,
          framing,
          galleryTuning(character.id, framing, false),
          undefined,
          avatar.padding,
        );
        g.imageSmoothingQuality = "high";
        g.drawImage(copy, b.x, b.y, b.w, b.h);
        document.body.appendChild(canvas);
      }
    }
  } finally {
    avatar.dispose();
  }
  document.body.dataset.ready = "ok";
}

main().catch((error) => {
  document.body.textContent = String(error);
  document.body.dataset.ready = "error";
});
