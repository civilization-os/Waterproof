!macro customHeader
  BrandingText "Waterproof — Local Knowledge Base && MCP Server"
!macroend

!macro customInit
  ; 安装/覆盖前检测后台托盘进程 Waterproof.exe 是否仍在运行，避免文件被占用锁死
  nsExec::ExecToStack 'cmd /c tasklist /FI "IMAGENAME eq Waterproof.exe" /NH | find /I "Waterproof.exe"'
  Pop $0
  Pop $1
  ${If} $0 == 0
    MessageBox MB_OKCANCEL|MB_ICONINFORMATION "检测到 Waterproof 正在后台运行（可能正在提供 MCP 服务）。$\r$\n点击“确定”将自动关闭旧进程并继续安装，点击“取消”退出安装。" IDOK +2
    Abort
    nsExec::Exec 'taskkill /IM "Waterproof.exe" /F /T'
    Sleep 600
  ${EndIf}
!macroend

!macro customInstall
  WriteRegStr SHCTX "Software\Microsoft\Windows\CurrentVersion\App Paths\waterproof-mcp.cmd" "" "$INSTDIR\resources\bin\waterproof-mcp.cmd"
  WriteRegStr SHCTX "Software\Microsoft\Windows\CurrentVersion\App Paths\waterproof-mcp.cmd" "Path" "$INSTDIR\resources\bin"
  WriteRegStr SHCTX "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "Publisher" "Waterproof Contributors"
  WriteRegStr SHCTX "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "Comments" "本地知识库桌面端（支持知识星图、意图消歧、Rerank 与标准 MCP Server）"
  WriteRegStr SHCTX "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr SHCTX "Software\Classes\waterproof" "" "URL:Waterproof Protocol"
  WriteRegStr SHCTX "Software\Classes\waterproof" "URL Protocol" ""
  WriteRegStr SHCTX "Software\Classes\waterproof\DefaultIcon" "" "$INSTDIR\Waterproof.exe,0"
  WriteRegStr SHCTX "Software\Classes\waterproof\shell\open\command" "" '"$INSTDIR\Waterproof.exe" "%1"'
!macroend

!macro customUnInstall
  DeleteRegKey SHCTX "Software\Microsoft\Windows\CurrentVersion\App Paths\waterproof-mcp.cmd"
  DeleteRegKey SHCTX "Software\Classes\waterproof"
!macroend
