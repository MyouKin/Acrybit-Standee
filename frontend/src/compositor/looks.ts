export const looks = [
  { id: 'none', name: '原画', description: '保留立绘原本的色彩和透明度' },
  { id: 'film', name: '琥珀胶片', description: '褪青暗部、细颗粒与高光边缘的橙红光晕' },
  { id: 'chrome', name: '千禧棱镜', description: '冰蓝与珠粉的镀银反光，沿轮廓流动' },
  { id: 'pixel', name: '像素掌机', description: '低分辨率色块、有限色阶与有序抖动' },
  { id: 'crt', name: '霓虹显像管', description: '青紫荧光、细扫描线与轻微的红蓝分离' },
  { id: 'bloom', name: '月白柔光', description: '提取亮部，向发丝和衣缘扩散冷白色柔光' },
  { id: 'noir', name: '银盐鎏金', description: '高反差的冷银黑白，斜光掠过时显现金色' },
  { id: 'sunset', name: '落日窗影', description: '琥珀色斜阳穿过百叶窗，映出深蓝阴影' },
] as const

export type LookId = (typeof looks)[number]['id']
// These IDs are shared by P4LC, the panel's replies and the WebGL shader.
// Reordering the picker must never change the filter on either renderer.
export const lookCode: Record<LookId, number> = {
  none: 0,
  film: 1,
  chrome: 2,
  pixel: 3,
  crt: 4,
  bloom: 5,
  noir: 6,
  sunset: 7,
}
export const lookForCode = (code: number) => looks.find(item => lookCode[item.id] === code)
export interface Look {
  id: LookId
  strength: number
  motion: boolean
}
export const defaultLook = (): Look => ({ id: 'none', strength: 85, motion: true })
export function restoreLook(input: Record<string, unknown>): Look {
  const result = defaultLook()
  result.id = looks.find(l => l.id === input.id)?.id ?? result.id
  if (typeof input.strength === 'number' && Number.isFinite(input.strength))
    result.strength = Math.min(100, Math.max(0, Math.round(input.strength)))
  if (typeof input.motion === 'boolean') result.motion = input.motion
  return result
}
