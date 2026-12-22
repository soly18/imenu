import { useEffect } from 'react';
import { useAuthStore } from '@/store/authStore';
import { deviceTerminal } from '@/api';
import { builtinPrinterSupported, loadBuiltinPrinter, startPrintAgent } from '@/utils/builtinPrinter';

/** Invisible: on a terminal with a built-in printer, signed-in, it fetches the print jobs for that printer and prints them. */
export default function BuiltinPrinterAgent() {
  const signedIn = useAuthStore((s) => !!s.employee);
  useEffect(() => {
    if (!signedIn || !builtinPrinterSupported()) return;
    return startPrintAgent(loadBuiltinPrinter, () => loadBuiltinPrinter().terminalId ?? deviceTerminal.get());
  }, [signedIn]);
  return null;
}
