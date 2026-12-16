/**
 * US cellular telephone ranges inside 25 MHz–1.75 GHz. Not demodulated.
 * 617–806 covers 600 MHz and 700 MHz LTE, including FirstNet.
 * 1695–1755 is the AWS uplink inside this stick's range. The paired
 * downlink sits above 1.75 GHz, so it is already outside the tuner.
 */
const TELEPHONE_MHZ: ReadonlyArray<readonly [number, number]> = [
  [617, 806],
  [824, 849],
  [869, 894],
  [1695, 1755],
];

export function isTelephoneHz(hz: number) {
  const mhz = hz / 1e6;
  return TELEPHONE_MHZ.some(([low, high]) => mhz >= low && mhz < high);
}
