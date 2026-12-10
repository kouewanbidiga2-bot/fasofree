import { useEffect, useRef } from "react";
import useNotificationStore from "../store/notificationStore";

const preference = "koliwa_client_delivery_sound";
let audio;

export function deliverySoundEnabled() {
  return localStorage.getItem(preference) === "on";
}

function prime() {
  if (!deliverySoundEnabled()) return;
  try {
    audio ||= new AudioContext();
    if (audio.state === "suspended") void audio.resume().catch(() => undefined);
  } catch {
    /* Les notifications restent visibles. */
  }
}

export function setDeliverySound(enabled) {
  localStorage.setItem(preference, enabled ? "on" : "off");
  if (enabled) prime();
}

function play() {
  if (!deliverySoundEnabled() || audio?.state !== "running") return;
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.type = "sine";
  oscillator.frequency.value = 520;
  gain.gain.setValueAtTime(0.075, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.24);
  oscillator.connect(gain);
  gain.connect(audio.destination);
  oscillator.start();
  oscillator.stop(audio.currentTime + 0.25);
}

export default function useDeliveryNotificationSound(userId) {
  const last = useRef(undefined);
  useEffect(() => {
    last.current = undefined;
    useNotificationStore.getState().reset();
    if (!userId) return;
    const refresh = () => {
      if (
        document.visibilityState === "visible" &&
        !useNotificationStore.getState().loading
      ) {
        void useNotificationStore.getState().fetch();
      }
    };
    const unsubscribe = useNotificationStore.subscribe((state, previous) => {
      if (state.items === previous.items) return;
      const first = state.items[0]?.id || null;
      if (last.current !== undefined && first !== last.current) {
        const index = state.items.findIndex((item) => item.id === last.current);
        if (
          state.items
            .slice(0, index < 0 ? 1 : index)
            .some(
              (item) =>
                !item.isRead &&
                ["DELIVERY", "ORDER_UPDATE"].includes(item.type),
            )
        )
          play();
      }
      last.current = first;
    });
    refresh();
    const timer = setInterval(refresh, 17000);
    document.addEventListener("visibilitychange", refresh);
    document.addEventListener("pointerdown", prime);
    return () => {
      unsubscribe();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      document.removeEventListener("pointerdown", prime);
    };
  }, [userId]);
}
