/**
 * Fingerprint terminals: the contract every model's driver follows. A terminal (or a small bridge next to it) sends each
 * punch to POST /api/attendance/device-punch with its device key; `deviceUserId` is the user number stored on the device.
 * A model that has to be polled (instead of pushing) implements `BiometricDriver.poll` and registers below.
 */
export interface RawPunch { deviceUserId: string; at: Date; direction?: 'in' | 'out' }
export interface BiometricDriver {
  /** the value of biometric_devices.driver */
  id: string;
  /** pulls the punches that arrived since `since` (push-only models leave this out) */
  poll?(device: { host: string | null; port: number | null }, since: Date): Promise<RawPunch[]>;
}
export const drivers: Record<string, BiometricDriver> = {
  generic: { id: 'generic' },        // the device pushes its punches itself
  // model A / model B: registered here once their SDK / protocol is chosen
};
