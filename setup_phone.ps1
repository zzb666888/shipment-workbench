param([switch]$LocalOnly)
$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
if (-not $LocalOnly -and -not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Run the phone network setup as administrator.'
}
$private=@(Get-NetConnectionProfile | Where-Object NetworkCategory -eq 'Private' | Select-Object -ExpandProperty InterfaceIndex)
$all=@(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.AddressState -eq 'Preferred' -and $_.IPAddress -notlike '169.254.*' })
$lan=$all | Where-Object { ($_.InterfaceIndex -in $private) -and $_.IPAddress -match '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.)' -and $_.InterfaceAlias -notmatch 'NetBird|VPN|virtual' } | Sort-Object -Property @{Expression={if($_.InterfaceAlias -match 'WLAN|Wi-Fi'){0}else{1}}} | Select-Object -First 1
if (-not $lan) { throw 'No Private Wi-Fi or Ethernet. Check Windows network type.' }
$mesh=$all | Where-Object { $_.IPAddress -match '^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.' -and $_.InterfaceAlias -match '^wt0$|netbird' } | Select-Object -First 1
$entries=@("$($lan.IPAddress)/$($lan.PrefixLength)")
if($mesh){$entries+="$($mesh.IPAddress)/16"}
$runtime=(Get-Command python.exe).Source
& $runtime -B -X utf8 pocket_gateway.py --configure @entries
if ($LASTEXITCODE -ne 0) { throw 'Could not configure local certificates.' }
if (-not $LocalOnly) {
foreach($pair in @(@{key='LAN';item=$lan},@{key='NetBird';item=$mesh})){
    $name='SWB-Pocket-'+$pair.key
    $item=$pair.item
    $existing=Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
    if(-not $item){if($existing){Disable-NetFirewallRule -Name $name | Out-Null};continue}
    $range=if($pair.key -eq 'LAN'){'LocalSubnet'}else{($item.IPAddress.Split('.')[0..1] -join '.')+'.0.0/16'}
    $profiles=if($pair.key -eq 'LAN'){'Private'}else{'Any'}
    $ports=if($pair.key -eq 'LAN'){@(18728,18729)}else{@(18728)}
    $params=@{Name=$name;Direction='Inbound';Action='Allow';Protocol='TCP';LocalPort=$ports;LocalAddress=$item.IPAddress;RemoteAddress=$range;Profile=$profiles;InterfaceAlias=$item.InterfaceAlias;Enabled='True'}
    if($existing){Set-NetFirewallRule @params | Out-Null}else{New-NetFirewallRule @params -DisplayName $name | Out-Null}
}
}
if ($LocalOnly) {
    $program=(Get-Command pythonw.exe).Source
    $startFolder=[Environment]::GetFolderPath('Startup')
    $link=Join-Path $startFolder 'SWB-Pocket-Sync.lnk'
    $shell=New-Object -ComObject WScript.Shell
    $shortcut=$shell.CreateShortcut($link)
    if ((Test-Path -LiteralPath $link) -and ($shortcut.WorkingDirectory -ne $PSScriptRoot)) {throw 'Unexpected shortcut, existing file preserved.'}
    $shortcut.TargetPath=$program
    $shortcut.Arguments='-B -X utf8 pocket_gateway.py'
    $shortcut.WorkingDirectory=$PSScriptRoot
    $shortcut.Description='SWB iPhone sync'
    $shortcut.Save()
    Start-Process -FilePath $program -ArgumentList '-B','-X','utf8','pocket_gateway.py' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
}
Write-Output ('LAN configured: '+$lan.IPAddress)
if ($LocalOnly) {Write-Output 'Firewall unchanged. Check network access before pairing.'}
if($mesh){Write-Output ('NetBird ready: '+$mesh.IPAddress)}else{Write-Output 'NetBird not connected. Re-run after connecting NetBird.'}
