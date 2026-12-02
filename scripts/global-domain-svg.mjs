// PlantUML ya sitúa las clases y traza las asociaciones. En nodos con muchas
// conexiones puede superponer dos multiplicidades. Despejar solo los rótulos,
// siguiendo la tangente del MISMO conector; no dibujar nodos ni enlaces nuevos.
export function readableEnds(svg) {
  const attr = (tag, key) => Number(tag.match(new RegExp(' ' + key + '="([^"]+)"'))?.[1])
  const box = (x, y, w, h) => ({ x, y, w, h })
  const busy = []
  const labels = []
  const bounds = tag => box(attr(tag, 'x') - 2, attr(tag, 'y') - attr(tag, 'font-size'),
    attr(tag, 'textLength') + 4, attr(tag, 'font-size') + 4)
  const available = r => busy.every(b => r.x >= b.x+b.w || r.x+r.w <= b.x || r.y >= b.y+b.h || r.y+r.h <= b.y)
  for (const [, tag] of svg.matchAll(/<g id="elem_[^"]+">\s*(<rect\b[^>]*>)/g)) {
    busy.push(box(attr(tag,'x'), attr(tag,'y'), attr(tag,'width'), attr(tag,'height')))
  }
  const withoutEnds = svg.replace(/<g id="link_[^"]+">[\s\S]*?<\/g>/g, link => {
    const curve = link.match(/<path\b[^>]* d="([^"]+)"/)?.[1]
    return link.replace(/<text\b[^>]*>(?:1|0\.\.1|0\.\.\*|1\.\.\*)<\/text>/g, tag => {
      labels.push({ tag, pts: curve?.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [] })
      return ''
    })
  })
  for (const [tag] of withoutEnds.matchAll(/<text\b[^>]*>/g)) busy.push(bounds(tag))
  // Reservar primero todos los extremos que ya caben, para no desplazarlos en cascada.
  const fixed = [], crowded = []
  for (const label of labels) {
    const b = bounds(label.tag)
    if (available(b)) { fixed.push(label.tag); busy.push(b) } else crowded.push(label)
  }
  for (const {tag, pts} of crowded) {
    const b = bounds(tag), cx = b.x+b.w/2, cy = b.y+b.h/2
    const [sx,sy,x1,y1] = pts, [x2,y2,ex,ey] = pts.slice(-4)
    const start = Math.hypot(cx-sx,cy-sy) < Math.hypot(cx-ex,cy-ey)
    const dx = start ? x1-sx : x2-ex, dy = start ? y1-sy : y2-ey
    const mag = Math.hypot(dx,dy) || 1, ux = dx/mag || 0, uy = dy/mag || 0
    let placed = tag
    search: for (const step of [0, 8, 16, 24, 36, 48, 64]) for (const side of [0, 7, -7, 13, -13]) {
      const mx = Math.round(step*ux-side*uy), my = Math.round(step*uy+side*ux)
      const next = box(b.x+mx,b.y+my,b.w,b.h)
      if (!available(next)) continue
      placed = tag.replace('<text ', `<text transform="translate(${mx} ${my})" `)
      busy.push(next)
      break search
    }
    fixed.push(placed)
  }
  return withoutEnds.replace('</svg>', '<g style="paint-order:stroke;stroke:white;stroke-width:3px;stroke-linejoin:round">' + fixed.join('') + '</g></svg>')
}
