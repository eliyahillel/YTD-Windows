; Removing YTD also removes what would stay behind unnoticed: the sign-in profile (it holds a Google account), caches, the
; downloaded yt-dlp, and the panel inside DaVinci Resolve. Settings and the downloads list (%APPDATA%\YTD) stay, and so do
; the user's files. An update runs the old version's uninstaller too, and must touch none of this.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    RMDir /r "$LOCALAPPDATA\YTD"
    ReadEnvStr $0 PROGRAMDATA
    ${if} $0 != ""
      RMDir /r "$0\Blackmagic Design\DaVinci Resolve\Support\Workflow Integration Plugins\com.eliyahillel.ytd"
    ${endIf}
  ${endIf}
!macroend
