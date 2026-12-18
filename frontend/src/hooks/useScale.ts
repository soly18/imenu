import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { printersApi, deviceTerminal } from '@/api';
import { loadLocalScale, scaleState, scaleSupported, startScale, stopScale, subscribeScale, withModelDefaults, type ScaleConfig } from '@/utils/scale';

/** The scale settings of THIS device: the ones made on the device (⚙) or else those of its terminal in Back Office; null when it has no scale. */
export function useDeviceScale(): ScaleConfig | null {
  const native = scaleSupported();
  const id = deviceTerminal.get();
  const { data } = useQuery({ queryKey: ['print-terminals'], queryFn: () => printersApi.terminals(), enabled: native, staleTime: 60_000 });
  const [local, setLocal] = useState(loadLocalScale);
  useEffect(() => { const on = () => setLocal(loadLocalScale()); window.addEventListener('imenu-scale', on); return () => window.removeEventListener('imenu-scale', on); }, []);
  return useMemo(() => {
    if (!native) return null;
    if (local?.on) return withModelDefaults(local);
    const t = data?.terminals.find((x) => x.id === id);
    return t?.scale?.on ? withModelDefaults(t.scale) : null;
  }, [native, local, data, id]);
}

/** Keeps the scale open while the screen is shown (cfg null = closed) and gives the live state. */
export function useScale(cfg: ScaleConfig | null) {
  const key = cfg ? JSON.stringify(cfg) : '';
  useEffect(() => {
    if (!cfg) return;
    let dead = false, started = false;
    startScale(cfg).then(() => { started = true; if (dead) stopScale(); }).catch(() => { /* the state carries the error */ });
    return () => { dead = true; if (started) stopScale(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return useSyncExternalStore(subscribeScale, scaleState);
}
