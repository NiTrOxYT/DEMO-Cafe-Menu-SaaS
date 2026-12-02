param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("status", "list", "print", "worker")]
    [string]$Action,

    [string]$PrinterName = "",
    [string]$PayloadFile = "",
    [string]$DocName = "LocalCafe Print Agent Job"
)

$ErrorActionPreference = "Stop"

function Resolve-TargetPrinter([string]$RequestedName) {
    $printers = @(Get-CimInstance -ClassName Win32_Printer -ErrorAction SilentlyContinue)
    if ($printers.Count -eq 0) {
        return $null
    }

    if (-not [string]::IsNullOrWhiteSpace($RequestedName) -and $RequestedName -ne "auto") {
        $exact = $printers | Where-Object { $_.Name -ieq $RequestedName } | Select-Object -First 1
        if ($exact) {
            $exactCheck = Test-PrinterOnline $exact $true
            if ($exactCheck.online) { return $exact }
        }

        # If exact printer is offline/unplugged (e.g. Windows created "POS80 (1)" on another USB port),
        # prefer an online sibling matching the requested name before falling back to the offline queue.
        $partialMatches = @($printers | Where-Object { $_.Name -ilike "*$RequestedName*" })
        foreach ($candidate in $partialMatches) {
            $candCheck = Test-PrinterOnline $candidate $true
            if ($candCheck.online) { return $candidate }
        }

        if ($exact) { return $exact }
        if ($partialMatches.Count -gt 0) { return $partialMatches[0] }
        return $null
    }

    # Prefer online USB / Thermal / POS / 80mm printers, then any matching thermal printer, then default
    $thermalMatches = @($printers | Where-Object {
        $_.PortName -match '^(USB|TMUSB|ESDPRT)' -or
        $_.Name -match '(?i)(80mm|thermal|pos|receipt|epson|tvs|rugtek|xprinter|star|bixolon)'
    })
    foreach ($candidate in $thermalMatches) {
        $candCheck = Test-PrinterOnline $candidate $true
        if ($candCheck.online) { return $candidate }
    }
    if ($thermalMatches.Count -gt 0) { return $thermalMatches[0] }

    $default = $printers | Where-Object { $_.Default -eq $true } | Select-Object -First 1
    if ($default) { return $default }
    return $printers[0]
}

function Test-PrinterOnline($Printer, [bool]$CheckUsbPnp = $true) {
    if ($null -eq $Printer) {
        return @{ online = $false; usbConnected = $false; reason = "Printer not found in Windows Printers & Scanners" }
    }

    $isUsb = ($Printer.PortName -match '^USB')
    if ($Printer.WorkOffline -eq $true) {
        return @{ online = $false; usbConnected = (-not $isUsb); reason = "Printer is set to Work Offline in Windows" }
    }

    # Win32_Printer PrinterStatus: 3=Idle, 4=Printing, 5=Warmup, 7=Offline
    if ($Printer.PrinterStatus -eq 7) {
        return @{ online = $false; usbConnected = (-not $isUsb); reason = "Windows Spooler reports printer offline" }
    }

    if ($isUsb -and $CheckUsbPnp) {
        $usbPrintDevices = @(Get-CimInstance -ClassName Win32_PnPEntity -ErrorAction SilentlyContinue | Where-Object {
            ($_.PNPDeviceID -match '^USBPRINT\\') -or ($_.Service -eq 'usbprint')
        })
        $hasOkUsb = ($usbPrintDevices | Where-Object { $_.Status -eq 'OK' } | Measure-Object).Count -gt 0
        if (-not $hasOkUsb) {
            return @{ online = $false; usbConnected = $false; reason = "USB printer cable disconnected or USBPRINT device not ready" }
        }
    }

    return @{ online = $true; usbConnected = $true; reason = "Ready" }
}

