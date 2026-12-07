!macro customHeader
  !undef UNINSTALL_FILENAME
  !define UNINSTALL_FILENAME "Unistall.exe"
!macroend

!macro customInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Fuzz"
!macroend

!macro customUnInstall
  RMDir /r "$INSTDIR\userdata"
  RMDir /r "$INSTDIR\games"
  RMDir /r "$INSTDIR\cache"
  RMDir /r "$INSTDIR\config"
  RMDir /r "$INSTDIR\logs"
  RMDir /r "$INSTDIR\updates"
  RMDir /r "$INSTDIR\temp"
  RMDir /r "$INSTDIR\bin"
!macroend
