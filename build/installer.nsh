; Included by electron-builder in the NSIS installer.
; On uninstall: remove the autostart entry created by app.setLoginItemSettings
; ("Mark", see LOGIN_ITEM_NAME in electron/main.js; "PulseCard" for pre-rename builds).
; User data in %APPDATA%\Mark is kept on purpose (deleteAppDataOnUninstall: false).

!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Mark"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Mark"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "PulseCard"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "PulseCard"
!macroend
