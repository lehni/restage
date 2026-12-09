-- Five frames in which the score moves a box in each channel by 40,20 per
-- frame. When leaving the first frame, the frame script sets locH of sprite 2,
-- the blend of sprite 3, locH of sprite 4 to the score's own value, and locH
-- of sprite 5, whose span ends in frame 2 for a new one from frame 4.
on generate
  img = image(32, 32, 32)
  fill(img, img.rect, rgb(255, 0, 0))
  box = new(#bitmap)
  box.name = "box"
  box.image = img
  change = new(#script)
  change.name = "change"
  change.scriptType = #score
  change.scriptText = "on exitFrame me" & RETURN & "  if the frame = 1 then" & RETURN & "    sprite(2).locH = 50" & RETURN & "    sprite(3).blend = 50" & RETURN & "    sprite(4).locH = 100" & RETURN & "    sprite(5).locH = 50" & RETURN & "  end if" & RETURN & "end"
  beginRecording
  repeat with frameNum = 1 to 5
    if frameNum = 3 then clearFrame
    repeat with channelNum = 1 to 5
      if channelNum <> 5 or frameNum <> 3 then
        sprite(channelNum).member = box
        sprite(channelNum).loc = point(60 + frameNum * 40, channelNum * 60 - 20 + frameNum * 20)
        sprite(channelNum).width = 32
        sprite(channelNum).height = 32
        sprite(channelNum).blend = 100
      end if
    end repeat
    the frameScript = change.number
    updateFrame
  end repeat
  endRecording
end
