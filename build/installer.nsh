!include "getProcessInfo.nsh"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
!define DELA_RUN_KEY "Software\Microsoft\Windows\CurrentVersion\Run"
Var pid

!ifndef BUILD_UNINSTALLER
!define DELA_WINDOW_STYLE 0x80800000
!define DELA_FRAME_CHANGED 0x24
!define DELA_ICON_RESOURCE 103
!define DELA_FEEDBACK_ID 1001
!define DELA_FEEDBACK_URL "https://github.com/Chang-Yo/Dela/issues/new?template=bug_report.yml"
!define TD_ERROR_ICON 65534
!define TDF_ALLOW_CANCEL_CENTERED 0x1008
Var DelaAutoStartCheckbox
Var DelaAutoStart
Var DelaUpdateDir

!macro customInstallMode
  ${If} ${isUpdated}
    ${If} $installMode == "all"
      StrCpy $isForceMachineInstall "1"
    ${Else}
      StrCpy $isForceCurrentInstall "1"
    ${EndIf}
  ${EndIf}
!macroend

!macro customInit
  ReadRegStr $0 HKCU "${DELA_RUN_KEY}" "${APP_ID}"
  ${If} $0 != ""
    StrCpy $DelaAutoStart "1"
  ${EndIf}
!macroend

!macro DelaPlace control x y width height
  System::Call 'kernel32::MulDiv(i ${x}, i r9, i 96) i.r0'
  System::Call 'kernel32::MulDiv(i ${y}, i r9, i 96) i.r1'
  System::Call 'kernel32::MulDiv(i ${width}, i r9, i 96) i.r2'
  System::Call 'kernel32::MulDiv(i ${height}, i r9, i 96) i.r3'
  System::Call 'user32::MoveWindow(p ${control}, i r0, i r1, i r2, i r3, i 0)'
!macroend
!endif

!macro customCheckAppRunning
  SetDetailsPrint listonly
  DetailPrint "开始安装 Dela，目标目录：$INSTDIR"
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
!macroend

!macro customHeader
  ShowInstDetails hide
  !ifndef BUILD_UNINSTALLER
    Function DelaInstallDetails
      ${IfNot} ${isUpdated}
        SetDetailsPrint textonly
        DetailPrint "开始安装 Dela，目标目录：$INSTDIR"
        Return
      ${EndIf}

      StrCpy $INSTDIR $DelaUpdateDir
      System::Call 'user32::GetDpiForWindow(p $HWNDPARENT) i.r9'
      System::Call 'kernel32::MulDiv(i 512, i r9, i 96) i.r2'
      System::Call 'kernel32::MulDiv(i 176, i r9, i 96) i.r3'
      System::Call 'user32::GetWindowRect(p $HWNDPARENT, @r4)'
      System::Call '*$4(i.r0, i.r1, i.r5, i.r6)'
      IntOp $0 $0 + $5
      IntOp $0 $0 - $2
      IntOp $0 $0 / 2
      IntOp $1 $1 + $6
      IntOp $1 $1 - $3
      IntOp $1 $1 / 2
      System::Call 'user32::SetWindowLong(p $HWNDPARENT, i ${GWL_STYLE}, i ${DELA_WINDOW_STYLE})'
      System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r0, i r1, i r2, i r3, i ${DELA_FRAME_CHANGED})'
      GetDlgItem $0 $HWNDPARENT 1036
      ShowWindow $0 ${SW_HIDE}
      ShowWindow $mui.Button.Back ${SW_HIDE}
      ShowWindow $mui.Button.Next ${SW_HIDE}
      ShowWindow $mui.Button.Cancel ${SW_HIDE}
      ShowWindow $mui.InstFilesPage.Text ${SW_HIDE}
      ShowWindow $mui.InstFilesPage.ShowLogButton ${SW_HIDE}
      !insertmacro DelaPlace $mui.Header.Background 0 0 512 176
      !insertmacro DelaPlace $mui.Header.Image 24 24 96 96
      System::Call 'kernel32::GetModuleHandle(p 0) p.r4'
      System::Call 'comctl32::LoadIconWithScaleDown(p r4, p ${DELA_ICON_RESOURCE}, i r2, i r3, *p .r4)'
      SendMessage $mui.Header.Image ${STM_SETIMAGE} ${IMAGE_ICON} $4

      !insertmacro DelaPlace $mui.Header.Text 136 36 352 44
      !insertmacro DelaPlace $mui.Header.SubText 136 84 352 28
      CreateFont $0 "Segoe UI" 22 600
      CreateFont $1 "Segoe UI" 11 400
      SendMessage $mui.Header.Text ${WM_SETFONT} $0 0
      SendMessage $mui.Header.SubText ${WM_SETFONT} $1 0
      SetCtlColors $mui.Header.Text "1F2228" "FFFFFF"
      SetCtlColors $mui.Header.SubText "63666C" "FFFFFF"
      ${NSD_SetText} $mui.Header.Text "Dela Agent Harness"
      ${NSD_SetText} $mui.Header.SubText "Updating now…"

      !insertmacro DelaPlace $mui.InstFilesPage 24 144 464 8
      !insertmacro DelaPlace $mui.InstFilesPage.ProgressBar 0 0 464 8
      System::Call 'uxtheme::SetWindowTheme(p $mui.InstFilesPage.ProgressBar, w "", w "")'
      SendMessage $mui.InstFilesPage.ProgressBar ${PBM_SETBKCOLOR} 0 0xF1EFED
      SendMessage $mui.InstFilesPage.ProgressBar ${PBM_SETBARCOLOR} 0 0x50992D
    FunctionEnd
  !endif
