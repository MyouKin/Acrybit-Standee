/// <reference lib="webworker" />
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'
import { orientedCanvas, visionOptions } from './vision'
const scope = self as unknown as DedicatedWorkerGlobalScope
let tracker: FaceLandmarker
const orient = orientedCanvas()
scope.onmessage = async event => {
  const { image, t, angle, mirror, flip } = event.data
  try {
    if (!image) {
      const files = await FilesetResolver.forVisionTasks(new URL('../wasm', location.href).href, true)
      tracker = await FaceLandmarker.createFromOptions(files, {
        baseOptions: visionOptions('face_landmarker.task', event.data.model),
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      })
      scope.postMessage({ ready: true })
      return
    }
    const canvas = orient(image, { angle, mirror, flip })
    const { width: w, height: h } = canvas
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
