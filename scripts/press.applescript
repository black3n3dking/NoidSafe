-- Presses the button or link with this name in the Mac app:   osascript press.applescript "Help"
on run {wanted}
  with timeout of 60 seconds
    tell application "System Events" to tell process "noidsafe"
      set frontmost to true
      repeat with one in (entire contents of window 1)
        try
          if role of one is in {"AXButton", "AXLink", "AXRadioButton"} then
            if (name of one as text) is wanted or (description of one as text) is wanted or (title of one as text) is wanted then
              perform action "AXPress" of one
              return
            end if
          end if
        end try
      end repeat
    end tell
  end timeout
  error "There is no " & wanted
end run
