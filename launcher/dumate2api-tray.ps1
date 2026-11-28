# dumate2api 托盘启动器（Windows）
#
# 功能：启动服务 / 关闭服务 / 打开管理端 / 完全退出；前台窗口滚动显示管理端进程
# 的实时日志；点关闭按钮隐藏到托盘（服务继续跑）；托盘右键提供同样的功能。
#
# 编码：本文件是 UTF-8 **带 BOM**。PowerShell 5.1 读取无 BOM 的 .ps1 会按
# ANSI 解码，中文全部乱码（甚至解析失败）。这与仓库「新建文件用无 BOM」的
# 约定不同，是 PowerShell 5.1 的硬性要求，别「顺手修正」掉。

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

# Win32 互操作：只为了两件事——
#   1) 把 PowerShell 自带的控制台窗口藏起来（VBS 用 SW_HIDE 启动时本来就没有，
#      但从快捷方式直接跑 .ps1 时会有）；保持界面只有我们自己的窗体。
#   2) **强制显示主窗体**。启动器用 `WScript.Shell.Run cmd, 0, False`（窗口样式 0）
#      是为了不闪控制台，但 Windows 会把 STARTUPINFO 的 SW_HIDE 应用到该进程的
#      **第一次 ShowWindow**——而那一次恰好是 WinForms 显示主窗体。实测症状：
#      服务正常启动、进程活着，但窗口永远不出现（MainWindowHandle = 0）。
#      在 Shown 里再调一次 ShowWindow(SW_SHOW) 即可覆盖掉它。
Add-Type -Namespace Dumate -Name Native -MemberDefinition @'
[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
'@

try {
    $console = [Dumate.Native]::GetConsoleWindow()
    if ($console -ne [IntPtr]::Zero) { [Dumate.Native]::ShowWindow($console, 0) | Out-Null }
} catch { }

$ErrorActionPreference = 'Continue'

# ---------------------------------------------------------------- 常量 / 状态

$script:Root        = Split-Path -Parent $PSScriptRoot
$script:AdminPort   = 9112
$script:AdminUrl    = "http://127.0.0.1:$($script:AdminPort)"
$script:DataDir     = Join-Path $script:Root 'data'
$script:LogAdmin    = Join-Path $script:DataDir 'launcher-9112.log'
$script:IconPath    = Join-Path $script:Root 'assets\dumate2api.ico'

$script:Offsets     = @{}     # 日志文件 -> 已读到的字节偏移
$script:Procs       = @()     # 本应用拉起的 cmd 包装进程（退出时要连子进程一起收）
$script:Exiting     = $false
$script:MaxLogChars = 400000  # 富文本框上限，超了裁掉前半段防止越来越卡
$script:SecretFile  = Join-Path $script:DataDir 'local-secrets.ps1'  # 运营商登录通道密钥（不进 Git）

# ---------------------------------------------------------------- 日志输出

function Add-Log {
    param(
        [string]$Text,
        [ValidateSet('info', 'ok', 'warn', 'err', 'admin')]
        [string]$Kind = 'info'
    )
    if ($null -eq $script:LogBox) { return }
    if (-not $Text) { return }
    $Text = $Text.TrimEnd()
    if (-not $Text) { return }

    $color = switch ($Kind) {
        'ok'      { [System.Drawing.Color]::FromArgb( 80, 200, 120) }
        'warn'    { [System.Drawing.Color]::FromArgb(230, 180,  60) }
        'err'     { [System.Drawing.Color]::FromArgb(240, 100, 100) }
        'admin'   { [System.Drawing.Color]::FromArgb(200, 170, 255) }
        default   { [System.Drawing.Color]::FromArgb(200, 200, 200) }
    }

    $stamp = (Get-Date).ToString('HH:mm:ss')
    $body = if ($Kind -eq 'admin') { $Text } else { "[$stamp] $Text" }

    $script:LogBox.SelectionStart = $script:LogBox.TextLength
    $script:LogBox.SelectionLength = 0
    $script:LogBox.SelectionColor = $color
    $script:LogBox.AppendText($body + "`r`n")

    if ($script:LogBox.TextLength -gt $script:MaxLogChars) {
        $script:LogBox.Select(0, [int]($script:MaxLogChars / 2))
        $script:LogBox.SelectedText = ''
    }
    $script:LogBox.SelectionStart = $script:LogBox.TextLength
    $script:LogBox.ScrollToCaret()
}

# ---------------------------------------------------------------- 端口 / 进程

function Get-PortOwner {
    param([int]$Port)
    foreach ($line in (& netstat -ano 2>$null)) {
        if ($line -notmatch 'LISTENING') { continue }
        if ($line -notmatch ":$Port\s") { continue }
        $parts = @($line -split '\s+' | Where-Object { $_ })
        if ($parts.Count -ge 5) { return [int]$parts[-1] }
    }
    return 0
}

function Get-ProcName {
    param([int]$ProcId)
    try { return (Get-Process -Id $ProcId -ErrorAction Stop).ProcessName } catch { return '' }
}

function Stop-ProcTree {
    param([int]$ProcId)
    if ($ProcId -le 0) { return }
    & taskkill /F /T /PID $ProcId 2>$null | Out-Null
}

function Test-AdminUp   { return (Get-PortOwner $script:AdminPort)   -ne 0 }

# ---------------------------------------------------------------- 启停服务

# 运营商登录通道（电信/联通）的流程密钥。管理端每次调用「获取图片/发送验证码/
# 登录」时用它做 AES-GCM 签发 flow token；未配置时这两个页面只能报「服务未配置」。
# 密钥只经环境变量传给管理端子进程，不落日志（真正的 secret 不进管理端日志，
# 这里只打状态行）。
function Get-CarrierSecrets {
    $secrets = @{}
    try {
        $lines = Get-Content -LiteralPath $script:SecretFile -ErrorAction Stop
        foreach ($line in $lines) {
            # $Matches 是管道级共享的自动变量，在 Where-Object 过滤后再读会
            # 拿到最后一行匹配的名字——必须逐行重新 Match。
            $m = [regex]::Match([string]$line, '^\s*\$env:(DUMATE_(TELECOM|UNICOM)_FLOW_SECRET)\s*=')
            if (-not $m.Success) { continue }
            $name = $m.Groups[1].Value
            $value = ([string]$line -replace '^\s*\$env:[A-Z0-9_]+\s*=\s*', '').Trim()
            if ($value.Length -ge 2 -and $value[0] -eq '"' -and $value[$value.Length - 1] -eq '"') {
                # 双引号里可能出现 $、` 与转义引号；`" 先还原成真正的引号。
                # 值直接经 ProcessStartInfo.EnvironmentVariables 传给子进程，
                # 不需要再套一层引号。
                $value = $value.Substring(1, $value.Length - 2).Replace('`"', '"')
            }
            $secrets[$name] = $value
        }
    } catch { }
    foreach ($name in @('DUMATE_TELECOM_FLOW_SECRET', 'DUMATE_UNICOM_FLOW_SECRET')) {
        if (-not $secrets.ContainsKey($name)) {
            $bytes = New-Object byte[] 32
            [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
            $secrets[$name] = [Convert]::ToBase64String($bytes)
        }
    }
    return $secrets
}

function Save-CarrierSecrets {
    param([hashtable]$Secrets)
    try {
        $header = '# dumate2api 本地机密（托盘启动器生成，勿提交 Git）。'
        $lines = @($header) + @($Secrets.Keys | Sort-Object | ForEach-Object {
            "`$env:$($_) = `"$($Secrets[$_])`""
        })
        [System.IO.File]::WriteAllLines($script:SecretFile, $lines, (New-Object System.Text.UTF8Encoding $false))
    } catch { }
}


function Reset-LogFile {
    param([string]$Path)
    try {
        if (Test-Path $Path) { Remove-Item $Path -Force -ErrorAction Stop }
    } catch { }
    $script:Offsets[$Path] = 0
}

# 用 cmd.exe 的 `>>` 重定向把 node 的输出落到文件；CreateNoWindow 保证不弹窗。
function Start-NodeHidden {
    param(
        [string]$ScriptPath,
        [hashtable]$EnvVars,
        [string]$LogFile
    )
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = $env:ComSpec
    $psi.Arguments = '/c node ' + $ScriptPath + ' >> "' + $LogFile + '" 2>&1'
    $psi.WorkingDirectory = $script:Root
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    if ($EnvVars) {
        foreach ($k in $EnvVars.Keys) { $psi.EnvironmentVariables[$k] = [string]$EnvVars[$k] }
    }
    return [System.Diagnostics.Process]::Start($psi)
}

function Start-Services {
    if ($script:StartingServices) { return }
    $script:StartingServices = $true
    try {
        $adPid = Get-PortOwner $script:AdminPort

        # 预检：端口被非 node 进程占着就放弃，绝不去杀别人的进程
        if ($adPid -ne 0) {
            $name = Get-ProcName $adPid
            if ($name -ne 'node') {
                Add-Log ("端口 {0} 被 {1}(PID {2}) 占用，不是 node，已放弃启动。" -f $script:AdminPort, $name, $adPid) 'err'
                return
            }
            Add-Log '服务已在运行，无需重复启动。' 'warn'
            return
        }

        Reset-LogFile $script:LogAdmin
        $script:Procs = @()

        # 运营商登录通道密钥：首次启动自动生成、落盘 data/local-secrets.ps1
        # （data/ 已 gitignore），之后每次启动复用——密钥若每次重启都换，
        # 正在进行的登录流程（10 分钟 TTL）会因解不开 flow token 而中断。
        $carrier = Get-CarrierSecrets
        if (-not (Test-Path -LiteralPath $script:SecretFile)) { Save-CarrierSecrets $carrier }
        Add-Log "启动管理端 $($script:AdminPort) …"
        $admin = Start-NodeHidden 'src\admin\server.js' @{
            DUMATE_ADMIN_PORT           = $script:AdminPort
            DUMATE_TELECOM_FLOW_SECRET  = $carrier['DUMATE_TELECOM_FLOW_SECRET']
            DUMATE_UNICOM_FLOW_SECRET   = $carrier['DUMATE_UNICOM_FLOW_SECRET']
        } $script:LogAdmin
        if ($admin) { $script:Procs += $admin }

        Start-Sleep -Milliseconds 900

        if (Test-AdminUp) { Add-Log "管理端已监听 $($script:AdminPort)" 'ok' }
        else { Add-Log '管理端未在预期时间内监听，请看上面的日志。' 'warn' }
    } finally {
        $script:StartingServices = $false
        Update-Status
    }
}

function Stop-Services {
    if ($script:StoppingServices) { return }
    $script:StoppingServices = $true
    try {
        Add-Log '正在停止服务 …'
        $procId = Get-PortOwner $script:AdminPort
        if ($procId -ne 0) {
            $name = Get-ProcName $procId
            if ($name -ne 'node') {
                Add-Log ("端口 {0} 被 {1}(PID {2}) 占用，不是我们的进程，未处理。" -f $script:AdminPort, $name, $procId) 'warn'
            } else {
                Add-Log ("停止端口 {0} 上的 node PID {1}" -f $script:AdminPort, $procId) 'warn'
                Stop-ProcTree $procId
            }
        }
        # cmd 包装壳（node 被 /T 连坐杀掉后，壳通常自己就退了；这里兜底）
        foreach ($p in $script:Procs) {
            try { if (-not $p.HasExited) { Stop-ProcTree $p.Id } } catch { }
        }
        $script:Procs = @()

        Start-Sleep -Milliseconds 700
        if (Test-AdminUp) {
            Add-Log '仍有端口在监听，请检查上面的告警。' 'err'
        } else {
            Add-Log '服务已停止。' 'ok'
        }
    } finally {
        $script:StoppingServices = $false
        Update-Status
    }
}

function Open-AdminPage {
    if (-not (Test-AdminUp)) {
        Add-Log "管理端未运行，但仍尝试打开 $($script:AdminUrl)" 'warn'
    }
    try {
        Start-Process $script:AdminUrl | Out-Null
        Add-Log "已在浏览器打开 $($script:AdminUrl)" 'ok'
    } catch {
        Add-Log "打开管理端失败：$($_.Exception.Message)" 'err'
    }
}

function Exit-App {
    if ($script:Exiting) { return }
    Add-Log "完全退出：停止管理端（$($script:AdminPort)）…" 'warn'
    Stop-Services
    $script:Exiting = $true
    try { $script:Tray.Visible = $false; $script:Tray.Dispose() } catch { }
    try { $script:Form.Close() } catch { }
    [System.Windows.Forms.Application]::Exit()
}

# ---------------------------------------------------------------- 日志增量读取

function Read-Log-Delta {
    param([string]$Path)
    if (-not (Test-Path $Path)) { return '' }
    try {
        $len = (Get-Item $Path -ErrorAction Stop).Length
    } catch { return '' }

    if (-not $script:Offsets.ContainsKey($Path)) { $script:Offsets[$Path] = 0 }
    $offset = [long]$script:Offsets[$Path]

    # 文件被截断（重新启动时我们会删除它）→ 从头读
    if ($len -lt $offset) { $offset = 0 }

    if ($len -le $offset) { $script:Offsets[$Path] = $len; return '' }

    try {
        $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open,
                                    [System.IO.FileAccess]::Read,
                                    [System.IO.FileShare]::ReadWrite)
    } catch { return '' }

    try {
        $fs.Position = $offset
        $count = [int]($len - $offset)
        $buf = New-Object byte[] $count
        $read = $fs.Read($buf, 0, $count)
        if ($read -le 0) { return '' }
        $script:Offsets[$Path] = $offset + $read
        return [System.Text.Encoding]::UTF8.GetString($buf, 0, $read)
    } catch {
        return ''
    } finally {
        $fs.Close()
    }
}

function Pump-Logs {
    $delta = Read-Log-Delta $script:LogAdmin
    if ($delta) { foreach ($line in ($delta -split "`r?`n")) { if ($line.Trim()) { Add-Log $line 'admin' } } }
}

# ---------------------------------------------------------------- 界面

$script:Form = New-Object System.Windows.Forms.Form
$script:Form.Text = '飞星阁控制台 · 管理端 9112'
$script:Form.Size = New-Object System.Drawing.Size(860, 560)
$script:Form.MinimumSize = New-Object System.Drawing.Size(640, 400)
$script:Form.StartPosition = 'CenterScreen'
$script:Form.BackColor = [System.Drawing.Color]::FromArgb(24, 26, 30)
$script:Form.ForeColor = [System.Drawing.Color]::FromArgb(225, 228, 232)
$script:Form.Font = New-Object System.Drawing.Font('Microsoft YaHei UI', 9)
if (Test-Path $script:IconPath) {
    try { $script:Form.Icon = New-Object System.Drawing.Icon($script:IconPath) } catch { }
}

# ---- 顶部按钮条
$panel = New-Object System.Windows.Forms.FlowLayoutPanel
$panel.Dock = 'Top'
$panel.Height = 46
$panel.Padding = New-Object System.Windows.Forms.Padding(10, 8, 10, 6)
$panel.BackColor = [System.Drawing.Color]::FromArgb(32, 35, 40)
$script:Form.Controls.Add($panel)

function New-Button {
    param([string]$Text, [int]$Width, [scriptblock]$OnClick)
    $b = New-Object System.Windows.Forms.Button
    $b.Text = $Text
    $b.Width = $Width
    $b.Height = 28
    $b.FlatStyle = 'Flat'
    $b.BackColor = [System.Drawing.Color]::FromArgb(52, 57, 65)
    $b.ForeColor = [System.Drawing.Color]::FromArgb(230, 232, 236)
    $b.FlatAppearance.BorderColor = [System.Drawing.Color]::FromArgb(70, 76, 86)
    $b.Margin = New-Object System.Windows.Forms.Padding(0, 0, 8, 0)
    $b.add_Click($OnClick)
    $panel.Controls.Add($b)
    return $b
}

$script:BtnStart = New-Button '启动服务' 92 { Start-Services }
$script:BtnStop  = New-Button '关闭服务' 92 { Stop-Services }
$script:BtnAdmin = New-Button '打开管理端' 104 { Open-AdminPage }
$script:BtnClear = New-Button '清空日志' 92 { $script:LogBox.Clear() }
$script:BtnExit  = New-Button '完全退出' 92 { Exit-App }

# ---- 状态栏（贴底）
$status = New-Object System.Windows.Forms.Label
$status.Dock = 'Bottom'
$status.Height = 26
$status.TextAlign = 'MiddleLeft'
$status.Padding = New-Object System.Windows.Forms.Padding(12, 0, 0, 0)
$status.BackColor = [System.Drawing.Color]::FromArgb(32, 35, 40)
$status.ForeColor = [System.Drawing.Color]::FromArgb(170, 176, 186)
$script:Form.Controls.Add($status)
$script:StatusLabel = $status

# ---- 日志区
$script:LogBox = New-Object System.Windows.Forms.RichTextBox
$script:LogBox.Dock = 'Fill'
$script:LogBox.ReadOnly = $true
$script:LogBox.BackColor = [System.Drawing.Color]::FromArgb(18, 20, 24)
$script:LogBox.ForeColor = [System.Drawing.Color]::FromArgb(200, 206, 214)
$script:LogBox.BorderStyle = 'None'
$script:LogBox.Font = New-Object System.Drawing.Font('Consolas', 9)
$script:LogBox.WordWrap = $true
$script:LogBox.HideSelection = $false
$script:Form.Controls.Add($script:LogBox)
$script:LogBox.BringToFront()

function Update-Status {
    if ($null -eq $script:StatusLabel) { return }
    $ad = if (Test-AdminUp) { "管理端 $($script:AdminPort)：运行中" } else { "管理端 $($script:AdminPort)：已停止" }
    $script:StatusLabel.Text = "$ad　|　关闭窗口 = 收进托盘"

    if ($null -ne $script:BtnStart) {
        $script:BtnStart.Enabled = -not (Test-AdminUp)
        $script:BtnStop.Enabled = (Test-AdminUp)
    }
}

# ---------------------------------------------------------------- 托盘

$script:Tray = New-Object System.Windows.Forms.NotifyIcon
if (Test-Path $script:IconPath) {
    try { $script:Tray.Icon = New-Object System.Drawing.Icon($script:IconPath) } catch { }
}
if ($null -eq $script:Tray.Icon) { $script:Tray.Icon = [System.Drawing.SystemIcons]::Application }
$script:Tray.Text = '飞星阁控制台'
$script:Tray.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
function New-MenuItem {
    param([string]$Text, [scriptblock]$OnClick)
    $mi = New-Object System.Windows.Forms.ToolStripMenuItem
    $mi.Text = $Text
    $mi.add_Click($OnClick)
    $menu.Items.Add($mi) | Out-Null
    return $mi
}
$null = New-MenuItem '显示窗口' { Show-Window }
$null = New-MenuItem '启动服务' { Start-Services }
$null = New-MenuItem '关闭服务' { Stop-Services }
$null = New-MenuItem '打开管理端页面' { Open-AdminPage }
$null = $menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
$null = New-MenuItem '完全退出' { Exit-App }
$script:Tray.ContextMenuStrip = $menu

function Show-Window {
    $script:Form.Show()
    $script:Form.WindowState = 'Normal'
    $script:Form.Activate()
    $script:Form.BringToFront()
}

$script:Tray.add_MouseDoubleClick({ Show-Window })

# 点关闭按钮 = 收进托盘（服务继续跑），退出只能走「完全退出」
$script:Form.add_FormClosing({
    param($sender, $e)
    if (-not $script:Exiting) {
        $e.Cancel = $true
        $script:Form.Hide()
        $script:Tray.ShowBalloonTip(2000, '飞星阁控制台仍在后台运行',
            '服务未停止。右键托盘图标可重新打开或退出。',
            [System.Windows.Forms.ToolTipIcon]::Info)
    }
})

# 覆盖 STARTUPINFO 的 SW_HIDE（见文件顶部 Native 注释）
$script:Form.add_Shown({
    try {
        [Dumate.Native]::ShowWindow($script:Form.Handle, 5) | Out-Null   # SW_SHOW = 5
        [Dumate.Native]::SetForegroundWindow($script:Form.Handle) | Out-Null
    } catch { }
})

# ---------------------------------------------------------------- 定时器

$script:PumpTimer = New-Object System.Windows.Forms.Timer
$script:PumpTimer.Interval = 700
$script:PumpTimer.add_Tick({
    Pump-Logs
    Update-Status
})
$script:PumpTimer.Start()

# ---------------------------------------------------------------- 启动

Add-Log '＝ 飞星阁控制台 ＝' 'ok'
Add-Log '关闭窗口只是收进托盘，服务继续运行；要停服务请点「关闭服务」或「完全退出」。' 'info'

if (Test-AdminUp) {
    Add-Log '检测到管理端已在运行，直接接管控制（本次启动之前的日志不会被显示）。' 'warn'
} else {
    Add-Log '开始启动服务 …'
    Start-Services
}

Update-Status
[System.Windows.Forms.Application]::Run($script:Form)
$script:PumpTimer.Stop()
try { $script:Tray.Visible = $false; $script:Tray.Dispose() } catch { }
