/// <reference lib="webworker" />
import { FilesetResolver, HandLandmarker, PoseLandmarker } from '@mediapipe/tasks-vision'
import { orientedCanvas, visionOptions } from './vision'

const scope = self as unknown as DedicatedWorkerGlobalScope
// One detector per worker. MediaPipe's ES module loader installs a single-use factory.
let body: PoseLandmarker | undefined
let fingers: HandLandmarker | undefined
const orient = orientedCanvas()
scope.onmessage = async ({ data }) => {
  const { image, t, model } = data
  try {
    if (!image) {
      const files = await FilesetResolver.forVisionTasks(new URL('../wasm', location.href).href, true)
      if (data.fingers) {
        fingers = await HandLandmarker.createFromOptions(files, {
          baseOptions: visionOptions('hand_landmarker.task', model),
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.53,
          minTrackingConfidence: 0.55,
        })
      } else {
        body = await PoseLandmarker.createFromOptions(files, {
          baseOptions: visionOptions('pose_landmarker_lite.task', model),
          runningMode: 'VIDEO',
          numPoses: 1,
          minPoseDetectionConfidence: 0.55,
          minTrackingConfidence: 0.55,
        })
      }
      scope.postMessage({ ready: true })
      return
    }
    const frame = orient(image, data)
    if (fingers) {
      const result = fingers.detectForVideo(frame, t)
      const hands = result.worldLandmarks.map((points, i) => ({
        points,
        wrist: result.landmarks[i][0],
        side: result.handedness[i]?.[0]?.categoryName === 'Right' ? 'left' : 'right',
      }))
      scope.postMessage({ hands })
    } else if (body) {
      const result = body.detectForVideo(frame, t)
      scope.postMessage({ points: result.worldLandmarks[0], wrists: result.landmarks[0]?.slice(15, 17) })
    }
  } catch (error) {
    scope.postMessage({ error: String(error) })
  } finally {
    image?.close()
  }
}
