"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

type SlideFrom = "left" | "right";

/** "/gas/" из APK-сборки (trailingSlash) и "/gas" из веба равнозначны. */
function normalizePath(pathname: string | null): string {
  const path = (pathname ?? "/").replace(/\/+$/, "");
  return path === "" ? "/" : path;
}

/** Сторона входа новой страницы: газ въезжает справа, электричество — слева. */
function slideFrom(previous: string, next: string): SlideFrom | null {
  if (previous === "/" && next === "/gas") return "right";
  if (previous === "/gas" && next === "/") return "left";
  return null;
}

/** Элементы, с которых свайп не начинается: у них свои жесты.
    Кнопки и карточки-кнопки не в списке: свайп по ним обычное дело, а
    горизонтальный жест всё равно отменяет тап (preventDefault в touchmove). */
const INTERACTIVE =
  "input, textarea, select, a, [role='slider'], [contenteditable]";

const SWIPE_THRESHOLD = 60;

/** View Transitions есть в WebView 111+; нужен для настоящего cross-slide. */
const SUPPORTS_VIEW_TRANSITION =
  typeof document !== "undefined" && "startViewTransition" in document;

/**
 * Горизонтальный слайд между страницами счётчиков.
 *
 * Свайп работает от пальца: страница идёт за ним один к одному, а на отпускании
 * страница либо возвращается, либо уезжает на соседнюю. Переход делает
 * View Transitions: старый экран уезжает, новый въезжает поверх него — это
 * читается как слайд, а не как мгновенная подмена. Без поддержки VT остаётся
 * одностраничный въезд, keyed по pathname.
 */
