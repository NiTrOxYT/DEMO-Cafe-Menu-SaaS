let sharedAudio: HTMLAudioElement | null = null;
let unlocked = false;
let listenersBound = false;
let lastPlayedAt = 0;

function getSharedAudio(): HTMLAudioElement | null {
  if (typeof window === "undefined") return null;
  if (!sharedAudio) {
    sharedAudio = new Audio("/sound/order.mp3");
    sharedAudio.preload = "auto";
  }
  return sharedAudio;
}

/**
 * Binds one-time user-gesture listeners to unlock browser audio playback
 * so incoming order alerts play reliably when orders arrive on active tables.
 */
export function initOrderNotificationSound(): void {
  if (typeof window === "undefined" || listenersBound) return;
  listenersBound = true;

  const unlock = () => {
    const audio = getSharedAudio();
    if (!audio || unlocked) return;
    audio.muted = true;
    audio
      .play()
      .then(() => {
        audio.pause();
        audio.currentTime = 0;
        audio.muted = false;
        unlocked = true;
        window.removeEventListener("pointerdown", unlock);
        window.removeEventListener("touchstart", unlock);
        window.removeEventListener("keydown", unlock);
      })
      .catch(() => {
        audio.muted = false;
      });
  };

  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("touchstart", unlock, { passive: true });
  window.addEventListener("keydown", unlock, { passive: true });
}

/** Plays /sound/order.mp3 once per incoming order (deduped across nested admin views). */
export function playOrderNotificationSound(): void {
  const now = Date.now();
  if (now - lastPlayedAt < 800) return;
  lastPlayedAt = now;

  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate([220, 90, 220]);
    }
    const audio = getSharedAudio();
    if (!audio) return;
    audio.muted = false;
    audio.currentTime = 0;
    audio.play().catch((err) => {
      console.warn("Order notification sound blocked or failed:", err?.message || err);
    });
  } catch {
    // Non-fatal audio playback failure
  }
}
