/// <reference lib="webworker" />
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'
const scope = self as unknown as DedicatedWorkerGlobalScope
let tracker: FaceLandmarker
const canvas = new OffscreenCanvas(1, 1)
const ctx = canvas.getContext('2d')!
scope.onmessage = async event => {
  const { image, t, angle, mirror, flip } = event.data
  try {
    if (!image) {
      const files = await FilesetResolver.forVisionTasks(location.origin + '/wasm', true)
      tracker = await FaceLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: location.origin + '/api/sdk/face_landmarker.task', delegate: 'CPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      })
      scope.postMessage({ ready: true })
      return
    }
    const turned = angle % 180 !== 0
    const w = turned ? image.height : image.width,
      h = turned ? image.width : image.height
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    ctx.resetTransform()
    ctx.translate(w / 2, h / 2)
    ctx.scale(mirror ? -1 : 1, flip ? -1 : 1)
    ctx.rotate((angle * Math.PI) / 180)
    ctx.drawImage(image, -image.width / 2, -image.height / 2)
    const result = tracker.detectForVideo(canvas, t)
    const pts = result.faceLandmarks[0]
    if (!pts) {
      scope.postMessage({ present: false })
      return
    }
    const a = pts[468],
      b = pts[473],
      m = result.facialTransformationMatrixes[0]?.data
    const face = {
      present: true,
      x: (a.x + b.x) / 2,
      y: (a.y + b.y) / 2,
      span: Math.hypot(a.x - b.x, ((a.y - b.y) * h) / w),
      aspect: w / h,
      landmarks: pts.length,
      head: m
        ? [Math.atan2(m[8], m[10]), Math.asin(Math.max(-1, Math.min(1, -m[9]))), Math.atan2(m[1], m[5])]
        : [],
      expressions: Object.fromEntries(
        (result.faceBlendshapes[0]?.categories || []).map(c => [c.categoryName, c.score]),
      ),
    }
    scope.postMessage(face)
  } catch (error) {
    scope.postMessage({ error: String(error) })
  } finally {
    image?.close()
  }
}
