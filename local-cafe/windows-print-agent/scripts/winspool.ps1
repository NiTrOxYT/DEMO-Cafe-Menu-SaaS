param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("status", "list", "print")]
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
        if ($exact) { return $exact }
        $partial = $printers | Where-Object { $_.Name -ilike "*$RequestedName*" } | Select-Object -First 1
        if ($partial) { return $partial }
        return $null
    }

    # Prefer USB / Thermal / POS / 80mm printers, then default printer
    $thermal = $printers | Where-Object {
        $_.PortName -match '^(USB|TMUSB|ESDPRT)' -or
        $_.Name -match '(?i)(80mm|thermal|pos|receipt|epson|tvs|rugtek|xprinter|star|bixolon)'
    } | Select-Object -First 1
    if ($thermal) { return $thermal }

    $default = $printers | Where-Object { $_.Default -eq $true } | Select-Object -First 1
    if ($default) { return $default }
    return $printers[0]
}

function Test-PrinterOnline($Printer) {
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

    if ($isUsb) {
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

if ($Action -eq "list") {
    $all = @(Get-CimInstance -ClassName Win32_Printer -ErrorAction SilentlyContinue | ForEach-Object {
        $check = Test-PrinterOnline $_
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
    @{ printers = $all } | ConvertTo-Json -Depth 4 -Compress
    exit 0
}

$target = Resolve-TargetPrinter $PrinterName
$statusCheck = Test-PrinterOnline $target

if ($Action -eq "status") {
    @{
        online = [bool]$statusCheck.online
        reason = $statusCheck.reason
        printerName = if ($target) { $target.Name } else { $PrinterName }
        portName = if ($target) { $target.PortName } else { $null }
        driverName = if ($target) { $target.DriverName } else { $null }
    } | ConvertTo-Json -Depth 3 -Compress
    exit 0
}

if ($Action -eq "print") {
    if ($null -eq $target) {
        @{ ok = $false; error = "Configured printer '$PrinterName' was not found." } | ConvertTo-Json -Compress
        exit 0
    }
    if (-not $statusCheck.online) {
        @{ ok = $false; error = "Printer '$($target.Name)' is offline: $($statusCheck.reason)" } | ConvertTo-Json -Compress
        exit 0
    }
    if ([string]::IsNullOrWhiteSpace($PayloadFile) -or -not (Test-Path -LiteralPath $PayloadFile)) {
        @{ ok = $false; error = "Payload file missing: $PayloadFile" } | ConvertTo-Json -Compress
        exit 0
    }

    $bytes = [System.IO.File]::ReadAllBytes($PayloadFile)
    if ($bytes.Length -eq 0) {
        @{ ok = $false; error = "Payload file is empty." } | ConvertTo-Json -Compress
        exit 0
    }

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

    public static void SendBytes(string printerName, byte[] data, string docName) {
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
                    IntPtr unmanaged = Marshal.AllocCoTaskMem(data.Length);
                    try {
                        Marshal.Copy(data, 0, unmanaged, data.Length);
                        int written = 0;
                        if (!WritePrinter(hPrinter, unmanaged, data.Length, out written) || written != data.Length) {
                            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "WritePrinter failed");
                        }
                    } finally {
                        Marshal.FreeCoTaskMem(unmanaged);
                    }
                } finally {
                    EndPagePrinter(hPrinter);
                }
            } finally {
                EndDocPrinter(hPrinter);
            }
        } finally {
            ClosePrinter(hPrinter);
        }
    }
}
"@

    [RawPrinterHelper]::SendBytes($target.Name, $bytes, $DocName)
    @{
        ok = $true
        printerName = $target.Name
        bytesWritten = $bytes.Length
    } | ConvertTo-Json -Depth 3 -Compress
    exit 0
}
