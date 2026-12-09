-- A movie of bitmaps for the bitmap tests: one of each depth, an empty one,
-- and 32-bit ones with and without the alpha they use. Alpha images give
-- their palette indexes as alpha, and index 0 of grayscale is white.
on generate
  -- Each depth, its left half filled in one colour and its right in another:
  depths = [1, 2, 4, 8, 16, 32]
  repeat with depth in depths
    img = image(8, 8, depth)
    fill(img, rect(0, 0, 4, 8), rgb(0, 0, 0))
    fill(img, rect(4, 0, 8, 8), rgb(170, 170, 170))
    m = new(#bitmap)
    m.name = "depth " & depth
    m.image = img
  end repeat
  -- 8-bit bitmaps in Director's grayscale and System Mac palettes:
  gray = image(8, 8, 8, #grayscale)
  fill(gray, gray.rect, rgb(100, 100, 100))
  m = new(#bitmap)
  m.name = "grayscale"
  m.image = gray
  mac = image(8, 8, 8, #systemMac)
  fill(mac, mac.rect, rgb(255, 0, 0))
  m = new(#bitmap)
  m.name = "system mac"
  m.image = mac
  -- Filled at runtime:
  m = new(#bitmap)
  m.name = "empty"
  -- 35 wide, odd, opaque but for its fifth row, half transparent at the left:
  img = image(35, 10, 32)
  fill(img, img.rect, rgb(0, 128, 255))
  alpha = image(35, 10, 8, #grayscale)
  fill(alpha, alpha.rect, rgb(0, 0, 0))
  fill(alpha, rect(0, 4, 10, 5), rgb(128, 128, 128))
  img.setAlpha(alpha)
  m = new(#bitmap)
  m.name = "mask"
  m.image = img
  m.useAlpha = TRUE
  -- All transparent in its alpha, which it doesn't use:
  img = image(4, 4, 32)
  fill(img, img.rect, rgb(124, 194, 233))
  alpha = image(4, 4, 8, #grayscale)
  fill(alpha, alpha.rect, rgb(255, 255, 255))
  img.setAlpha(alpha)
  m = new(#bitmap)
  m.name = "unused alpha"
  m.image = img
  m.useAlpha = FALSE
end
