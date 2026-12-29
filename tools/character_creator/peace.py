"""Refine the See-through separation of the 1254px MyouKin peace portrait."""

import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter


def build(portrait, layers, dest):
    source = Image.open(portrait).convert("RGBA")
    if source.size != (1254, 1254):
        raise ValueError("Expected the 1254px upper-body peace illustration")
    dest.mkdir(parents=True, exist_ok=True)
    size = source.size

    def layer(name):
        return Image.open(layers / f"{name}.png").convert("RGBA").resize(size, Image.Resampling.LANCZOS)

    # The separator groups the exposed upper arm with the lifted forearm.
    # Keep the shoulder fixed and extend its fabric under the wrist.
    arm = layer("handwear")
    moving = Image.new("L", size)
    ImageDraw.Draw(moving).polygon(
        [
            (240, 675),
            (470, 675),
            (470, 1254),
            (191, 1254),
            (222, 1183),
            (234, 1153),
            (241, 1139),
            (243, 1096),
            (253, 1082),
            (266, 1072),
            (286, 994),
            (291, 989),
            (306, 984),
            (315, 984),
            (293, 943),
            (284, 917),
        ],
        255,
    )
    ma = np.array(arm.getchannel(3))
    ma[ma < 36] = 0
    ma = np.where(np.asarray(moving) > 0, ma, 0).astype("uint8")
    mask = Image.fromarray(ma)
    # Restore source linework inside the matting edge. Keep unmixed RGB at the contour.
    arm = Image.composite(source, arm, mask.filter(ImageFilter.MinFilter(5)))
    arm.putalpha(mask)
    under = Image.new("RGBA", size)
    for n in ["back hair", "topwear", "front hair"]:
        under.alpha_composite(layer(n))
    # Keep the inferred front hair behind the lifted sleeve.
    area = mask.filter(ImageFilter.MaxFilter(5)).point(lambda a: 255 if a > 72 else 0)
    ImageDraw.Draw(area).polygon(
        [
            (293, 913),
            (320, 956),
            (361, 1031),
            (321, 1253),
            (210, 1253),
            (223, 1117),
            (229, 1023),
            (245, 971),
            (261, 938),
        ],
        255,
    )
    base = Image.composite(under, source, area)
    # Preserve the ink on the original cuff. Rotate the hand about the centre of its opening.
    yy, xx = np.indices(ma.shape)
    seam = 1019 + 0.19 * (xx - 348) - 0.0027 * (xx - 348) ** 2
    wrist = np.clip((seam - yy + 1.5) / 3, 0, 1)
    hand = arm.copy()
    skin = (xx > 309 + (1007 - yy) * 0.2) & (xx < 391 + (1024 - yy) * 0.2)
    hand.putalpha(Image.fromarray(np.uint8(ma * wrist * ((yy < 984) | skin))))
    sleeve = arm.copy()
    overlap = np.maximum(np.clip(yy - seam + 5, 0, 1), (yy >= 984) & ~skin)
    overlap[(xx > 380) & (yy < 997)] = 0
    sleeve.putalpha(Image.fromarray(np.uint8(ma * overlap)))
    parts = {"sleeve": sleeve, "hand": hand}
    # Separate the two lash lines and lip from the glasses. The frames stay fixed.
    masks = [
        (
            "lash-r",
            "eyelash",
            [
                (431, 562),
                (453, 555),
                (480, 526),
                (564, 519),
                (585, 551),
                (578, 565),
                (534, 555),
                (495, 562),
                (445, 591),
                (432, 583),
            ],
        ),
        (
            "lash-l",
            "eyelash",
            [
                (674, 544),
                (704, 500),
                (751, 487),
                (796, 490),
                (822, 510),
                (820, 547),
                (774, 532),
                (737, 532),
                (683, 552),
            ],
        ),
        ("smile", "mouth", [(611, 661), (686, 650), (687, 678), (620, 689)]),
    ]
    remove = np.zeros(ma.shape, np.uint8)
    rgb = np.array(source)[:, :, :3].copy()
    for name, channel, points in masks:
        roi = np.zeros(ma.shape, np.uint8)
        cv2.fillPoly(roi, [np.array(points)], 255)
        predicted = np.array(layer(channel).getchannel(3))
        dark = rgb[:, :, 1] < (222 if name == "smile" else 210)
        # The mouth predictor includes a solid quadrilateral of surrounding skin.
        # Only carry actual lip strokes with the moving smile.
        ink = (roi > 0) & (dark if name == "smile" else dark | (predicted > 128))
        m = cv2.dilate(np.uint8(ink) * 255, np.ones((5, 5), np.uint8))
        if name == "lash-r":
            m[(xx < 433) | (yy < 522) | (yy > 583) | ((yy > 581 - (xx - 450) * 0.50) & (xx < 483))] = 0
        if name == "lash-l":
            m[(xx > 820) | ((xx > 811) & (yy < 512)) | (yy > 548) | ((yy > 536) & (xx > 777))] = 0
        remove |= m
        piece = source.copy()
        piece.putalpha(Image.fromarray(m).filter(ImageFilter.GaussianBlur(1.15)))
        parts[name] = piece
    base.paste(
        Image.fromarray(cv2.inpaint(rgb, remove, 5, cv2.INPAINT_TELEA)), (0, 0), Image.fromarray(remove)
    )
    layout = {}
    for name, im in {"base": base, **parts}.items():
        box = (0, 0, *size) if name == "base" else im.getbbox()
        if not box:
            raise ValueError(f"Empty peace layer {name}")
        layout[name] = list(box)
        im.crop(box).save(dest / f"{name}.png")
    (dest / "parts.json").write_text(json.dumps(layout, indent=2) + "\n")
    print(layout)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ("portrait", "layers", "dest"):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    build(args.portrait, args.layers, args.dest)
