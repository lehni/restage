-- A movie script whose source has a stray parenthesis after a loop's
-- condition, which Director compiles as if it weren't there.
on generate
  lenient = new(#script)
  lenient.name = "lenient"
  lenient.scriptType = #movie
  lenient.scriptText = "on count n" & RETURN & "  i = 0" & RETURN & "  repeat while i < n)" & RETURN & "    i = i + 1" & RETURN & "  end repeat" & RETURN & "  return i" & RETURN & "end"
end
