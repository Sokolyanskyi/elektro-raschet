"use client";

import { useEffect, useState } from "react";

interface PayToggleProps {
  /** Счёт уже оплачен: галочка стоит, клик заблокирован. */
  checked: boolean;
  busy: boolean;
  label: string;
  hint: string;
  /** Вызывается один раз на нажатие; результат приходит обновлением `checked`. */
  onPay: () => void;
}

/**
 * Чекбокс оплаты для блока «До сплати».
 * Импульс держится только после клика: при загрузке страницы уже
 * оплаченный счёт не должен проигрывать анимацию заново.
 */
export function PayToggle({ checked, busy, label, hint, onPay }: PayToggleProps) {
  const [pulse, setPulse] = useState(false);

  useEffect(() => {
    if (!pulse) return;
    const timer = window.setTimeout(() => setPulse(false), 900);
    return () => window.clearTimeout(timer);
  }, [pulse]);

  return (
    <label
      className={`pay-toggle${checked ? " is-checked" : ""}${busy ? " is-busy" : ""}${
        pulse ? " is-pulse" : ""
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={checked || busy}
        onChange={() => {
          if (checked || busy) return;
          setPulse(true);
          onPay();
        }}
      />
      <span className="pay-toggle-box" aria-hidden="true">
        <span className="pay-toggle-ring" />
        <svg className="pay-toggle-mark" viewBox="0 0 24 24">
          <path d="m4.5 12.5 5 5 10-11" />
        </svg>
      </span>
      <span className="pay-toggle-text">
        <b>{label}</b>
        <small>{hint}</small>
      </span>
    </label>
  );
}
