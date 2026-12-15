# 离线三维查看器

从项目根目录执行。构建使用前端锁文件安装的 esbuild，首次构建时需有 frontend/node_modules。

```sh
source scripts/env.sh
npm --prefix model/src/viewer ci --no-audit --no-fund --ignore-scripts
npm --prefix model/src/viewer run build
```

生成的 `dist/viewer.js` 可直接内联在 HTML 中。Three.js、GLTFLoader 与 OrbitControls 的 MIT 许可证已随脚本打包。

```js
const closeViewer = await window.openAcrybit3d(container, rawGlbBase64)
// 在关闭弹窗时调用
closeViewer()
```

从空白且已经可见的容器启动。模型须为 Y 轴向上、Z 正方向朝前的自包含 GLB，底座组名以 `08 Dock` 开头。若缺少 WebGL 2、模型无效或加载失败，Promise 会被拒绝，调用方可切换至静态图。查看器仅在参数变化时重绘。
