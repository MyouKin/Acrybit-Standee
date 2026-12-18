# Acrybit Mini · 工业设计 02

**微雪调试原型**　直接打开 [prototype.html](prototype.html) 查看带电池的 ESP32-P4-WIFI6-Touch-LCD-3.5（33360）。可离线查看正面、背面和双 USB-C 底边。「实物 1:1」需要先对照直尺校准，换屏或改变浏览器缩放后重校。「原始像素」以 320 × 480 CSS 像素显示画面。本机有 `assets/panel.png` 时加载立绘，缺少时显示测试图。

按[微雪尺寸图](https://docs.waveshare.net/assets/images/ESP32-P4-WIFI6-Touch-LCD-3.5-board-size-943a8a0eb5313498d35fac41fb99ae78.webp)绘制竖屏外观。显示区按居中处理，镜头与接口位置按[产品照片](https://www.waveshare.net/shop/ESP32-P4-WIFI6-Touch-LCD-3.5.htm)近似，脚垫总厚待实测。页面展示静态画面，未测量屏幕实物色彩、帧率及镜头光心。下文的 Mini 为独立的 4.39″ 定制设计。

在项目根目录运行 `source scripts/env.sh && node model/src/check_prototype.mjs`，可用本机 Chrome 离线验证预览尺寸与模拟器配置、翻面、校准记录、手机布局和无图降级。检查依赖前端已有的 Playwright，不需要 Blender 或 GPU。

打开 [index.html](index.html) 查看七个预渲染视角、厚度预算和三维外观。点「查看 3D」后可旋转、缩放、切换正背面或隐藏底座。「底部」会自动移走底座。网页和模型均可离线打开，查看厂商链接需要联网。

[exploded.html](exploded.html) 可切换正背方向，选择九组部件对照厂商照片、图纸和建模假设。正向爆炸视图翻转了镜头和背盖，便于展示。背向视图按装配方向展开。

| 文件 | 内容 |
| --- | --- |
| [Acrybit-Mini.blend](Acrybit-Mini.blend) | 装配态，九组可编辑部件，单位 mm，含工作室灯光和打包纹理 |
| [Acrybit-Dock.blend](Acrybit-Dock.blend) | 独立底座，含插接、引线、缓冲托肩和转接板占位 |
| [Acrybit-Exploded.blend](Acrybit-Exploded.blend) | 展开态，已分组 |
| [Acrybit-Mini.glb](Acrybit-Mini.glb) 和 [Acrybit-Dock.glb](Acrybit-Dock.glb) | 外观交换模型，按 glTF 约定使用米，省略部分内部器件 |
| [Acrybit-Mini.png](Acrybit-Mini.png) 和 [renders/](renders/) | 总览、各个视角与标注图 |
| [archive/](archive/) | 旧版设计室和 10.95 mm 原型，仅用于回看 |

## 选型与界限

定位为无电池桌面立牌。机身底部可单独接线。座内公头竖直插入，固定线从后部水平引出，末端为 USB-C 公头。展示线长已缩短。未设计数据、快充、充电管理或电池。换成底座背部可拔母座时，需要重新设计电源角色、CC 检测和电流控制。

| 厚度预算 | 玻璃 + 光学胶 | 屏体 | 内腔 | 背盖 | 布局 |
| --- | --- | --- | --- | --- | --- |
| 10.95 mm | 0.70 + 0.15 | 0.75 | 8.55 | 0.80 | 上一版，下部叠放 |
| 7.80 mm | 0.70 + 0.15 | 0.75 | 5.50 | 0.70 | 本次模型，上下两板和侧边软排线 |
| 7.20 mm | 0.55 + 0.15 | 0.75 | 5.15 | 0.60 | 预算推演，需减薄外壳并重排电路 |

厚度沿机身前表面向后计量。0 至 1.60 mm 为盖板、光学胶和裸屏。1.60 至 7.10 mm 的内腔按分区使用。上板避开后摄及屏幕折返，下板用 0.80 mm 板厚和沉板式母座。屏幕排线高出背面的部分计在内腔里。中部 [OV5647 尺寸图](https://www.waveshare.net/photo/accBoard/RPi-FPC-Camera-B/RPi-FPC-Camera-B-details-size.jpg) 给出 4.52 ± 0.20 mm，按最大值算前后合计剩余 0.78 mm。镜头支架、粘胶、光窗、光路和跌落挠曲共享该余量。当前模型以两段反向圆弧表现相机软排线颈部，曲率半径约 4.10 mm，插入长度约 3.37 mm。实际接座深度和允许折弯半径待确认。

[机身母座](https://gct.co/files/drawings/usb4500.pdf) 和 [底座公头](https://gct.co/files/drawings/usb4151.pdf) 参考 GCT 轮廓。机身 USB-C 横向居中，轴线距前表面 4.78 mm。公头露出托面 6.60 mm。概念模型里，插头顶端距尾堵只有 0.08 mm。正式开模前应先用实际母座和公头做插接样块，确定止口、承托面、导向间隙、插拔力及偏载。导向软垫按轻微压缩示意。外部插线与座内出线转向都已建模，底座配重、线长和电路未定。

本版为工业设计与空间评估。板上走线、接触簧片、螺柱、模组高度和光学涂层均有简化。未完成制造图、整机干涉与公差分析、高速电气、光学、射频、散热和稳定性验证。后续优先确认底座限位、屏幕连接方案和 [15 针上接点相机座](https://www.te.com/en/product-1-84953-5.html)。

## 本机重建

素材、厂商参考图、归档和带私人贴图的输出由本目录的忽略规则保护。本机已有 assets/panel.png、assets/silk.png 和 assets/ref 下的参考图。仓库不分发这些文件。生成器与桌面应用互相独立，不触发推理服务。

在项目根目录运行，示例使用本机已安装 bpy 4.3 的独立环境。渲染使用 CPU 和三个线程。仅需导出模型时将 VIEWS 设为 save。已存在的同名生成文件会被覆盖。

```sh
source scripts/env.sh
npm --prefix model/src/viewer ci --ignore-scripts --no-audit --no-fund
npm --prefix model/src/viewer run build
cd model
mkdir -p tmp renders
export CUDA_VISIBLE_DEVICES="" OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=3
export BPY=../.local/exploded/.bl/bin/python
W=1428 SPP=10 VIEWS=save,duo,free,back,side,bottom,dock,front,rear "$BPY" src/stand.py
W=860 SPP=6 VIEWS=part1,part2,part3,part4,part5,part6,part7,part8,part9 "$BPY" src/stand.py
"$BPY" src/check_models.py
node src/build.mjs
node src/check.mjs
node src/plate.mjs
```

check_models.py 验证三个 Blender 场景、纹理、GLB 计量单位，以及插头轴线、露高、尾堵间距和外壳名义厚度。check.mjs 用离线 Chromium 与软件 WebGL 检查可交互页面，同时生成正反两张带标注的爆炸图。
