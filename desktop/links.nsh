; Links that start with noidsafe: open the app. Only for the person who installs it, and gone again with the app.
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\noidsafe" "" "URL:NoidSafe"
  WriteRegStr SHCTX "Software\Classes\noidsafe" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\noidsafe\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
!macroend
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey SHCTX "Software\Classes\noidsafe"
!macroend
