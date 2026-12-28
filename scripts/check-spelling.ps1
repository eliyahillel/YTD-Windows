# On a throwaway Windows: does a program change the user's own spelling words (%APPDATA%\Microsoft\Spelling\<language>)?
param([string]$Exe, [string]$Arguments = '', [string]$Name)
$root = "$env:APPDATA\Microsoft\Spelling"
$enc = New-Object System.Text.UnicodeEncoding($false, $true)
foreach ($l in 'en-US', 'he-IL', 'he') {
    New-Item -ItemType Directory -Force "$root\$l" | Out-Null
    foreach ($f in 'dic', 'exc', 'acl') { [IO.File]::WriteAllText("$root\$l\default.$f", $(if ($f -eq 'acl') { "teh|the`r`nytdword|ytd`r`n" } else { "ytdwordone`r`nytdwordtwo`r`n" }), $enc) }
}
function Look { Get-ChildItem $root -Recurse -File | Sort-Object FullName | ForEach-Object { "$($_.FullName.Substring($root.Length)) $($_.Length) bytes $($_.LastWriteTime.ToString('HH:mm:ss.fff')) $((Get-FileHash $_.FullName).Hash.Substring(0,8))" } }
Start-Sleep 3
$before = Look
if ($Exe) { if ($Arguments) { $p = Start-Process $Exe $Arguments -PassThru } else { $p = Start-Process $Exe -PassThru } }
Start-Sleep 25
Get-Process | Where-Object { $_.Path -eq $Exe } | Stop-Process -Force -ErrorAction SilentlyContinue
if ($p) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
Start-Sleep 3
$after = Look
"##### $Name"
$d = Compare-Object $before $after
if ($d) { $d | ForEach-Object { "$($_.SideIndicator) $($_.InputObject)" } } else { 'nothing changed' }
