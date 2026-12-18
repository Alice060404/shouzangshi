import { useEffect, useState } from 'react';

/** 存入 localStorage 的状态（阅读偏好等）。syncEvent：收到这个窗口事件时，把值换成事件的 detail */
export function usePersistentState<T>(key: string, initial: T, syncEvent?: string) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* ignore */
    }
  }, [key, value]);
  useEffect(() => {
    if (!syncEvent) return;
    const on = (e: Event) => setValue((e as CustomEvent<T>).detail);
    addEventListener(syncEvent, on);
    return () => removeEventListener(syncEvent, on);
  }, [syncEvent]);
  return [value, setValue] as const;
}

export function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}
