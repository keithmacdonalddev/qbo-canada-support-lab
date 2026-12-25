# Explicit current-user opt-in. Run from the checkout using pwsh.
[CmdletBinding()]
param([Parameter(Mandatory)][ValidateSet('Install','Status','Pause','Resume','Uninstall','Watch')][string]$Action,
      [string]$NodePath)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$script = Join-Path $PSScriptRoot 'always-on.cjs'
$dir = Join-Path $env:LOCALAPPDATA 'TestDataLab\supervisor'
$marker = Join-Path $dir 'enabled'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$sid = $identity.User.Value
$name = "Test Data Lab - $sid"
if ($Action -eq 'Watch') {
    if (!$NodePath -or !(Test-Path -LiteralPath $NodePath -PathType Leaf)) { throw 'Node is unavailable' }
    $mutex = [Threading.Mutex]::new($false, "Global\TestDataLabWatch-$sid")
    try {
        try { $owned = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned = $true }
        if ($owned) {
            & $NodePath $script watch
            if ($LASTEXITCODE) { throw 'Supervisor stopped unexpectedly' }
        }
    } finally {
        if ($owned) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
    return
}
# A stale task definition or moved executable must never prevent pausing.
$hadMarker = Test-Path -LiteralPath $marker
if ($hadMarker -and (Get-Content -Raw -LiteralPath $marker).Trim() -ne $root) {
    throw 'The supervisor marker belongs to another checkout. Left untouched.'
}
if ($Action -eq 'Pause' -and $hadMarker) {
    Remove-Item -LiteralPath $marker
    Write-Output 'Automatic recovery paused for this checkout.'
}
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
if ($Action -eq 'Status') {
    & $node $script status
    if ($LASTEXITCODE) { throw 'Local status unavailable' }
    return
}
$pwsh = Join-Path $PSHOME 'pwsh.exe'
$arguments = '-NoProfile -NonInteractive -WindowStyle Hidden -File "' + $PSCommandPath + '" -Action Watch -NodePath "' + $node + '"'
$task = Get-ScheduledTask -TaskPath '\' | Where-Object { $_.TaskName -eq $name }
if ($Action -eq 'Pause' -and !$task) { return }
if ($task) {
    $taskUser = $task.Principal.UserId
    if ($taskUser -ne $sid) {
        $taskUser = ([Security.Principal.NTAccount]::new($taskUser)).Translate([Security.Principal.SecurityIdentifier]).Value
    }
}
if ($task -and ($task.Actions.Count -ne 1 -or $task.Actions[0].Execute -ne $pwsh -or
    $task.Actions[0].Arguments -cne $arguments -or $task.Actions[0].WorkingDirectory -ne $root -or
    $taskUser -ne $sid -or $task.Principal.RunLevel -ne 'Limited' -or
    $task.Principal.LogonType -ne 'Interactive' -or $task.Settings.MultipleInstances -ne 'IgnoreNew' -or
    $task.Settings.ExecutionTimeLimit -ne 'PT0S' -or $task.Triggers.Count -ne 2 -or
    !($task.Triggers | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskLogonTrigger' }) -or
    !($task.Triggers | Where-Object { $_.Repetition.Interval -eq 'PT5M' }))) {
    throw 'The existing task does not match this checkout, user and runtime. Left untouched.'
}
if ($Action -eq 'Install') {
    if ($task) { throw 'Task already installed. Use Status or Resume.' }
    if (!(Test-Path -LiteralPath $pwsh) -or !(Test-Path -LiteralPath $script)) { throw 'Use PowerShell 7 from this checkout.' }
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
    if (Test-Path -LiteralPath $marker) { throw 'An earlier activation marker exists. Check its owner before installing.' }
    $launch = New-ScheduledTaskAction -Execute $pwsh -Argument $arguments -WorkingDirectory $root
    $user = New-ScheduledTaskPrincipal -UserId $sid -LogonType Interactive -RunLevel Limited
    $login = New-ScheduledTaskTrigger -AtLogOn -User $identity.Name
    $repair = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(2) -RepetitionInterval (New-TimeSpan -Minutes 5)
    $settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $name -Action $launch -Principal $user -Trigger @($login,$repair) -Settings $settings | Out-Null
} elseif (!$task) { throw 'No matching task is installed.' }
if ($Action -in @('Pause','Uninstall')) {
    if ($Action -eq 'Uninstall') {
        if ($hadMarker) { Remove-Item -LiteralPath $marker }
        Unregister-ScheduledTask -TaskName $name -TaskPath '\' -Confirm:$false
    } else {
        Disable-ScheduledTask -TaskName $name -TaskPath '\' | Out-Null
    }
    Write-Output 'Automatic launch disabled. No stop command was sent to app processes.'
} else {
    try {
        if ($task -and !$task.Settings.Enabled) {
            Enable-ScheduledTask -TaskName $name -TaskPath '\' | Out-Null
        }
        Set-Content -LiteralPath $marker -Value $root -Encoding utf8NoBOM
        Start-ScheduledTask -TaskName $name -TaskPath '\'
    } catch {
        if (!$hadMarker -and (Test-Path -LiteralPath $marker) -and (Get-Content -Raw -LiteralPath $marker).Trim() -eq $root) {
            Remove-Item -LiteralPath $marker
        }
        throw
    }
    Write-Output 'Recovery requested. Use Status to check the result.'
}