!macroend

!macro customPageAfterChangeDir
  Page custom DelaOptionsPageCreate DelaOptionsPageLeave

  !define MUI_PAGE_CUSTOMFUNCTION_SHOW DelaInstallDetails
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE DelaFinishUpdate

  Function DelaUpdateFailed
    System::Call '*(&w16 "feedback") p.r0'
    System::Call '*(&w16 "Dela") p.r1'
    System::Call '*(&w64 "更新失败，请手动安装。") p.r2'
    System::Call '*(i ${DELA_FEEDBACK_ID}, p r0) p.r3'
    System::Call '*(&l4, p $HWNDPARENT, p 0, i ${TDF_ALLOW_CANCEL_CENTERED}, i 1, \
      p r1, p ${TD_ERROR_ICON}, p 0, p r2, i 1, p r3, i 1, \
      i 0, p 0, i 0, p 0, p 0, p 0, p 0, p 0, p 0, p 0, p 0, i 0) p.r4'
    System::Call 'comctl32::TaskDialogIndirect(p r4, *i .r5, p 0, p 0) i.r6'
    System::Free $4
    System::Free $3
    System::Free $2
    System::Free $1
    System::Free $0
    ${If} $6 != 0
      MessageBox MB_OK|MB_ICONSTOP "Dela 更新失败，请手动安装。"
    ${ElseIf} $5 == ${DELA_FEEDBACK_ID}
      ${StdUtils.ExecShellAsUser} $0 "${DELA_FEEDBACK_URL}" "open" ""
    ${EndIf}
  FunctionEnd

  Function DelaFinishUpdate
    ${IfNot} ${isUpdated}
      Return
    ${EndIf}
    ${If} ${Abort}
    ${OrIfNot} ${FileExists} "$appExe"
      Call DelaUpdateFailed
      SetErrorLevel 2
      Quit
    ${EndIf}
    HideWindow
    Call StartApp
    !insertmacro quitSuccess
  FunctionEnd

  Function DelaOptionsPageCreate
    ${If} ${isUpdated}
      StrCpy $DelaUpdateDir $INSTDIR
      Abort
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "安装选项" "选择 Dela 安装后的启动行为。"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateCheckbox} 0 0 100% 12u "开机时启动 Dela（启动到托盘）"
    Pop $DelaAutoStartCheckbox
    ${If} $DelaAutoStart == "1"
      ${NSD_SetState} $DelaAutoStartCheckbox ${BST_CHECKED}
    ${EndIf}
    nsDialogs::Show
  FunctionEnd

  Function DelaOptionsPageLeave
    ${NSD_GetState} $DelaAutoStartCheckbox $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $DelaAutoStart "1"
    ${Else}
      StrCpy $DelaAutoStart "0"
    ${EndIf}
  FunctionEnd
!macroend

!macro customInstall
  DetailPrint "应用文件已解压到：$INSTDIR"
  ${If} $DelaAutoStart == "1"
    WriteRegStr HKCU "${DELA_RUN_KEY}" "${APP_ID}" '"$appExe" --hidden'
  ${ElseIf} $DelaAutoStart == "0"
    DeleteRegValue HKCU "${DELA_RUN_KEY}" "${APP_ID}"
  ${EndIf}
  DetailPrint "应用文件和快捷方式安装完成。请完成向导以启动 Dela。"
!macroend

!macro customUnInstall
  ${IfNot} ${isUpdated}
    DeleteRegValue HKCU "${DELA_RUN_KEY}" "${APP_ID}"
    DeleteRegKey HKCU "Software\Classes\Directory\shell\Dela"
    DeleteRegKey HKCU "Software\Classes\*\shell\Dela"
  ${EndIf}
!macroend
