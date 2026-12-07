// Affine matrices as Flash and the canvas give them, [a, b, c, d, e, f],
// which place x, y at a * x + c * y + e, b * x + d * y + f:

export function multiplyMatrices(
  [a1, b1, c1, d1, e1, f1],
  [a2, b2, c2, d2, e2, f2]
) {
  return [
    a1 * a2 + c1 * b2,
    b1 * a2 + d1 * b2,
    a1 * c2 + c1 * d2,
    b1 * c2 + d1 * d2,
    a1 * e2 + c1 * f2 + e1,
    b1 * e2 + d1 * f2 + f1
  ]
}

export function invertPoint([a, b, c, d, e, f], x, y) {
  const determinant = a * d - b * c
  const dx = x - e
  const dy = y - f
  return [
    (d * dx - c * dy) / determinant,
    (a * dy - b * dx) / determinant
  ]
}

// The rect around a rect's corners, as a matrix places them:
export function transformRect(matrix = [1, 0, 0, 1, 0, 0], rect) {
  if (rect) {
    const [a, b, c, d, e, f] = matrix
    const [left, top, right, bottom] = rect
    const corners = [
      [left, top],
      [right, top],
      [left, bottom],
      [right, bottom]
    ].map(([x, y]) => [a * x + c * y + e, b * x + d * y + f])
    const xs = corners.map(([x]) => x)
    const ys = corners.map(([, y]) => y)
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  } else {
    return null
  }
}
