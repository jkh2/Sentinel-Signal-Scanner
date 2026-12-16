export type ReceiverCard = {
  id: string;
  name: string;
  where: string;
  note: string;
  page: string;
  ws: string;
};

/** HTTPS OpenWebRX servers checked against a live handshake. Remote antennas, not local air. */
export const RECEIVERS: ReceiverCard[] = [
  {
    id: "f1syh",
    name: "F1SYH",
    where: "France",
    note: "FM, airband, marine, 2 m, 70 cm",
    page: "https://sdr.pulsraider.com/",
    ws: "wss://sdr.pulsraider.com/ws/",
  },
  {
    id: "db0slf",
    name: "DB0SLF",
    where: "Germany",
    note: "2 m, 70 cm, 6 m, broadcast FM",
    page: "https://owrx.x26.de/",
    ws: "wss://owrx.x26.de/ws/",
  },
  {
    id: "s55uu",
    name: "S55UU",
    where: "Slovenia",
    note: "25 MHz through 1.3 GHz in slices, including CB, air, marine",
    page: "https://sdr.s55uu.si/",
    ws: "wss://sdr.s55uu.si/ws/",
  },
  {
    id: "vk2",
    name: "VK2NET",
    where: "Sydney",
    note: "Marine, air, 2 m, 70 cm, FM",
    page: "https://sdr.vk2.net/",
    ws: "wss://sdr.vk2.net/ws/",
  },
  {
    id: "ea5",
    name: "EA5 Zaragoza",
    where: "Spain",
    note: "CB, 10 m, 70 cm",
    page: "https://sdr.planetadelta.com/",
    ws: "wss://sdr.planetadelta.com/ws/",
  },
];
