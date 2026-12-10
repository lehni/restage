-- Six frames recorded in the score, with a label on frames 1 and 4. Frame 1
-- has a tempo of 20 and frame 3 the System - Win palette. A frame script
-- spans frames 2 to 4. Sprite 1 shows the box in frames 1 to 3, red, with
-- ink 8 and a blend of 50, sprite 2 turned by -90° and flipped both ways,
-- and sprite 3 an outline of line size 1 with a behaviour, without
-- parameters: setScriptList() refuses to run in Director 8.5.
on generate
  img = image(16, 16, 32)
  fill(img, img.rect, rgb(0, 0, 0))
  box = new(#bitmap)
  box.name = "box"
  box.image = img
  outline = new(#shape)
  outline.name = "outline"
  outline.shapeType = #rect
  outline.filled = FALSE
  outline.lineSize = 1
  pause = new(#script)
  pause.name = "pause"
  pause.scriptType = #score
  pause.scriptText = "on exitFrame me" & RETURN & "  go the frame" & RETURN & "end"
  mover = new(#script)
  mover.name = "mover"
  mover.scriptType = #score
  mover.scriptText = "property pSpeed" & RETURN & "on getPropertyDescriptionList me" & RETURN & "  return [#pSpeed: [#format: #integer, #default: 1, #comment: " & QUOTE & "Speed" & QUOTE & "]]" & RETURN & "end"
  beginRecording
  repeat with frameNum = 1 to 6
    if frameNum = 1 then
      the frameTempo = 20
      the frameLabel = "start"
    end if
    if frameNum = 3 then the framePalette = -101
    if frameNum = 4 then the frameLabel = "end"
    if frameNum >= 2 and frameNum <= 4 then
      the frameScript = pause.number
    else
      the frameScript = 0
    end if
    if frameNum <= 3 then
      sprite(1).member = box
      sprite(1).loc = point(100, 100)
      sprite(1).ink = 8
      sprite(1).blend = 50
      sprite(1).color = rgb(255, 0, 0)
    else
      sprite(1).member = member(0, 0)
    end if
    sprite(2).member = box
    sprite(2).loc = point(200, 100)
    sprite(2).rotation = -90
    sprite(2).flipH = TRUE
    sprite(2).flipV = TRUE
    sprite(2).foreColor = 255
    sprite(3).member = outline
    sprite(3).loc = point(50, 200)
    sprite(3).width = 100
    sprite(3).height = 50
    sprite(3).lineSize = 1
    sprite(3).scriptNum = mover.number
    updateFrame
  end repeat
  endRecording
end
