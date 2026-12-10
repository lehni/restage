-- Text members for the texts tests: a long text of 1000 numbered lines, which
-- Director stores in sections of about 4 KB, messages that hang their sender
-- left of their indent, and a title with 7 points before its second paragraph.
on generate
  long = new(#text)
  long.name = "long"
  s = ""
  repeat with i = 1 to 1000
    put "line " & i & RETURN after s
  end repeat
  long.text = s
  messages = new(#text)
  messages.name = "messages"
  messages.text = "me" & TAB & "a message" & RETURN & "you" & TAB & "an answer"
  messages.leftIndent = 30
  messages.firstIndent = -30
  title = new(#text)
  title.name = "title"
  -- Lingo can't set the space before a paragraph, RTF's \sb in twips can:
  title.rtf = "{\rtf1\ansi\deff0{\fonttbl{\f0 Arial;}}\f0\fs24 Title\par\pard\sb140 please log in}"
end
