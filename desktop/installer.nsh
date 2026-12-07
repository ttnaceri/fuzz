!macro customHeader
  !undef UNINSTALL_FILENAME
  !define UNINSTALL_FILENAME "Unistall.exe"
!macroend

!macro customInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Fuzz"
!macroend

!macro customPageAfterChangeDir
  Page custom FuzzDirectoryPageCreate FuzzDirectoryPageLeave
!macroend

!ifndef BUILD_UNINSTALLER
!include nsDialogs.nsh

Function EnsureFuzzInstallDirectory
  StrCpy $0 $INSTDIR
  StrCpy $1 $0 1 -1
  StrCmp $1 "\" trimTrailingSlash checkFolderName
trimTrailingSlash:
  StrCpy $0 $0 -1
checkFolderName:
  StrCpy $1 $0 4 -4
  StrCmp $1 "Fuzz" useSelectedDirectory appendFuzzDirectory
useSelectedDirectory:
  StrCpy $INSTDIR $0
  Return
appendFuzzDirectory:
  StrCpy $INSTDIR "$0\Fuzz"
FunctionEnd

Function FuzzDirectoryPageCreate
  Call EnsureFuzzInstallDirectory
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 20u "Fuzz tanlangan joydagi alohida Fuzz papkasiga o'rnatiladi."
  Pop $1
  ${NSD_CreateLabel} 0 24u 100% 36u "Config, games va qolgan Fuzz papkalari shu yerda saqlanadi: $INSTDIR"
  Pop $1
  nsDialogs::Show
FunctionEnd

Function FuzzDirectoryPageLeave
FunctionEnd
!endif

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
