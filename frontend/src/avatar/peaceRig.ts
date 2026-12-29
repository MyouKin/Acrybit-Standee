// Fixed file names keep the private component set inside this character's model folder.
export async function loadPeaceRig(resource: (name: string) => string, padding: number) {
  const layout = await (await fetch(resource('peace/parts.json'))).json()
  const names = ['base', 'sleeve', 'hand', 'lash-r', 'lash-l', 'smile'] as const
  const parts = await Promise.all(
    names.map(async name => {
      const image = new Image()
      image.src = resource('peace/' + name + '.png')
      await image.decode()
      const box = layout[name]
      if (
        !Array.isArray(box) ||
        box.length !== 4 ||
        !box.every(Number.isInteger) ||
        box[0] < 0 ||
        box[1] < 0 ||
        box[2] > 1254 ||
        box[3] > 1254 ||
        image.naturalWidth !== box[2] - box[0] ||
        image.naturalHeight !== box[3] - box[1]
      )
        throw Error('比耶分件与布局不符')
      return { image, x: Number(box[0]), y: Number(box[1]) }
    }),
  )
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  function draw(index: number) {
    const { image, x, y } = parts[index]
    ctx.drawImage(image, x, y)
  }
  function pivot(x: number, y: number, angle: number) {
    ctx.translate(x, y)
    ctx.rotate(angle)
    ctx.translate(-x, -y)
  }
  return (width: number, height: number, elapsed: number) => {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      ctx.imageSmoothingQuality = 'high'
    }
    const t = elapsed / 1000
    let drop = Math.max(0, 1 - t / 0.5)
    drop = drop * drop * (3 - 2 * drop)
    const smile = 0.5 + 0.5 * Math.sin(t * 2.05)
    const scale = (height * (0.975 - 2 * padding)) / 1249
    ctx.resetTransform()
    ctx.clearRect(0, 0, width, height)
    ctx.translate(width / 2 - 619.5 * scale, height * (0.0125 + padding) - 5 * scale)
    ctx.scale(scale, scale)
    ctx.translate(3 * Math.sin(0.9 * t), 1.8 * Math.sin(t * 1.46))
    pivot(642, 835, 0.009 * Math.sin(1.6 * t))
    draw(0)
    ctx.save()
    ctx.translate(0, -3.2 * smile)
    draw(3)
    draw(4)
    ctx.restore()
    ctx.save()
    ctx.translate(650, 668 - 2.4 * smile)
    ctx.scale(1, 1 + 0.24 * smile)
    ctx.translate(-650, -668)
    draw(5)
    ctx.restore()
    ctx.translate(0, 328 * drop + 3.85 * Math.sin(t * 1.75))
    pivot(298, 1254, 0.025 * Math.sin(t * 2.75) - 0.07 * drop)
    draw(1)
    pivot(350, 1008, 0.062 * Math.sin(t * 2.75 - 0.4) + 0.021 * Math.sin(t * 5.5) - 0.027 * drop)
    draw(2)
    return canvas
  }
}
