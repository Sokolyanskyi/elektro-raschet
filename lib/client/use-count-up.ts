"use client";

import { useEffect, useRef, useState } from "react";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

/**
 * Ведёт показанное число к новому значению.
 * Первый рендер показывает цель сразу — иначе при загрузке страницы
 * счётчик набегал бы с нуля. Анимация идёт только на изменение.
 */
export function useCountUp(target: number, duration = 620): number {
  const [shown, setShown] = useState(target);
  const shownRef = useRef(target);

  useEffect(() => {
    const from = shownRef.current;
    if (from === target) return;

    if (typeof window === "undefined" || window.matchMedia(REDUCED_MOTION).matches) {
      shownRef.current = target;
      setShown(target);
      return;
    }

    let frame = 0;
    const start = performance.now();
    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = from + (target - from) * eased;
      shownRef.current = next;
      setShown(next);
      if (progress < 1) {
        frame = window.requestAnimationFrame(step);
      } else {
        shownRef.current = target;
        setShown(target);
      }
    };

    frame = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(frame);
  }, [target, duration]);

  return shown;
}