export function MeterSwipe({ children }: { children: React.ReactNode }) {
  const path = normalizePath(usePathname());
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pageRef = useRef<HTMLDivElement | null>(null);

  // Направление fallback-анимации (браузер без View Transitions): состояние
  // корректируется прямо в рендере, без лишнего кадра с готовой страницей.
  const [lastPath, setLastPath] = useState(path);
  const [slide, setSlide] = useState<SlideFrom | null>(null);
  if (lastPath !== path) {
    setLastPath(path);
    setSlide(slideFrom(lastPath, path));
  }

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let tracking = false;
    let horizontal = false;
    let frame = 0;
    let pendingOffset = 0;

    // Резинка обновляется раз в кадр: touchmove приходит чаще, а каждая
    // запись transform на огромной странице стоит перерисовки.
    const setRubber = (offset: number) => {
      pendingOffset = offset;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const page = pageRef.current;
        if (page) page.style.transform = `translate3d(${pendingOffset}px, 0, 0)`;
      });
    };

    const clearFrame = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    };

    const releaseRubber = () => {
      clearFrame();
      const page = pageRef.current;
      if (!page) return;
      page.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
      page.style.transform = "";
      window.setTimeout(() => page.classList.remove("is-dragging"), 240);
      pendingOffset = 0;
    };

    // Ждём, пока React смонтирует новую страницу: View Transition снимет
    // «новый» снимок только после этого промиса. MutationObserver, а не
    // requestAnimationFrame: пока transition в фазе capture, кадры не идут
    // и rAF-ожидание зависает навсегда.
    const waitForPath = (target: string) =>
      new Promise<void>((resolve) => {
        const selector = `.meter-swipe-page[data-path="${target}"]`;
        if (document.querySelector(selector)) {
          resolve();
          return;
        }
        const observer = new MutationObserver(() => {
          if (!document.querySelector(selector)) return;
          observer.disconnect();
          window.clearTimeout(timer);
          resolve();
        });
        observer.observe(document.body, { childList: true, subtree: true });
        const timer = window.setTimeout(() => {
          observer.disconnect();
          resolve();
        }, 1000);
      });

    const navigate = (href: string) => {
      clearFrame();
      const page = pageRef.current;
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (!SUPPORTS_VIEW_TRANSITION || reduced) {
        // Без слайда сдвиг пальца нужно снять сразу, иначе страница
        // останется стоять не на своём месте.
        if (page) {
          page.style.animation = "";
          page.style.transition = "";
          page.style.transform = "";
          page.classList.remove("is-dragging");
        }
        router.push(href);
        return;
      }

      // Сдвиг от пальца остаётся в снимке старой страницы и служит точкой
      // старта слайда: иначе страница отпрыгивает назад за кадр до начала
      // анимации. Новая страница приклеена к ней тем же смещением.
      document.documentElement.style.setProperty("--meter-vt-dx", `${pendingOffset}px`);
      document.documentElement.dataset.meterSlide = href === "/gas" ? "left" : "right";
      const transition = document.startViewTransition(() => {
        router.push(href);
        return waitForPath(href);
      });
      transition.finished
        .finally(() => {
          delete document.documentElement.dataset.meterSlide;
          document.documentElement.style.removeProperty("--meter-vt-dx");
          const current = pageRef.current;
          if (current) {
            current.style.animation = "";
            current.style.transition = "";
            current.style.transform = "";
            current.classList.remove("is-dragging");
          }
        })
        .catch(() => {});
    };

    // Старт на интерактиве или внутри горизонтального скроллера не ловим.
    const ignoresSwipe = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return false;
      if (target.closest(INTERACTIVE)) return true;
      for (
        let node: Element | null = target;
        node && node !== container;
        node = node.parentElement
      ) {
        const overflowX = getComputedStyle(node).overflowX;
        if (overflowX === "auto" || overflowX === "scroll") return true;
      }
      return false;
    };

    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        // Второй палец: жест отменяется, резинка возвращается на место.
        if (horizontal) releaseRubber();
        tracking = false;
        horizontal = false;
        return;
      }
      if (ignoresSwipe(event.target)) return;
      const touch = event.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = startX;
      tracking = true;
      horizontal = false;
      pendingOffset = 0;
    };

    const onMove = (event: TouchEvent) => {
      if (!tracking || event.touches.length !== 1) return;
      const touch = event.touches[0];
      lastX = touch.clientX;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!horizontal) {
        // До явного горизонтального жеста не мешаем вертикальному скроллу.
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          horizontal = true;
          const page = pageRef.current;
          if (page) {
            // Пока жива CSS-анимация входа, она сильнее inline-transform.
            page.style.animation = "none";
            page.style.transition = "none";
            // will-change на время драга: браузер держит страницу на GPU-слое.
            page.classList.add("is-dragging");
          }
        } else if (Math.abs(dy) > 10) {
          tracking = false;
          return;
        } else {
          return;
        }
      }

      event.preventDefault();
      // Страница идёт за пальцем один к одному, как нативный пейджер:
      // с прежним множителем 0.18 она вставала через ~150 px и на отпускании
      // выглядела как рывок. За край экрана не уводим — дальше движение
      // продолжает анимация.
      const limit = container.clientWidth;
      setRubber(Math.max(-limit, Math.min(limit, dx)));
    };

    const onEnd = (event: TouchEvent) => {
      if (event.touches.length > 0) return; // жест ещё держит другой палец
      const wasTracking = tracking;
      const wasHorizontal = horizontal;
      tracking = false;
      horizontal = false;
      if (!wasTracking || !wasHorizontal) return;

      const touch = event.changedTouches[0];
      const dx = (touch ? touch.clientX : lastX) - startX;

      if (dx < -SWIPE_THRESHOLD && path === "/") {
        navigate("/gas");
        return;
      }
      if (dx > SWIPE_THRESHOLD && path === "/gas") {
        navigate("/");
        return;
      }
      releaseRubber();
    };

    // Тап по вкладкам счётчиков тоже идёт через общий слайд, а не мимо него.
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest(".meter-nav a");
      if (!(link instanceof HTMLAnchorElement)) return;
      const next = normalizePath(new URL(link.href).pathname);
      if (next === path || (next !== "/" && next !== "/gas")) return;
      event.preventDefault();
      navigate(next);
    };

    const onCancel = () => {
      if (horizontal) releaseRubber();
      tracking = false;
      horizontal = false;
    };

    container.addEventListener("touchstart", onStart, { passive: true });
    container.addEventListener("touchmove", onMove, { passive: false });
    container.addEventListener("touchend", onEnd);
    container.addEventListener("touchcancel", onCancel);
    container.addEventListener("click", onClick);
    return () => {
      clearFrame();
      container.removeEventListener("touchstart", onStart);
      container.removeEventListener("touchmove", onMove);
      container.removeEventListener("touchend", onEnd);
      container.removeEventListener("touchcancel", onCancel);
      container.removeEventListener("click", onClick);
    };
  }, [path, router]);

  return (
    <div className="meter-swipe" ref={containerRef}>
      <div
        key={path}
        ref={pageRef}
        data-path={path}
        className={`meter-swipe-page${
          slide && !SUPPORTS_VIEW_TRANSITION ? ` is-slide-from-${slide}` : ""
        }`}
      >
        {children}
      </div>
    </div>
  );
}
