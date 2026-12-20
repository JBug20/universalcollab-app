; UniversalCollab POV: Windows installer (built by build/build-pov.mjs, which passes STAGE, VERSION, VIVERSION and
; OUTFILE). Installs per user into its own folder; its settings live in %APPDATA%\UniversalCollab POV and are kept.
Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\UniversalCollabPOV"
Name "UniversalCollab POV"
OutFile "${OUTFILE}"
; Its own folder, not chosen: the uninstaller removes the whole folder.
InstallDir "$LOCALAPPDATA\Programs\UniversalCollabPOV"
RequestExecutionLevel user
SetCompressor /SOLID lzma
VIProductVersion "${VIVERSION}"
VIAddVersionKey "ProductName" "UniversalCollab POV"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "UniversalCollab POV setup"
VIAddVersionKey "LegalCopyright" "MIT License"
!define MUI_WELCOMEPAGE_TITLE "UniversalCollab POV ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "This installs UniversalCollab POV: a small app that only sends your POV to a UniversalCollab relay, for your collaborators' POV boxes.$\r$\n$\r$\nIt uses your own OBS (with the Source Record plugin). It does not change UniversalCollab if you have it.$\r$\n$\r$\nClose UniversalCollab POV before continuing."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\UniversalCollab POV.exe"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro WaitForAppClosed UN
Function ${UN}WaitForAppClosed
  retry:
  nsExec::ExecToStack `powershell -NoProfile -NonInteractive -Command "@(Get-Process -ErrorAction SilentlyContinue | Where-Object { $$_.Path -and $$_.Path.StartsWith('$INSTDIR\', [StringComparison]::OrdinalIgnoreCase) }).Count"`
  Pop $0
  Pop $1
  IntCmp $1 0 done done
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Close UniversalCollab POV, then choose Retry." IDRETRY retry
  Abort
  done:
FunctionEnd
!macroend
!insertmacro WaitForAppClosed ""
!insertmacro WaitForAppClosed "un."

Section
  SetShellVarContext current
  Call WaitForAppClosed
  RMDir /r "$INSTDIR\resources\app"
  SetOutPath "$INSTDIR"
  File /r "${STAGE}\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\UniversalCollab POV.lnk" "$INSTDIR\UniversalCollab POV.exe" "" "$INSTDIR\UniversalCollab POV.exe" 0 SW_SHOWNORMAL "" "Send your POV to a UniversalCollab relay"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "UniversalCollab POV"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "UniversalCollab"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\UniversalCollab POV.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  Call un.WaitForAppClosed
  ; The install folder is this app's own (not chosen at install), so all of it goes; settings in %APPDATA% stay.
  RMDir /r "$INSTDIR"
  Delete "$SMPROGRAMS\UniversalCollab POV.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
SectionEnd
