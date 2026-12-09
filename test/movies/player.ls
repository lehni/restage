-- A movie for the Player and Sprite tests: members of the kinds they play
-- with, behaviours that tell what happens to them, and a score of ten frames
-- with labels at frames 2, 5 and 8. The sprites of frame 8 begin there, and
-- frame 10 loops.
on generate
  -- A 32 × 32 bitmap, white with a red square inside:
  img = image(32, 32, 32)
  fill(img, img.rect, rgb(255, 255, 255))
  fill(img, rect(8, 8, 24, 24), rgb(255, 0, 0))
  boxMember = new(#bitmap)
  boxMember.name = "box"
  boxMember.image = img
  linesMember = new(#text)
  linesMember.name = "lines"
  linesMember.text = "Text" & RETURN & "of forms" & RETURN & "here"
  linesMember.font = "Arial"
  linesMember.fontSize = 12
  listMember = new(#field)
  listMember.name = "list"
  listMember.text = " none" & RETURN & " kitchen" & RETURN & " office"
  listMember.font = "Arial"
  listMember.fontSize = 9
  listMember.border = 1
  listMember.margin = 2
  checkMember = new(#button)
  checkMember.name = "check"
  checkMember.buttonType = #checkBox
  checkMember.text = "check"
  inputMember = new(#field)
  inputMember.name = "input"
  inputMember.font = "Arial"
  inputMember.fontSize = 12
  inputMember.editable = TRUE
  inputMember.alignment = "left"
  secondMember = new(#field)
  secondMember.name = "second"
  secondMember.font = "Arial"
  secondMember.fontSize = 12
  secondMember.alignment = "left"
  dotMember = new(#shape)
  dotMember.name = "dot"
  dotMember.shapeType = #oval
  dotMember.filled = TRUE
  dotMember.rect = rect(0, 0, 40, 40)
  dotMember.pattern = 1
  dotMember.lineSize = 1
  -- Imported sounds, and a Flash rectangle twice, the second without scaling:
  sound1Member = member(findEmpty(member(1)))
  importFileInto sound1Member, the moviePath & "sound1.wav"
  sound1Member.name = "sound1"
  sound2Member = member(findEmpty(member(1)))
  importFileInto sound2Member, the moviePath & "sound2.wav"
  sound2Member.name = "sound2"
  flashMember = member(findEmpty(member(1)))
  importFileInto flashMember, the moviePath & "rectangle.swf"
  flashMember.name = "rectangle"
  fixedMember = member(findEmpty(member(1)))
  importFileInto fixedMember, the moviePath & "rectangle.swf"
  fixedMember.name = "fixed"
  fixedMember.scaleMode = #noScale
  lineMember = new(#vectorShape)
  lineMember.name = "line"
  lineMember.vertexList = [[#vertex: point(0, 0)], [#vertex: point(40, 20)]]
  lineMember.scaleMode = #noScale
  -- Scripts:
  movieScript = new(#script)
  movieScript.name = "movie"
  movieScript.scriptType = #movie
  movieScript.scriptText = "global gStopped" & RETURN & "on prepareMovie" & RETURN & "  sprite(20).locZ = -1000" & RETURN & "  sprite(20).visible = FALSE" & RETURN & "  sprite(1).locZ = -40" & RETURN & "end" & RETURN & "on stopMovie" & RETURN & "  gStopped = 1" & RETURN & "end"
  parentScript = new(#script)
  parentScript.name = "parent"
  parentScript.scriptType = #parent
  parentScript.scriptText = "property pValue" & RETURN & "on new me, value" & RETURN & "  pValue = value" & RETURN & "  return me" & RETURN & "end"
  clickerScript = new(#script)
  clickerScript.name = "clicker"
  clickerScript.scriptType = #score
  clickerScript.scriptText = "property pClicks" & RETURN & "on mouseUp me" & RETURN & "  pClicks = pClicks + 1" & RETURN & "end"
  checkerScript = new(#script)
  checkerScript.name = "checker"
  checkerScript.scriptType = #score
  checkerScript.scriptText = "global gChecked" & RETURN & "on mouseUp me" & RETURN & "  gChecked = member(" & QUOTE & "check" & QUOTE & ").hilite" & RETURN & "end"
  eventsScript = new(#script)
  eventsScript.name = "events"
  eventsScript.scriptType = #score
  eventsScript.scriptText = "global gEvents" & RETURN & "on beginSprite me" & RETURN & "  if listP(gEvents) then add gEvents, [" & QUOTE & "begin" & QUOTE & ", me.spriteNum, the frame]" & RETURN & "end" & RETURN & "on endSprite me" & RETURN & "  if listP(gEvents) then add gEvents, [" & QUOTE & "end" & QUOTE & ", me.spriteNum, the frame]" & RETURN & "end"
  enterScript = new(#script)
  enterScript.name = "enter"
  enterScript.scriptType = #score
  enterScript.scriptText = "global gEntered" & RETURN & "on beginSprite me" & RETURN & "  gEntered = sprite(me.spriteNum)" & RETURN & "end"
  -- A window behaviour, for the behaviours attached after it:
  windowScript = new(#script)
  windowScript.name = "window"
  windowScript.scriptType = #score
  windowScript.scriptText = "on show me, visible" & RETURN & "  if visible then sprite(me.spriteNum).loc = point(100, 100)" & RETURN & "  else sprite(me.spriteNum).loc = point(1000, 1000)" & RETURN & "end"
  loopScript = new(#script)
  loopScript.name = "loop"
  loopScript.scriptType = #score
  loopScript.scriptText = "on exitFrame me" & RETURN & "  go the frame" & RETURN & "end"
  -- A behaviour whose script gets erased below, for a shape in its slot:
  erasedScript = new(#script)
  erasedScript.name = "erased"
  erasedScript.scriptType = #score
  erasedScript.scriptText = "on beginSprite me" & RETURN & "end"
  beginRecording
  repeat with i = 1 to 10
    if i = 2 then the frameLabel = "intro"
    if i = 5 then the frameLabel = "middle"
    if i = 8 then the frameLabel = "main"
    sprite(1).member = boxMember
    sprite(1).loc = point(40, 40)
    sprite(1).width = boxMember.width
    sprite(1).height = boxMember.height
    sprite(1).scriptNum = clickerScript.number
    sprite(2).member = linesMember
    sprite(2).loc = point(80, 20)
    sprite(2).width = linesMember.width
    sprite(2).height = linesMember.height
    sprite(3).member = listMember
    sprite(3).loc = point(20, 160)
    sprite(3).width = listMember.width
    sprite(3).height = listMember.height
    sprite(4).member = checkMember
    sprite(4).loc = point(20, 120)
    sprite(4).width = checkMember.width
    sprite(4).height = checkMember.height
    sprite(4).scriptNum = checkerScript.number
    sprite(5).member = boxMember
    sprite(5).loc = point(120, 40)
    sprite(5).width = boxMember.width
    sprite(5).height = boxMember.height
    sprite(6).member = dotMember
    sprite(6).rect = rect(160, 20, 200, 60)
    sprite(7).member = flashMember
    sprite(7).loc = point(240, 40)
    sprite(7).width = flashMember.width
    sprite(7).height = flashMember.height
    sprite(8).member = boxMember
    sprite(8).loc = point(280, 40)
    sprite(8).width = boxMember.width
    sprite(8).height = boxMember.height
    sprite(8).scriptNum = eventsScript.number
    sprite(9).member = dotMember
    sprite(9).rect = rect(200, 100, 210, 110)
    sprite(9).scriptNum = erasedScript.number
    sprite(11).member = boxMember
    sprite(11).loc = point(1000, 1000)
    sprite(11).width = boxMember.width
    sprite(11).height = boxMember.height
    sprite(11).scriptNum = windowScript.number
    sprite(12).member = inputMember
    sprite(12).loc = point(120, 120)
    sprite(12).width = inputMember.width
    sprite(12).height = inputMember.height
    sprite(13).member = secondMember
    sprite(13).loc = point(120, 160)
    sprite(13).width = secondMember.width
    sprite(13).height = secondMember.height
    sprite(20).member = boxMember
    sprite(20).loc = point(160, 200)
    sprite(20).width = boxMember.width
    sprite(20).height = boxMember.height
    if i >= 8 then
      sprite(10).member = boxMember
      sprite(10).loc = point(200, 200)
      sprite(10).width = boxMember.width
      sprite(10).height = boxMember.height
      sprite(10).scriptNum = enterScript.number
    end if
    if i = 10 then the frameScript = loopScript.number
    updateFrame
  end repeat
  endRecording
  slot = erasedScript.number
  erase member(slot)
  goneMember = new(#shape, member(slot))
  goneMember.name = "gone"
  goneMember.shapeType = #rect
  goneMember.rect = rect(0, 0, 10, 10)
  goneMember.pattern = 1
  goneMember.lineSize = 1
  -- Behaviours for tests to add to the window's sprite: one that shows the
  -- window through its own show(), one without a show() of its own:
  mailScript = new(#script)
  mailScript.name = "mail"
  mailScript.scriptType = #score
  mailScript.scriptText = "global gShown" & RETURN & "on writeMail me" & RETURN & "  me.show(1)" & RETURN & "end" & RETURN & "on show me, visible" & RETURN & "  gShown = visible" & RETURN & "end"
  infoScript = new(#script)
  infoScript.name = "info"
  infoScript.scriptType = #score
  infoScript.scriptText = "on showInformation me" & RETURN & "  me.show(1)" & RETURN & "end"
  -- Open Sans, free to embed, and an editable text in it, whose glyphs give
  -- the caret its places:
  fontMember = new(#font)
  recordFont(fontMember, "Open Sans", [#plain], [12])
  caretMember = new(#text)
  caretMember.name = "caret"
  caretMember.font = "Open Sans *"
  caretMember.fontSize = 12
  caretMember.editable = TRUE
  caretMember.rect = rect(0, 0, 100, 20)
end
