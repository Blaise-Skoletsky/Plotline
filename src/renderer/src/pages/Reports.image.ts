const scale = 2, pad = 32, headWidth = 640
const colorOf = (color: string) => color.startsWith('var(') ? getComputedStyle(document.documentElement).getPropertyValue(color.slice(4, -1)).trim() : color

/** The chart on screen as a PNG, in the current theme, with everything needed to read it away from the app. */
export async function chartImage(svg: SVGSVGElement, { title, value, lines, legend }: { title: string; value: string; lines: string[]; legend: { name: string; color: string }[] }): Promise<Uint8Array> {
  const box = svg.getBoundingClientRect(), family = getComputedStyle(document.body).fontFamily
  const width = Math.max(headWidth, Math.ceil(box.width)) + pad * 2
  const canvas = document.createElement('canvas'), pen = canvas.getContext('2d')
  if (!pen) throw new Error('This computer could not draw the picture.')
  const font = (size: number, weight = 400) => `${weight} ${size}px ${family}`

  pen.font = font(13)
  const wrapped = lines.flatMap((line) => {
    const rows = ['']
    for (const word of line.split(' ')) {
      const longer = `${rows.at(-1)} ${word}`.trim()
      if (pen.measureText(longer).width > width - pad * 2 && rows.at(-1)) rows.push(word); else rows[rows.length - 1] = longer
    }
    return rows
  })
  let x = pad, row = 0
  const key = legend.map((item) => {
    const wide = pen.measureText(item.name).width + 16
    if (x > pad && x + wide > width - pad) { x = pad; row++ }
    const spot = { ...item, x, row }
    x += wide + 18
    return spot
  })
  const keyTop = pad + 74 + wrapped.length * 19, chartTop = keyTop + (legend.length ? (row + 1) * 21 + 10 : 0)
  canvas.width = width * scale
  canvas.height = (chartTop + Math.ceil(box.height) + pad) * scale

  pen.scale(scale, scale)
  pen.fillStyle = colorOf('var(--surface)')
  pen.fillRect(0, 0, width, canvas.height)
  const write = (text: string, left: number, base: number, style: string, color: string) => { pen.font = style; pen.fillStyle = colorOf(color); pen.fillText(text, left, base) }
  write(title, pad, pad + 14, font(14), 'var(--ink-2)')
  write(value, pad, pad + 52, font(36, 620), 'var(--ink)')
  wrapped.forEach((line, i) => write(line, pad, pad + 78 + i * 19, font(13), 'var(--ink-2)'))
  for (const item of key) {
    pen.fillStyle = colorOf(item.color)
    pen.beginPath(); pen.roundRect(item.x, keyTop + item.row * 21 + 3, 10, 10, 3); pen.fill()
    write(item.name, item.x + 16, keyTop + item.row * 21 + 12, font(13), 'var(--ink-2)')
  }

  const place = new DOMMatrix([scale, 0, 0, scale, pad * scale, chartTop * scale])
  for (const node of svg.querySelectorAll<SVGGraphicsElement>('path, line, rect, text')) {
    const style = getComputedStyle(node), number = (name: string) => Number(node.getAttribute(name) ?? 0)
    let opacity = 1
    for (let at: Element | null = node; at && at !== svg; at = at.parentElement) opacity *= Number(getComputedStyle(at).opacity)
    pen.setTransform(place.multiply(node.getCTM() ?? new DOMMatrix()))
    pen.globalAlpha = opacity
    pen.lineWidth = parseFloat(style.strokeWidth)
    pen.strokeStyle = style.stroke
    pen.lineJoin = 'round'
    const outlined = style.stroke !== 'none' && pen.lineWidth > 0
    if (node.tagName === 'text') {
      const runs = [...node.childNodes].map((child) => {
        const own = child instanceof Element ? getComputedStyle(child) : style
        pen.font = `${own.fontWeight} ${own.fontSize} ${family}`
        return { text: child.textContent ?? '', font: pen.font, fill: own.fill, wide: pen.measureText(child.textContent ?? '').width }
      })
      const whole = runs.reduce((sum, run) => sum + run.wide, 0)
      let left = number('x') - (style.textAnchor === 'end' ? whole : style.textAnchor === 'middle' ? whole / 2 : 0)
      for (const run of runs) {
        pen.font = run.font
        pen.fillStyle = run.fill
        if (outlined) pen.strokeText(run.text, left, number('y'))
        pen.fillText(run.text, left, number('y'))
        left += run.wide
      }
      continue
    }
    const shape = new Path2D(node.tagName === 'path' ? node.getAttribute('d') ?? '' : undefined)
    if (node.tagName === 'line') { shape.moveTo(number('x1'), number('y1')); shape.lineTo(number('x2'), number('y2')) }
    if (node.tagName === 'rect') shape.roundRect(number('x'), number('y'), number('width'), number('height'), number('rx'))
    if (style.fill !== 'none' && node.tagName !== 'line') { pen.fillStyle = style.fill; pen.fill(shape) }
    if (outlined) pen.stroke(shape)
  }
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
  if (!blob) throw new Error('This computer could not make the picture.')
  return new Uint8Array(await blob.arrayBuffer())
}