function Ensure-RawPrinterHelper {
    if (-not ("RawPrinterHelper" -as [type])) {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public class RawPrinterHelper {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOCINFOW {
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct JOB_INFO_1 {
        public int JobId;
        [MarshalAs(UnmanagedType.LPWStr)] public string pPrinterName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pMachineName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pUserName;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDocument;
        [MarshalAs(UnmanagedType.LPWStr)] public string pDatatype;
        [MarshalAs(UnmanagedType.LPWStr)] public string pStatus;
        public int Status;
        public int Priority;
        public int Position;
        public int TotalPages;
        public int PagesPrinted;
        public SYSTEMTIME Submitted;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SYSTEMTIME {
        public short wYear;
        public short wMonth;
        public short wDayOfWeek;
        public short wDay;
        public short wHour;
        public short wMinute;
        public short wSecond;
        public short wMilliseconds;
    }

    private const int JOB_STATUS_PAUSED            = 0x00000001;
    private const int JOB_STATUS_ERROR             = 0x00000002;
    private const int JOB_STATUS_OFFLINE           = 0x00000020;
    private const int JOB_STATUS_PAPEROUT          = 0x00000040;
    private const int JOB_STATUS_PRINTED           = 0x00000080;
    private const int JOB_STATUS_DELETED           = 0x00000100;
    private const int JOB_STATUS_BLOCKED_DEVQ      = 0x00000200;
    private const int JOB_STATUS_USER_INTERVENTION = 0x00000400;
    private const int JOB_CONTROL_DELETE           = 5;
    private const int ERROR_INSUFFICIENT_BUFFER    = 122;
    private const int ERROR_INVALID_PARAMETER      = 87;

    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool OpenPrinter(string src, out IntPtr hPrinter, IntPtr pd);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool ClosePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern int StartDocPrinter(IntPtr hPrinter, int level, [In, MarshalAs(UnmanagedType.LPStruct)] DOCINFOW di);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool EndDocPrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool StartPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool EndPagePrinter(IntPtr hPrinter);

    [DllImport("winspool.drv", SetLastError = true)]
    public static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

    [DllImport("winspool.drv", EntryPoint = "GetJobW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool GetJob(IntPtr hPrinter, int JobId, int Level, IntPtr pJob, int cbBuf, out int pcbNeeded);

    [DllImport("winspool.drv", EntryPoint = "SetJobW", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool SetJob(IntPtr hPrinter, int JobId, int Level, IntPtr pJob, int Command);

    private static string DescribeJobFailure(int status) {
        if ((status & JOB_STATUS_PAPEROUT) != 0) return "Printer is out of paper";
        if ((status & JOB_STATUS_OFFLINE) != 0) return "Printer is offline in Windows spooler";
        if ((status & JOB_STATUS_PAUSED) != 0) return "Printer queue is paused in Windows";
        if ((status & JOB_STATUS_USER_INTERVENTION) != 0) return "Printer requires manual attention";
        if ((status & JOB_STATUS_BLOCKED_DEVQ) != 0) return "Printer driver blocked the print job";
        if ((status & JOB_STATUS_ERROR) != 0) return "Windows spooler reported a USB/printer error";
        return "Spooler job error (0x" + status.ToString("X") + ")";
    }

    private static bool TryGetJobStatus(IntPtr hPrinter, int jobId, out int status, out bool exists) {
        status = 0;
        exists = false;
        int needed = 0;
        GetJob(hPrinter, jobId, 1, IntPtr.Zero, 0, out needed);
        int err = Marshal.GetLastWin32Error();
        if (err == ERROR_INVALID_PARAMETER || needed <= 0) {
            return true;
        }
        if (err != ERROR_INSUFFICIENT_BUFFER) {
            return false;
        }

        IntPtr buf = Marshal.AllocHGlobal(needed);
        try {
            int cbNeeded2 = 0;
            if (!GetJob(hPrinter, jobId, 1, buf, needed, out cbNeeded2)) {
                int err2 = Marshal.GetLastWin32Error();
                if (err2 == ERROR_INVALID_PARAMETER) {
                    return true;
                }
                return false;
            }
            JOB_INFO_1 info = (JOB_INFO_1)Marshal.PtrToStructure(buf, typeof(JOB_INFO_1));
            status = info.Status;
            exists = true;
            return true;
        } finally {
            Marshal.FreeHGlobal(buf);
        }
    }

    private static void WriteRawChunks(IntPtr hPrinter, byte[] data) {
        const int chunkSize = 4096;
        int offset = 0;
        while (offset < data.Length) {
            int count = Math.Min(chunkSize, data.Length - offset);
            IntPtr unmanaged = Marshal.AllocCoTaskMem(count);
            try {
                Marshal.Copy(data, offset, unmanaged, count);
                int written = 0;
                if (!WritePrinter(hPrinter, unmanaged, count, out written) || written != count) {
                    throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "WritePrinter failed");
                }
            } finally {
                Marshal.FreeCoTaskMem(unmanaged);
            }
            offset += count;
            if (offset < data.Length) {
                System.Threading.Thread.Sleep(5);
            }
        }
    }

    private static void WaitForSpoolJobDelivery(IntPtr hPrinter, int jobId, int timeoutMs) {
        var sw = System.Diagnostics.Stopwatch.StartNew();
        int failureFlags = JOB_STATUS_ERROR | JOB_STATUS_OFFLINE | JOB_STATUS_PAPEROUT |
                           JOB_STATUS_PAUSED | JOB_STATUS_BLOCKED_DEVQ | JOB_STATUS_USER_INTERVENTION;
        int errorStreak = 0;

        while (sw.ElapsedMilliseconds < timeoutMs) {
            int status = 0;
            bool exists = false;
            if (!TryGetJobStatus(hPrinter, jobId, out status, out exists)) {
                return;
            }
            if (!exists || (status & (JOB_STATUS_PRINTED | JOB_STATUS_DELETED)) != 0) {
                return;
            }
            if ((status & failureFlags) != 0) {
                errorStreak++;
                if (errorStreak >= 3) {
                    SetJob(hPrinter, jobId, 0, IntPtr.Zero, JOB_CONTROL_DELETE);
                    throw new Exception(DescribeJobFailure(status));
                }
            } else {
                errorStreak = 0;
            }
            System.Threading.Thread.Sleep(75);
        }

        // Job remained stuck in spooler queue beyond timeout; delete so it cannot ghost-print later
        SetJob(hPrinter, jobId, 0, IntPtr.Zero, JOB_CONTROL_DELETE);
        throw new Exception("Windows spooler did not finish delivering print job to USB printer in time");
    }

    public static void SendWakePulse(string printerName) {
        // Silent 0-paper-feed USB wake + ESC @ reset to wake idle USBPRINT bulk-OUT pipes before the real receipt
        byte[] wake = new byte[] { 0x00, 0x00, 0x00, 0x00, 0x1B, 0x40 };
        IntPtr hPrinter = IntPtr.Zero;
        if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "OpenPrinter failed during USB wake-up");
        }
        try {
            var di = new DOCINFOW { pDocName = "LocalCafe USB Wake", pDataType = "RAW" };
            int jobId = StartDocPrinter(hPrinter, 1, di);
            if (jobId <= 0) {
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "StartDocPrinter failed during USB wake-up");
            }
            try {
                if (!StartPagePrinter(hPrinter)) {
                    throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "StartPagePrinter failed during USB wake-up");
                }
                try {
                    WriteRawChunks(hPrinter, wake);
                } finally {
                    EndPagePrinter(hPrinter);
                }
            } finally {
                EndDocPrinter(hPrinter);
            }
            WaitForSpoolJobDelivery(hPrinter, jobId, 3000);
            System.Threading.Thread.Sleep(120);
        } finally {
            ClosePrinter(hPrinter);
        }
    }

    public static void SendBytes(string printerName, byte[] data, string docName, int verifyTimeoutMs) {
        IntPtr hPrinter = IntPtr.Zero;
        if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) {
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "OpenPrinter failed");
        }
        try {
            var di = new DOCINFOW { pDocName = docName, pDataType = "RAW" };
            int jobId = StartDocPrinter(hPrinter, 1, di);
            if (jobId <= 0) {
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "StartDocPrinter failed");
            }
            try {
                if (!StartPagePrinter(hPrinter)) {
                    throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "StartPagePrinter failed");
                }
                try {
                    WriteRawChunks(hPrinter, data);
                } finally {
                    EndPagePrinter(hPrinter);
                }
            } finally {
                EndDocPrinter(hPrinter);
            }
            WaitForSpoolJobDelivery(hPrinter, jobId, verifyTimeoutMs);
        } finally {
            ClosePrinter(hPrinter);
        }
    }
}
"@
    }
}

