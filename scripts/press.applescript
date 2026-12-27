-- Presses the button or link with this name in the Mac app:   osascript press.applescript "Help"
-- If there is none, the error says what was there instead.
on run {wanted}
  set seen to ""
  with timeout of 60 seconds
    tell application "System Events" to tell process "noidsafe"
      set frontmost to true
      -- A web page describes itself only once somebody asks for it like this.
      try
        set value of attribute "AXEnhancedUserInterface" to true
      end try
      repeat 5 times
        set seen to ""
        set allThings to entire contents of window 1
        repeat with thing in allThings
          set oneThing to contents of thing
          set itsRole to my readOne(oneThing, "AXRole")
          if itsRole is in {"AXButton", "AXLink", "AXRadioButton"} then
            set itsNames to {my readOne(oneThing, "AXTitle"), my readOne(oneThing, "AXDescription")}
            if wanted is in itsNames then
              perform action "AXPress" of oneThing
              return
            end if
            set seen to seen & itsRole & " " & (item 1 of itsNames) & "/" & (item 2 of itsNames) & "; "
          end if
        end repeat
        set seen to ((count of allThings) as text) & " things: " & seen
        delay 1
      end repeat
    end tell
  end timeout
  error "Found " & seen
end run

on readOne(oneThing, wanted)
  tell application "System Events"
    try
      set found to value of attribute wanted of oneThing
      if found is not missing value then return found as text
    end try
  end tell
  return ""
end readOne
