# UniversalCollab game helper: runs on the GAMING PC of a 2-PC setup.
# It tells UniversalCollab on the streaming PC when the Steam overlay opens and closes, so the game is covered on
# stream meanwhile. It only reads whether keys and the controller's Guide button are pressed (as any hotkey program
# does) and which program is in front: it does not touch games, Steam or anything else, and sends nothing but
# "overlay open" / "overlay closed" to the streaming PC.
# Made by UniversalCollab (Tools -> Gaming PC helper -> Save the helper). Close this window to stop it.

$ErrorActionPreference = 'Stop'
$Addresses = @(__ADDRESSES__)
$Port = __PORT__
$Token = '__TOKEN__'
$host.UI.RawUI.WindowTitle = 'UniversalCollab game helper'

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class UCGameHelper {
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vKey);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [StructLayout(LayoutKind.Sequential)] public struct Pad { public uint Packet; public ushort Buttons; public byte LT, RT; public short LX, LY, RX, RY; }
  // XInputGetStateEx (ordinal 100) also reports the Guide button.
  [DllImport("xinput1_4.dll", EntryPoint = "#100")] static extern int GetPad(int index, out Pad pad);
  public static bool Down(int vk) { return vk != 0 && (GetAsyncKeyState(vk) & 0x8000) != 0; }
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool IsWow64Process(IntPtr process, out bool wow64);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  // 32-bit games: their modules cannot be listed from here, so they count as games.
  public static bool Is32Bit(int pid) {
    IntPtr h = OpenProcess(0x1000, false, pid);
    if (h == IntPtr.Zero) return false;
    bool w; bool ok = IsWow64Process(h, out w); CloseHandle(h);
    return ok && w;
  }
  public static int Foreground() { uint pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid); return (int)pid; }
  static bool noPads = false; // no XInput on this PC: stop asking
  public static bool Guide() {
    if (noPads) return false;
    for (int i = 0; i < 4; i++) {
      try { Pad p; if (GetPad(i, out p) == 0 && (p.Buttons & 0x0400) != 0) return true; } catch { noPads = true; return false; }
    }
    return false;
  }
}
"@

# Is the program in front a game with the Steam overlay in it? (Steam puts GameOverlayRenderer into those games.)
# When Windows does not let us look (games protected by anti-cheat), it is counted as a game.
$overlayCache = @{}
function Test-SteamGame([int]$procId) {
  if ($overlayCache.ContainsKey($procId)) { return $overlayCache[$procId] }
  $r = $true
  try {
    $p = Get-Process -Id $procId -ErrorAction Stop
    if ($p.ProcessName -match '^(explorer|steamwebhelper|steam|chrome|msedge|firefox|discord|obs64|powershell|cmd|WindowsTerminal)$') { $r = $false }
    elseif ([UCGameHelper]::Is32Bit($procId)) { $r = $true }
    else { $r = [bool]($p.Modules | Where-Object { $_.ModuleName -like 'GameOverlayRenderer*' }) }
  } catch { $r = $true }
  if ($overlayCache.Count -gt 200) { $overlayCache.Clear() }
  $overlayCache[$procId] = $r
  return $r
}

function Send-Json($ws, $value) {
  $bytes = [Text.Encoding]::UTF8.GetBytes(($value | ConvertTo-Json -Compress))
  $seg = New-Object ArraySegment[byte] -ArgumentList (, $bytes)
  [void]$ws.SendAsync($seg, [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).Wait(3000)
}
function Receive-Start($ws, $buffer) {
  $seg = New-Object ArraySegment[byte] -ArgumentList (, $buffer)
  return $ws.ReceiveAsync($seg, [Threading.CancellationToken]::None)
}

# Connects to UniversalCollab: the first address that answers.
function Connect-UC {
  foreach ($a in $Addresses) {
    $ws = New-Object Net.WebSockets.ClientWebSocket
    try {
      if ($ws.ConnectAsync([Uri]"ws://$($a):$Port/", [Threading.CancellationToken]::None).Wait(3000) -and $ws.State -eq 'Open') {
        Send-Json $ws @{ type = 'hello'; token = $Token; name = $env:COMPUTERNAME }
        $buffer = New-Object byte[] 8192
        $t = Receive-Start $ws $buffer
        if ($t.Wait(5000) -and $t.Result.MessageType -eq 'Text') {
          $hello = [Text.Encoding]::UTF8.GetString($buffer, 0, $t.Result.Count) | ConvertFrom-Json
          if ($hello.type -eq 'hello') { return @{ ws = $ws; config = $hello; address = $a } }
        }
      }
    } catch {}
    try { $ws.Dispose() } catch {}
  }
  return $null
}

Write-Host 'UniversalCollab game helper'
Write-Host 'Leave this window open while you play. Close it to stop.'
Write-Host ''
$open = $false
while ($true) {
  $c = Connect-UC
  if (-not $c) {
    Write-Host ("{0:HH:mm:ss}  Cannot reach UniversalCollab on the streaming PC ({1}). Is it open, with Tools -> Gaming PC helper turned on? Trying again..." -f (Get-Date), ($Addresses -join ', '))
    Start-Sleep -Seconds 5
    continue
  }
  $ws = $c.ws
  $mod = [int]$c.config.modifier
  $key = [int]$c.config.key
  $guide = [bool]$c.config.guide
  Write-Host ("{0:HH:mm:ss}  Connected to UniversalCollab at {1}. Watching for the Steam overlay ({2}{3})." -f (Get-Date), $c.address, $c.config.keyName, $(if ($guide) { ' or the controller Guide button' } else { '' }))
  $buffer = New-Object byte[] 8192
  $recv = Receive-Start $ws $buffer
  # The overlay may have been open during a reconnect: say the current state again.
  if ($open) { Send-Json $ws @{ type = 'overlay'; open = $true } }
  $wasCombo = $false; $wasEsc = $false; $wasGuide = $false
  $lastPing = Get-Date
  try {
    while ($ws.State -eq 'Open') {
      if ($recv.IsCompleted) {
        if ($recv.IsFaulted -or $recv.Result.MessageType -eq 'Close') { break }
        $recv = Receive-Start $ws $buffer
      }
      $combo = [UCGameHelper]::Down($key) -and ($mod -eq 0 -or [UCGameHelper]::Down($mod))
      $esc = [UCGameHelper]::Down(0x1B)
      $pad = $guide -and [UCGameHelper]::Guide()
      $change = $null
      if (($combo -and -not $wasCombo) -or ($pad -and -not $wasGuide)) {
        if ($open) { $change = $false }
        elseif (Test-SteamGame ([UCGameHelper]::Foreground())) { $change = $true }
      } elseif ($open -and $esc -and -not $wasEsc) { $change = $false }
      $wasCombo = $combo; $wasEsc = $esc; $wasGuide = $pad
      if ($null -ne $change) {
        $open = $change
        Send-Json $ws @{ type = 'overlay'; open = $open }
        Write-Host ("{0:HH:mm:ss}  Steam overlay {1}: game {2} on stream." -f (Get-Date), $(if ($open) { 'opened' } else { 'closed' }), $(if ($open) { 'covered' } else { 'shown again' }))
      }
      if (((Get-Date) - $lastPing).TotalSeconds -ge 5) { Send-Json $ws @{ type = 'ping'; open = $open }; $lastPing = Get-Date }
      Start-Sleep -Milliseconds 15
    }
  } catch {}
  try { $ws.Dispose() } catch {}
  Write-Host ("{0:HH:mm:ss}  Lost the connection to UniversalCollab. Reconnecting..." -f (Get-Date))
  Start-Sleep -Seconds 2
}
