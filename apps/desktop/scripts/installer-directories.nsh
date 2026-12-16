!include "LogicLib.nsh"

Var squidFinalDirectory
Var squidNewDirectory
Var squidOldDirectory
Var squidOldMoved
Var squidNewMoved

!macro squidExtractPayload FILE
  !ifmacrodef customInstallerExtract
    !insertmacro customInstallerExtract "${FILE}"
  !else
    nsExec::ExecToStack '"$PLUGINSDIR\squid-7za.exe" x -y -bd -bb0 "-o$INSTDIR" "${FILE}"'
    Pop $R0
    Pop $R1
  !endif
  ${If} $R0 != 0
    DetailPrint $R1
    Call squidRollbackDirectories
    !ifmacrodef customInstallerExtractFailed
      !insertmacro customInstallerExtractFailed "${FILE}"
    !else
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(decompressionFailed)" /SD IDOK
    !endif
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend

!macro squidStageApplication
  StrCpy $squidFinalDirectory $INSTDIR
  System::Call 'ole32::CoCreateGuid(g .r0) i .r1'
  ${If} $1 != 0
    SetErrorLevel 2
    Quit
  ${EndIf}
  StrCpy $squidNewDirectory "$INSTDIR.new-$0"
  StrCpy $squidOldDirectory "$INSTDIR.old-$0"
  StrCpy $squidOldMoved ""
  StrCpy $squidNewMoved ""
  ClearErrors
  CreateDirectory $squidNewDirectory
  ${If} ${Errors}
    SetErrorLevel 2
    Quit
  ${EndIf}
  File /oname=$PLUGINSDIR\squid-7za.exe "${SQUID_SEVENZIP_PATH}"
  StrCpy $INSTDIR $squidNewDirectory
  SetOutPath $INSTDIR
  !insertmacro installApplicationFiles
  !ifdef SQUID_SEVENZIP_LICENSE_DIR
    File /oname=7zip-installer-LICENSE.txt "${SQUID_SEVENZIP_LICENSE_DIR}\LICENSE.txt"
    File /oname=7zip-installer-COPYING.txt "${SQUID_SEVENZIP_LICENSE_DIR}\COPYING"
  !endif
  !ifdef UNINSTALLER_ICON
    File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"
  !endif
  StrCpy $INSTDIR $squidFinalDirectory
  SetOutPath $PLUGINSDIR
!macroend

Function .onGUIEnd
  Call squidCleanupDirectories
FunctionEnd

Function squidCleanupDirectories
  ${If} $squidFinalDirectory != ""
    Call squidRollbackDirectories
  ${EndIf}
FunctionEnd

; Only directories created or renamed by this installer are removed during rollback.
Function squidRollbackDirectories
  SetOutPath $PLUGINSDIR
  ${If} $squidNewMoved == "1"
    RMDir /r "\\?\$squidFinalDirectory"
    StrCpy $squidNewMoved ""
  ${EndIf}
  ${If} $squidOldMoved == "1"
    ClearErrors
    Rename $squidOldDirectory $squidFinalDirectory
    ${If} ${Errors}
      ; Leave the complete backup in place if another process prevents restoration.
      DetailPrint $squidOldDirectory
      Return
    ${EndIf}
    StrCpy $squidOldMoved ""
  ${EndIf}
  ${If} $squidNewDirectory != ""
    RMDir /r "\\?\$squidNewDirectory"
  ${EndIf}
  StrCpy $INSTDIR $squidFinalDirectory
FunctionEnd

Function squidPromoteDirectories
  !ifmacrodef InstallerPublishStage
    !insertmacro InstallerPublishStage 2
  !endif
  ; SetOutPath opens a directory handle; release it before either rename.
  SetOutPath $PLUGINSDIR
  ClearErrors
  ${If} ${FileExists} "$squidFinalDirectory\*.*"
    Rename $squidFinalDirectory $squidOldDirectory
    ${If} ${Errors}
      Call squidRollbackDirectories
      SetErrors
      Return
    ${EndIf}
    StrCpy $squidOldMoved "1"
  ${Else}
    ; NSIS can create the destination before the install section starts.
    RMDir $squidFinalDirectory
  ${EndIf}
  ClearErrors
  Rename $squidNewDirectory $squidFinalDirectory
  ${If} ${Errors}
    Call squidRollbackDirectories
    SetErrors
    Return
  ${EndIf}
  StrCpy $squidNewMoved "1"
  SetOutPath $squidFinalDirectory
  !ifmacrodef InstallerPublishStage
    !insertmacro InstallerPublishStage 3
  !endif
  ClearErrors
FunctionEnd

!macro squidFinishDirectories
  StrCpy $squidNewMoved ""
  ${If} $squidOldMoved == "1"
    RMDir /r "\\?\$squidOldDirectory"
    StrCpy $squidOldMoved ""
  ${EndIf}
!macroend