$script:LastPrintSentUtc = [DateTime]::MinValue

function Invoke-WinspoolAction([string]$Act, [string]$ReqPrinter, [string]$ReqPayloadFile, [string]$ReqDocName) {
    if ($Act -eq "list") {
        $all = @(Get-CimInstance -ClassName Win32_Printer -ErrorAction SilentlyContinue | ForEach-Object {
            $check = Test-PrinterOnline $_ $true
            @{
                name = $_.Name
                portName = $_.PortName
                driverName = $_.DriverName
                isDefault = [bool]$_.Default
                workOffline = [bool]$_.WorkOffline
                printerStatus = [int]$_.PrinterStatus
                usbConnected = [bool]$check.usbConnected
                online = [bool]$check.online
                reason = $check.reason
            }
        })
        return @{ printers = $all }
    }

    $target = Resolve-TargetPrinter $ReqPrinter

    if ($Act -eq "status") {
        $statusCheck = Test-PrinterOnline $target $true
        return @{
            online = [bool]$statusCheck.online
            reason = $statusCheck.reason
            printerName = if ($target) { $target.Name } else { $ReqPrinter }
            portName = if ($target) { $target.PortName } else { $null }
            driverName = if ($target) { $target.DriverName } else { $null }
        }
    }

    if ($Act -eq "print") {
        if ($null -eq $target) {
            return @{ ok = $false; error = "Configured printer '$ReqPrinter' was not found." }
        }
        $statusCheck = Test-PrinterOnline $target $true
        if (-not $statusCheck.online) {
            return @{ ok = $false; error = "Printer '$($target.Name)' is offline: $($statusCheck.reason)" }
        }
        if ([string]::IsNullOrWhiteSpace($ReqPayloadFile) -or -not (Test-Path -LiteralPath $ReqPayloadFile)) {
            return @{ ok = $false; error = "Payload file missing: $ReqPayloadFile" }
        }

        $bytes = [System.IO.File]::ReadAllBytes($ReqPayloadFile)
        if ($bytes.Length -eq 0) {
            return @{ ok = $false; error = "Payload file is empty." }
        }

        Ensure-RawPrinterHelper
        try {
            $idleSeconds = ([DateTime]::UtcNow - $script:LastPrintSentUtc).TotalSeconds
            $isUsbPort = ($target.PortName -match '^(USB|TMUSB|ESDPRT)')
            if ($isUsbPort -and $idleSeconds -ge 6) {
                [RawPrinterHelper]::SendWakePulse($target.Name)
            }

            [RawPrinterHelper]::SendBytes($target.Name, $bytes, $ReqDocName, 10000)
            $script:LastPrintSentUtc = [DateTime]::UtcNow
            return @{
                ok = $true
                printerName = $target.Name
                bytesWritten = $bytes.Length
            }
        } catch {
            return @{
                ok = $false
                printerName = $target.Name
                error = $_.Exception.Message
            }
        }
    }

    return @{ ok = $false; error = "Unknown action: $Act" }
}

