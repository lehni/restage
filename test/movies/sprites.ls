-- One frame of sprites as the sprites tests draw them: arrows flipped and
-- turned around their registration point at 0, 0, a 1-bit logo in red and
-- skewed, a frame, a text sprite stretched in vain, a fixed field with a
-- border, margin and shadow, a checkbox and a stretched bitmap. On a red
-- backdrop, bitmaps with ink 36 and ink 8, greys coloured by their sprites,
-- and a handle with its registration point centred. Channel 9 stays empty:
-- lines that Lingo makes draw nothing in Director 8.5.
on generate
  backdrop = new(#shape)
  backdrop.name = "backdrop"
  backdrop.shapeType = #rect
  backdrop.filled = TRUE
  backdrop.pattern = 1
  -- An arrow pointing right, with its registration point in its corner:
  img = image(25, 18, 32)
  fill(img, img.rect, rgb(255, 255, 255))
  fill(img, rect(0, 6, 15, 12), rgb(0, 0, 0))
  fill(img, rect(15, 0, 25, 18), rgb(0, 0, 255))
  arrow = new(#bitmap)
  arrow.name = "arrow"
  arrow.image = img
  arrow.regPoint = point(0, 0)
  img = image(40, 20, 1)
  fill(img, rect(4, 4, 36, 16), rgb(0, 0, 0))
  logo = new(#bitmap)
  logo.name = "logo"
  logo.image = img
  outline = new(#shape)
  outline.name = "frame"
  outline.shapeType = #rect
  outline.filled = FALSE
  outline.lineSize = 1
  caption = new(#text)
  caption.name = "label"
  caption.font = "Arial"
  caption.fontSize = 12
  caption.text = "label"
  caption.width = 60
  box = new(#field)
  box.name = "box"
  box.font = "Arial"
  box.fontSize = 9
  box.text = "box"
  box.rect = rect(0, 0, 71, 13)
  box.boxType = #fixed
  box.border = 1
  box.margin = 2
  box.boxDropShadow = 2
  check = new(#button)
  check.name = "rotate"
  check.buttonType = #checkBox
  check.text = "rotate"
  check.alignment = "left"
  img = image(29, 32, 32)
  fill(img, img.rect, rgb(255, 255, 255))
  fill(img, rect(0, 0, 29, 1), rgb(0, 0, 0))
  fill(img, rect(0, 31, 29, 32), rgb(0, 0, 0))
  can = new(#bitmap)
  can.name = "can"
  can.image = img
  -- White with a black square, keyed out with ink 36:
  img = image(32, 32, 32)
  fill(img, img.rect, rgb(255, 255, 255))
  fill(img, rect(8, 8, 24, 24), rgb(0, 0, 0))
  help = new(#bitmap)
  help.name = "help"
  help.image = img
  -- Greys of 8 bits, as their sprites colour them:
  img = image(32, 8, 8, #grayscale)
  fill(img, rect(0, 0, 8, 8), rgb(0, 0, 0))
  fill(img, rect(8, 0, 16, 8), rgb(80, 80, 80))
  fill(img, rect(16, 0, 24, 8), rgb(175, 175, 175))
  fill(img, rect(24, 0, 32, 8), rgb(255, 255, 255))
  greys = new(#bitmap)
  greys.name = "greys"
  greys.image = img
  -- Grey with a black stroke, keyed out by its back colour:
  img = image(32, 8, 32)
  fill(img, img.rect, rgb(240, 240, 240))
  fill(img, rect(8, 2, 24, 6), rgb(0, 0, 0))
  brush = new(#bitmap)
  brush.name = "brush"
  brush.image = img
  img = image(21, 11, 32)
  fill(img, img.rect, rgb(0, 0, 255))
  handle = new(#bitmap)
  handle.name = "handle"
  handle.image = img
  handle.regPoint = point(0, 0)
  handle.centerRegPoint = TRUE
  -- A Flash movie of 20 x 10 stretched to its rect, and one that shows as
  -- much of it as its rect without scaling, around its point (5, 5):
  stretched = new(#flash)
  importFileInto stretched, the moviePath & "rectangle.swf"
  stretched.name = "stretched"
  centered = new(#flash)
  importFileInto centered, the moviePath & "rectangle.swf"
  centered.name = "centered"
  centered.scaleMode = #noScale
  centered.originMode = #point
  centered.originPoint = point(5, 5)
  beginRecording
  place(1, backdrop, point(160, 0))
  sprite(1).width = 160
  sprite(1).height = 240
  sprite(1).color = rgb(255, 0, 0)
  place(2, arrow, point(10, 10))
  place(3, arrow, point(40, 40))
  sprite(3).flipV = TRUE
  place(4, arrow, point(70, 40))
  sprite(4).rotation = -90
  place(5, arrow, point(100, 40))
  sprite(5).rotation = -90
  sprite(5).flipV = TRUE
  place(6, logo, point(30, 70))
  sprite(6).color = rgb(255, 0, 0)
  place(7, logo, point(100, 70))
  sprite(7).skew = 30
  place(8, outline, point(10, 95))
  sprite(8).width = 120
  sprite(8).height = 30
  sprite(8).lineSize = 1
  place(10, caption, point(10, 138))
  sprite(10).width = 5
  sprite(10).height = 5
  place(11, box, point(10, 158))
  place(12, check, point(10, 182))
  place(13, can, point(290, 200))
  sprite(13).width = 36
  sprite(13).height = 40
  place(14, help, point(190, 30))
  sprite(14).ink = 36
  place(15, logo, point(260, 30))
  sprite(15).ink = 8
  place(16, greys, point(190, 70))
  sprite(16).ink = 8
  sprite(16).color = rgb(255, 0, 0)
  sprite(16).bgColor = rgb(200, 200, 200)
  place(17, greys, point(190, 90))
  sprite(17).ink = 8
  sprite(17).color = rgb(0, 0, 0)
  sprite(17).bgColor = rgb(200, 200, 200)
  place(18, brush, point(190, 110))
  sprite(18).ink = 36
  sprite(18).bgColor = rgb(240, 240, 240)
  place(19, handle, point(260, 110))
  place(20, stretched, point(40, 220))
  place(21, centered, point(100, 220))
  updateFrame
  endRecording
end

on place channelNum, m, loc
  sprite(channelNum).member = m
  sprite(channelNum).loc = loc
end
