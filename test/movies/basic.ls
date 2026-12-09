-- A movie with a member of each common type, and a score of two frames: the
-- box moves, and the second frame loops.
on generate
  -- A 32 × 32 bitmap, red with a blue square inside:
  img = image(32, 32, 32)
  fill(img, img.rect, rgb(255, 0, 0))
  fill(img, rect(8, 8, 24, 24), rgb(0, 0, 255))
  box = new(#bitmap)
  box.name = "box"
  box.image = img
  label = new(#text)
  label.name = "label"
  label.text = "Hello"
  label.font = "Arial"
  label.fontSize = 12
  dot = new(#shape)
  dot.name = "dot"
  dot.shapeType = #oval
  dot.filled = TRUE
  dot.rect = rect(0, 0, 40, 40)
  dot.pattern = 1
  dot.lineSize = 1
  start = new(#script)
  start.name = "start"
  start.scriptType = #movie
  start.scriptText = "on startMovie" & RETURN & "  global gStarted" & RETURN & "  gStarted = TRUE" & RETURN & "end"
  clicker = new(#script)
  clicker.name = "clicker"
  clicker.scriptType = #score
  clicker.scriptText = "property pClicks" & RETURN & "on mouseUp me" & RETURN & "  pClicks = pClicks + 1" & RETURN & "end"
  loop = new(#script)
  loop.name = "loop"
  loop.scriptType = #score
  loop.scriptText = "on exitFrame me" & RETURN & "  go the frame" & RETURN & "end"
  beginRecording
  sprite(1).member = box
  sprite(1).loc = point(100, 100)
  sprite(1).width = box.width
  sprite(1).height = box.height
  sprite(1).scriptNum = clicker.number
  sprite(2).member = label
  sprite(2).loc = point(100, 200)
  sprite(2).width = label.width
  sprite(2).height = label.height
  sprite(3).member = dot
  sprite(3).rect = rect(200, 100, 240, 140)
  sprite(3).color = rgb(0, 160, 0)
  updateFrame
  sprite(1).member = box
  sprite(1).loc = point(140, 100)
  sprite(1).width = box.width
  sprite(1).height = box.height
  sprite(1).scriptNum = clicker.number
  sprite(2).member = label
  sprite(2).loc = point(100, 200)
  sprite(2).width = label.width
  sprite(2).height = label.height
  sprite(3).member = dot
  sprite(3).rect = rect(200, 100, 240, 140)
  sprite(3).color = rgb(0, 160, 0)
  the frameScript = loop.number
  updateFrame
  endRecording
end
