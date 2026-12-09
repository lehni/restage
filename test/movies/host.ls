-- Run generate.ls from this movie's folder: compile it into a movie script,
-- call its generate handler, and save what it made as movie.dir, without
-- this script and the generator:
on startMovie
  f = new(xtra "fileio")
  openFile(f, the moviePath & "generate.ls", 1)
  -- Make room in slot 1 for the generated movie's own members:
  move member(1), member(999)
  generator = new(#script, member(1000))
  generator.scriptType = #movie
  -- Director ends lines with RETURN, not with the files' line feeds:
  text = readFile(f)
  closeFile(f)
  source = ""
  repeat with i = 1 to length(text)
    c = char i of text
    if c = numToChar(10) then c = RETURN
    put c after source
  end repeat
  generator.scriptText = source
  generate()
  erase member(999)
  erase member(1000)
  saveMovie(the moviePath & "movie.dir")
end
