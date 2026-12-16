/** US cellular telephone ranges inside 25 MHz–1.7 GHz. Not offered for demodulation. */
export function isTelephoneHz(hz: number) {
  const mhz = hz / 1e6;
  return (mhz >= 617 && mhz < 698) || (mhz >= 824 && mhz < 849) || (mhz >= 869 && mhz < 894);
}
