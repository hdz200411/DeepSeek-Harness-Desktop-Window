; DeepSeek Harness 卸载扩展：清除应用注册的开机自启登录项
!macro customUnInstall
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "electron.app.DeepSeek Harness"
!macroend
