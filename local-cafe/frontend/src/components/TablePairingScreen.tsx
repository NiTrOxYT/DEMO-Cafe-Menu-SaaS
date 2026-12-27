import { useEffect, useRef, useState } from "react";
import {
  Camera,
  CheckCircle2,
  QrCode,
  Search,
  ShoppingBag,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { gsap, prefersReducedMotion, useGSAP } from "@/lib/gsap";
import CodeSlots from "@/components/CodeSlots";

interface TablePairingScreenProps {
  tableNumber: string;
  restaurantName: string;
  membersCount: number;
  joinCode: string;
  onJoinCodeChange: (code: string) => void;
  joinCodeError: string | null;
  onClearError: () => void;
  isJoining: boolean;
  onSubmitCode: (overrideCode?: string) => Promise<void> | void;
  onSwitchTable: () => void;
}

function parseScannedPairingPayload(rawValue: string, expectedTable: string): { code?: string; error?: string } {
  const trimmed = rawValue.trim();
  if (!trimmed) return {};

  if (/^\d{4}$/.test(trimmed)) {
    return { code: trimmed };
  }

  try {
    const url = new URL(trimmed, window.location.origin);
    const scannedTable = url.searchParams.get("table")?.trim();
    const scannedJoin = url.searchParams.get("join")?.replace(/\D/g, "").slice(0, 4);

    if (scannedTable && expectedTable && scannedTable !== expectedTable) {
      return {
        error: `That QR is for Table ${scannedTable}. Scan the QR from Table ${expectedTable} instead.`,
      };
    }

    if (scannedJoin && scannedJoin.length === 4) {
      return { code: scannedJoin };
    }
  } catch {
    // Non-URL payload fallback below
  }

  const fallbackMatch = trimmed.match(/join=(\d{4})/i);
  if (fallbackMatch?.[1]) {
    return { code: fallbackMatch[1] };
  }

  return {
    error: "Not a valid table pairing QR. Point at your partner's screen QR.",
  };
}

export default function TablePairingScreen({
  tableNumber,
  restaurantName,
  membersCount,
  joinCode,
  onJoinCodeChange,
  joinCodeError,
  onClearError,
  isJoining,
  onSubmitCode,
  onSwitchTable,
}: TablePairingScreenProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const scanLineRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const submittingScanRef = useRef<boolean>(false);

  const jsQrRef = useRef<any>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanDetected, setScanDetected] = useState(false);
  const [slotStatus, setSlotStatus] = useState<"idle" | "error" | "success">("idle");

  // Trigger shake-and-clear animation on CodeSlots whenever an invalid PIN error arrives
  useEffect(() => {
    if (joinCodeError) {
      setSlotStatus("error");
    }
  }, [joinCodeError]);

  // Subtle GPU-only entrance + pulsing QR indicator animation via GSAP
  useGSAP(
    () => {
      if (prefersReducedMotion()) return;

      gsap.from(".pairing-stagger", {
        autoAlpha: 0,
        y: 12,
        duration: 0.42,
        stagger: 0.06,
        ease: "power3.out",
        clearProps: "transform,opacity,visibility",
      });

      gsap.to(".pairing-qr-pulse", {
        scale: 1.45,
        opacity: 0,
        duration: 1.5,
        repeat: -1,
        ease: "power2.out",
      });
    },
    { scope: rootRef }
  );

  const stopCamera = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setCameraStarting(false);
  };

  useEffect(() => {
    return () => stopCamera();
  }, []);

  // Attach MediaStream, start GSAP scan beam, and run jsQR decode loop once <video> mounts
  useEffect(() => {
    if (!cameraActive || !streamRef.current) return;
    const video = videoRef.current;
    const jsQR = jsQrRef.current;
    if (!video || !jsQR) return;

    let cancelled = false;
    video.srcObject = streamRef.current;
    video.play().catch(() => {});

    const ctx = gsap.context(() => {
      if (!prefersReducedMotion() && scanLineRef.current) {
        gsap.fromTo(
          scanLineRef.current,
          { y: 0 },
          { y: 156, duration: 1.8, repeat: -1, yoyo: true, ease: "sine.inOut" }
        );
      }
    }, rootRef);

    let lastScanAt = 0;
    const scanTick = (now: number) => {
      if (cancelled || !streamRef.current || submittingScanRef.current) return;

      if (now - lastScanAt >= 85 && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) {
        lastScanAt = now;
        const canvas = canvasRef.current || document.createElement("canvas");
        canvasRef.current = canvas;
        const scale = Math.min(1, 640 / video.videoWidth);
        const w = Math.max(1, Math.round(video.videoWidth * scale));
        const h = Math.max(1, Math.round(video.videoHeight * scale));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
        const ctx2d = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx2d) {
          ctx2d.drawImage(video, 0, 0, w, h);
          const imgData = ctx2d.getImageData(0, 0, w, h);
          const decoded = jsQR(imgData.data, w, h, { inversionAttempts: "attemptBoth" });
          if (decoded?.data) {
            const parsed = parseScannedPairingPayload(decoded.data, tableNumber);
            if (parsed.error) {
              setCameraError(parsed.error);
            } else if (parsed.code) {
              submittingScanRef.current = true;
              setScanDetected(true);
              onJoinCodeChange(parsed.code);
              stopCamera();
              void onSubmitCode(parsed.code);
              return;
            }
          }
        }
      }

      rafRef.current = requestAnimationFrame(scanTick);
    };

    rafRef.current = requestAnimationFrame(scanTick);

    return () => {
      cancelled = true;
      ctx.revert();
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [cameraActive, tableNumber]);

  const startCameraScanner = async () => {
    setCameraError(null);
    onClearError();
    submittingScanRef.current = false;
    setScanDetected(false);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera access isn't supported in this browser. Enter the 4-digit code below instead.");
      return;
    }

    setCameraStarting(true);
    try {
      const [{ default: jsQR }, stream] = await Promise.all([
        import("jsqr"),
        navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        }),
      ]);

      jsQrRef.current = jsQR;
      streamRef.current = stream;
      setCameraActive(true);
      setCameraStarting(false);
    } catch (err: any) {
      stopCamera();
      const name = err?.name || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setCameraError("Camera permission was denied. Allow camera access or enter the 4-digit code below.");
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setCameraError("No camera found on this device. Enter the 4-digit code below.");
      } else {
        setCameraError("Could not start camera. Enter the 4-digit code below instead.");
      }
    }
  };

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="join-code-title"
      className="fixed inset-0 z-[150] overflow-y-auto overscroll-contain bg-[#F8F5EF] min-h-[100dvh] flex flex-col justify-between px-4 py-5 sm:py-8 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
    >
      <div className="w-full max-w-[420px] mx-auto my-auto space-y-4">
        {/* Top Utility Strip */}
        <div className="pairing-stagger flex items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#EFE7DA] text-[#29231F] text-xs font-semibold">
            <Users size={13} className="text-[#7B4E35]" />
            <span>
              Table {tableNumber} • {membersCount} {membersCount === 1 ? "guest" : "guests"} ordering
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              stopCamera();
              onSwitchTable();
            }}
            className="text-xs font-semibold text-[#7B4E35] hover:text-[#29231F] underline underline-offset-4 cursor-pointer shrink-0"
          >
            Switch table
          </button>
        </div>

        {/* Editorial Title */}
        <div className="pairing-stagger space-y-1">
          <h1
            id="join-code-title"
            className="font-serif text-[28px] sm:text-[32px] font-bold text-[#29231F] leading-[1.12] tracking-[-0.02em]"
          >
            Join Table {tableNumber}
          </h1>
          <p className="text-[13px] text-[#5C4E42] leading-snug">
            Pair with the guest who scanned first to share one table bill.
          </p>
        </div>

        {/* Visual Stage OR Live Camera Viewfinder (concentric: outer 24px - p-3 (12px) = inner 12px) */}
        <div className="pairing-stagger rounded-[24px] bg-[#EFE7DA] p-3">
          {!cameraActive ? (
            <div className="rounded-[12px] bg-[#FFFDF9] overflow-hidden p-3.5 space-y-3">
              {/* Precision UI Illustration: Partner's Menu Top Bar */}
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#766B61]">
                <span>1. Ask partner to tap top-right QR</span>
                <span className="inline-flex items-center gap-1 text-[#7B4E35]">
                  <Sparkles size={11} /> Next to Search
                </span>
              </div>

              <div className="rounded-[10px] bg-[#F8F5EF] border border-[#E5DDD1] px-3 py-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-6 h-6 rounded-full bg-[#29231F] text-[#FFFDF9] text-[10px] font-serif font-bold flex items-center justify-center shrink-0">
                    K
                  </span>
                  <div className="space-y-1 min-w-0">
                    <div className="h-2 w-20 rounded-full bg-[#29231F]/80" />
                    <div className="h-1.5 w-14 rounded-full bg-[#7B4E35]/40" />
                  </div>
                </div>

                {/* Highlighted Header Controls: [QR Icon] beside [Search] [Bag] */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <div className="relative">
                    <span
                      className="pairing-qr-pulse absolute inset-0 rounded-full bg-[#7B4E35]/45 pointer-events-none"
                      aria-hidden="true"
                    />
                    <div className="relative w-8 h-8 rounded-full bg-[#7B4E35] text-white flex items-center justify-center shadow-xs">
                      <QrCode size={14} />
                    </div>
                  </div>
                  <div className="w-8 h-8 rounded-full bg-[#FFFDF9] border border-[#E5DDD1] text-[#766B61] flex items-center justify-center">
                    <Search size={13} />
                  </div>
                  <div className="w-8 h-8 rounded-[8px] bg-[#FFFDF9] border border-[#E5DDD1] text-[#766B61] flex items-center justify-center opacity-70">
                    <ShoppingBag size={13} />
                  </div>
                </div>
              </div>

              {/* Clean Graphic Bridge: QR Modal Preview + Instant Scan */}
              <div className="rounded-[10px] bg-[#FAF3E6] px-3 py-2.5 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-11 h-11 rounded-[8px] bg-[#FFFDF9] border border-[#ECD7A9] p-1.5 flex items-center justify-center shrink-0">
                    <svg viewBox="0 0 24 24" className="w-full h-full text-[#29231F]" fill="currentColor" aria-hidden="true">
                      <rect x="2" y="2" width="7" height="7" rx="1.2" fill="none" stroke="currentColor" strokeWidth="2" />
                      <rect x="4.5" y="4.5" width="2" height="2" />
                      <rect x="15" y="2" width="7" height="7" rx="1.2" fill="none" stroke="currentColor" strokeWidth="2" />
                      <rect x="17.5" y="4.5" width="2" height="2" />
                      <rect x="2" y="15" width="7" height="7" rx="1.2" fill="none" stroke="currentColor" strokeWidth="2" />
                      <rect x="4.5" y="17.5" width="2" height="2" />
                      <rect x="11" y="11" width="3" height="3" fill="#7B4E35" />
                      <rect x="15" y="15" width="3" height="3" />
                      <rect x="19" y="15" width="3" height="3" />
                      <rect x="15" y="19" width="3" height="3" />
                      <rect x="19" y="19" width="3" height="3" fill="#7B4E35" />
                    </svg>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#29231F] leading-tight">
                      2. Scan their popup QR
                    </p>
                    <p className="text-[11px] text-[#5C4E42] leading-snug mt-0.5">
                      Use the camera button below or type the 4-digit PIN shown under it.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="relative rounded-[12px] bg-[#191410] overflow-hidden aspect-[4/3]">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="w-full h-full object-cover"
              />

              {/* Subtle Viewfinder Overlay */}
              <div className="absolute inset-0 pointer-events-none flex items-center justify-center p-6">
                <div className="relative w-44 h-44 sm:w-48 sm:h-48">
                  <span className="absolute top-0 left-0 w-7 h-7 border-t-[3px] border-l-[3px] border-[#FFFDF9] rounded-tl-[10px]" />
                  <span className="absolute top-0 right-0 w-7 h-7 border-t-[3px] border-r-[3px] border-[#FFFDF9] rounded-tr-[10px]" />
                  <span className="absolute bottom-0 left-0 w-7 h-7 border-b-[3px] border-l-[3px] border-[#FFFDF9] rounded-bl-[10px]" />
                  <span className="absolute bottom-0 right-0 w-7 h-7 border-b-[3px] border-r-[3px] border-[#FFFDF9] rounded-br-[10px]" />
                  <div
                    ref={scanLineRef}
                    className="absolute top-3 left-2 right-2 h-0.5 bg-[#ECD7A9] shadow-[0_0_10px_#ECD7A9]"
                  />
                </div>
              </div>

              {/* Camera Status Pill + Close */}
              <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                <span className="px-2.5 py-1 rounded-full bg-[#191410]/75 text-[#FFFDF9] text-[11px] font-medium backdrop-blur-xs">
                  {scanDetected ? "QR detected! Pairing…" : "Point at partner's Pair QR"}
                </span>
                <button
                  type="button"
                  onClick={stopCamera}
                  className="w-8 h-8 rounded-full bg-[#191410]/80 text-[#FFFDF9] flex items-center justify-center hover:bg-[#191410] cursor-pointer"
                  aria-label="Close camera scanner"
                >
                  <X size={15} />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Camera Trigger Button */}
        <div className="pairing-stagger space-y-2">
          <button
            type="button"
            disabled={cameraStarting || isJoining}
            onClick={() => {
              if (cameraActive) stopCamera();
              else void startCameraScanner();
            }}
            className="w-full h-12 rounded-[14px] bg-[#29231F] hover:bg-[#1A1512] text-[#FFFDF9] text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60 cursor-pointer"
          >
            {scanDetected ? (
              <>
                <CheckCircle2 size={17} className="text-[#86EFAC]" />
                <span>QR Scanned — Pairing…</span>
              </>
            ) : cameraActive ? (
              <>
                <X size={17} />
                <span>Close Camera</span>
              </>
            ) : (
              <>
                <Camera size={17} />
                <span>{cameraStarting ? "Opening Camera…" : "Tap to Scan Partner's QR"}</span>
              </>
            )}
          </button>

          {cameraError && (
            <p className="text-xs text-rose-700 font-medium text-center px-2" role="alert">
              {cameraError}
            </p>
          )}
        </div>

        {/* Divider */}
        <div className="pairing-stagger flex items-center gap-3">
          <div className="h-px flex-1 bg-[#E5DDD1]" />
          <span className="text-xs font-medium text-[#766B61]">or enter 4-digit code</span>
          <div className="h-px flex-1 bg-[#E5DDD1]" />
        </div>

        {/* 4-Digit CodeSlots Form */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void onSubmitCode();
          }}
          className="pairing-stagger space-y-3"
        >
          <div className="flex justify-center">
            <CodeSlots
              length={4}
              value={joinCode}
              status={slotStatus}
              disabled={isJoining}
              ariaLabel="4-digit pairing code"
              accentColor="#1E4B2C"
              inkColor="#7B4E35"
              slotColor="#FFFDF9"
              digitColor="#29231F"
              dangerColor="#B91C1C"
              slotSize={56}
              gap={8}
              radius={12}
              bounce={0.2}
              settle={0.3}
              rise={8}
              cascade={20}
              onChange={(code) => {
                if (slotStatus === "error") setSlotStatus("idle");
                onJoinCodeChange(code);
                if (code && joinCodeError) onClearError();
              }}
              onComplete={(code) => {
                void onSubmitCode(code);
              }}
            />
          </div>

          {joinCodeError && (
            <p className="text-xs text-rose-700 font-medium text-center" role="alert">
              {joinCodeError}
            </p>
          )}

          <button
            type="submit"
            disabled={joinCode.trim().length !== 4 || isJoining}
            className="w-full h-12 rounded-[14px] bg-[#7B4E35] hover:bg-[#633D28] text-white text-sm font-semibold transition-colors disabled:bg-[#E7DED1] disabled:text-[#73675B] disabled:cursor-not-allowed cursor-pointer"
          >
            {isJoining ? "Pairing…" : `Pair & Join Table ${tableNumber}`}
          </button>
        </form>

        <p className="pairing-stagger text-center text-xs text-[#766B61] pt-1">
          {restaurantName}
        </p>
      </div>
    </div>
  );
}
