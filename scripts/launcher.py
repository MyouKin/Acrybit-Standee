"""Create one portable-to-this-checkout launcher. No desktop or shell settings changed."""

import stat
from pathlib import Path

root = Path(__file__).resolve().parents[1]
folder = str(root)
if any(c in folder for c in ("\n", "\r", "\0")):
    raise SystemExit("目录名含换行符，请使用普通目录名")
script = str(root / "start.sh").replace("%", "%%")
for c in ("\\", '"', "\x60", "$"):
    script = script.replace(c, "\\" + c)
script = script.replace("\\", "\\\\")
icon = str(root / "frontend/public/mark.svg").replace("\\", "\\\\")
dest = root / "Acrybit.desktop"
dest.write_text(f"""[Desktop Entry]
Version=1.0
Type=Application
Name=Acrybit
Comment=アクリビット · 数字亚克力立牌
Exec="{script}"
Icon={icon}
Terminal=false
Categories=Utility;
StartupNotify=true
""")
dest.chmod(stat.S_IRWXU)
print(dest)