if ($Action -eq "worker") {
    Ensure-RawPrinterHelper
    [Console]::Out.WriteLine('{"ready":true}')
    [Console]::Out.Flush()

    while ($null -ne ($line = [Console]::In.ReadLine())) {
        if ([string]::IsNullOrWhiteSpace($line)) { continue }
        $reqId = $null
        try {
            $req = $line | ConvertFrom-Json
            $reqId = $req.id
            $reqPrinter = if ($req.printerName) { [string]$req.printerName } else { "" }
            $reqPayload = if ($req.payloadFile) { [string]$req.payloadFile } else { "" }
            $reqDoc = if ($req.docName) { [string]$req.docName } else { $DocName }
            $res = Invoke-WinspoolAction ([string]$req.action) $reqPrinter $reqPayload $reqDoc
            $out = @{ id = $reqId; result = $res } | ConvertTo-Json -Depth 5 -Compress
            [Console]::Out.WriteLine($out)
            [Console]::Out.Flush()
        } catch {
            $errOut = @{ id = $reqId; error = $_.Exception.Message } | ConvertTo-Json -Depth 3 -Compress
            [Console]::Out.WriteLine($errOut)
            [Console]::Out.Flush()
        }
    }
    exit 0
}

$singleResult = Invoke-WinspoolAction $Action $PrinterName $PayloadFile $DocName
$singleResult | ConvertTo-Json -Depth 5 -Compress
exit 0
