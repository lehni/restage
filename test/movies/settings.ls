-- A movie with settings of its own, generated in settings-host.dir: a stage
-- of 400 × 300 in #993300, System Mac as its default palette, 200 score
-- channels, a tempo of 12, and the palette and bitmap that palette.bmp
-- brought. Lingo draws a bitmap in that palette too, and writes a script with
-- ™ and ¬, which are 153 and 172 in Windows' characters.
on generate
  img = image(8, 8, 8, member("palette Palette"))
  fill(img, img.rect, rgb(200, 55, 128))
  m = new(#bitmap)
  m.name = "in palette"
  m.image = img
  signs = new(#script)
  signs.name = "signs"
  signs.scriptType = #movie
  signs.scriptText = "-- " & numToChar(153) & " and " & numToChar(172) & RETURN & "on signs" & RETURN & "end"
end
