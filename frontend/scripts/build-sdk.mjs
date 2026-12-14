// Framework and Core remain in the ignored SDK tree, outside distributable frontend assets.
import { build } from 'esbuild'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

const sdk = resolve('../.local/sdk')
if (
  existsSync(sdk + '/Framework/src/live2dcubismframework.ts') &&
  existsSync(sdk + '/Core/live2dcubismcore.min.js')
) {
  await build({
    stdin: {
      contents: [
        "export {CubismFramework} from './live2dcubismframework'",
        "export {CubismUserModel} from './model/cubismusermodel'",
        "export {CubismMatrix44} from './math/cubismmatrix44'",
        "export {CubismModelSettingJson} from './cubismmodelsettingjson'",
        "export {CubismMotion} from './motion/cubismmotion'",
      ].join('\n'),
      loader: 'ts',
      resolveDir: sdk + '/Framework/src',
    },
    format: 'iife',
    globalName: 'AcrybitCubism',
    target: 'es2022',
    bundle: true,
    outfile: sdk + '/runtime.js',
    legalComments: 'inline',
  })
} else {
  console.log('未安装官方 SDK，使用本机立绘或程序化测试角色。')
}
