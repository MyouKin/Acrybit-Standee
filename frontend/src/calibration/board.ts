export type Board = { cols: number; rows: number; mm: number }
export function printBoard({ cols, rows, mm }: Board) {
  if (
    !Number.isInteger(cols) ||
    !Number.isInteger(rows) ||
    cols < 3 ||
    rows < 3 ||
    cols > 16 ||
    rows > 16 ||
    !Number.isFinite(mm) ||
    mm < 0.1 ||
    mm > 500
  ) {
    throw new Error('请检查棋盘尺寸')
  }
  const width = cols + 2,
    height = rows + 2
  const blocks = []
  for (let y = 0; y <= rows; y++) {
    for (let x = 0; x <= cols; x++) {
      if ((x + y) % 2 === 0)
        blocks.push('<rect x="' + (x + 0.5) + '" y="' + (y + 0.5) + '" width="1" height="1"/>')
    }
  }
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      (width * mm).toFixed(2) +
      'mm" height="' +
      (height * mm).toFixed(2) +
      'mm" viewBox="0 0 ' +
      width +
      ' ' +
      height +
      '">',
    '<rect width="100%" height="100%" fill="white"/>',
    '<g fill="black" shape-rendering="crispEdges">',
    ...blocks,
    '</g></svg>',
  ].join('\n')
}

// The calibration source is always the undecorated rear input, never the composited stage.
export async function photograph(video: HTMLVideoElement) {
  if (!video.videoWidth || video.readyState < 2) throw new Error('请等候后摄或视频准备好')
  const width = video.videoWidth,
    height = video.videoHeight
  if (width * height > 16_000_000) throw new Error('请降低后摄分辨率后再标定')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    canvas.getContext('2d', { alpha: false })!.drawImage(video, 0, 0)
    const data = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => (b ? resolve(b) : reject(new Error('无法读取当前帧'))), 'image/jpeg', 0.95),
    )
    return new File([data], 'board.jpg', { type: 'image/jpeg' })
  } finally {
    canvas.width = canvas.height = 1
  }
}
