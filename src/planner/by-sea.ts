/**
 * Islands without a road to the land next to them. Distances are worked out from
 * two points on the map, which say nothing about the water in between: without
 * this list the app sends people from Komodo to Labuan Bajo by taxi.
 *
 * Rough edges are enough, as long as the land across stays outside. Islands with
 * a bridge or a tunnel (Phuket, Penang, Hong Kong Island, Lantau) are left out.
 * The first match counts, so a small island comes before the big one beside it.
 */
type Island = {
  name: string;
  south: number;
  west: number;
  north: number;
  east: number;
  /** Airports on the island itself; from any other one the last part is by boat. */
  airports: string[];
  /** No taxis: on foot, or by boat to the next beach or the next small island. */
  noCars: boolean;
};

const island = (name: string, [south, west, north, east]: [number, number, number, number], airports: string[] = []): Island => ({ name, south, west, north, east, airports, noCars: false });
const noCars = (name: string, edges: [number, number, number, number]): Island => ({ ...island(name, edges), noCars: true });

const islands: Island[] = [
  // Thailand
  noCars('Railay', [8, 98.832, 8.02, 98.847]),
  noCars('Phi Phi Don', [7.71, 98.75, 7.79, 98.8]),
  noCars('Phi Phi Leh', [7.665, 98.755, 7.705, 98.778]),
  noCars('Koh Poda and Chicken island', [7.94, 98.79, 7.985, 98.82]),
  noCars('Koh Hong', [8.07, 98.67, 8.086, 98.686]),
  noCars('James Bond island', [8.268, 98.495, 8.282, 98.507]),
  noCars('Similan islands', [8.4, 97.6, 8.7, 97.7]),
  noCars('Racha islands', [7.47, 98.3, 7.63, 98.39]),
  island('Koh Yao Noi', [8.08, 98.56, 8.19, 98.64]),
  island('Koh Yao Yai', [7.91, 98.54, 8.079, 98.64]),
  island('Koh Samui', [9.4, 99.91, 9.6, 100.1], ['USM']),
  island('Koh Phangan', [9.66, 99.95, 9.81, 100.09]),
  island('Koh Tao', [10.055, 99.815, 10.13, 99.86]),
  island('Koh Lipe', [6.475, 99.28, 6.5, 99.315]),
  island('Koh Chang', [11.95, 102.245, 12.16, 102.45]),
  island('Koh Samet', [12.52, 101.44, 12.585, 101.472]),
  island('Koh Larn', [12.895, 100.76, 12.94, 100.795]),
  // Indonesia
  noCars('Menjangan', [-8.108, 114.49, -8.085, 114.53]),
  island('Nusa Lembongan and Ceningan', [-8.71, 115.42, -8.655, 115.456]),
  island('Nusa Penida', [-8.825, 115.44, -8.665, 115.635]),
  island('Bali', [-8.86, 114.43, -8.05, 115.72], ['DPS']),
  noCars('Gili Trawangan', [-8.365, 116.02, -8.335, 116.048]),
  noCars('Gili Meno', [-8.365, 116.05, -8.335, 116.068]),
  noCars('Gili Air', [-8.368, 116.072, -8.345, 116.09]),
  island('Lombok', [-8.98, 115.82, -8.2, 116.74], ['LOP']),
  noCars('Komodo islands', [-8.86, 119.35, -8.38, 119.815]),
  island('Flores', [-8.96, 119.815, -8.05, 123.03], ['LBJ']),
  // Malaysia
  island('Langkawi', [6.24, 99.63, 6.49, 99.93], ['LGK']),
  noCars('Perhentian islands', [5.87, 102.69, 5.94, 102.78]),
  noCars('Redang', [5.74, 102.98, 5.825, 103.05]),
  island('Tioman', [2.71, 104.11, 2.9, 104.23]),
  noCars('Islands off Kota Kinabalu', [5.96, 115.98, 6.05, 116.055]),
  // Andaman
  island('Havelock', [11.88, 92.92, 12.055, 93.06]),
  island('Neil island', [11.81, 93.01, 11.855, 93.075]),
  // Vietnam
  island('Phu Quoc', [10, 103.83, 10.46, 104.1], ['PQC']),
  island('Cat Ba', [20.71, 106.905, 20.88, 107.11]),
  // Korea and Japan
  island('Udo', [33.489, 126.94, 33.53, 126.975]),
  island('Jeju', [33.19, 126.15, 33.57, 126.95], ['CJU']),
  island('Miyajima', [34.23, 132.26, 34.312, 132.35]),
  island('Naoshima', [34.44, 133.97, 34.48, 134.01]),
  // Philippines
  noCars('Bacuit Bay islands', [11.07, 119.24, 11.22, 119.375]),
  noCars('Coron island', [11.84, 120.17, 11.965, 120.33]),
  island('Busuanga', [11.97, 119.84, 12.28, 120.35], ['USU']),
  island('Boracay', [11.935, 121.9, 12, 121.95]),
  island('Bohol', [9.48, 123.7, 10.17, 124.66], ['TAG']),
  island('Cebu', [9.41, 123.29, 11.29, 124.08], ['CEB']),
  island('Siargao', [9.74, 125.96, 10.07, 126.17], ['IAO']),
  // Maldives: only Malé, the airport and Hulhumalé share a road.
  island('Malé', [4.165, 73.495, 4.245, 73.555], ['MLE']),
  noCars('Maldives', [-0.8, 72.5, 7.2, 73.9]),
  // Fiji
  noCars('Mamanuca islands', [-17.8, 176.9, -17.45, 177.28]),
  noCars('Yasawa islands', [-17.4, 176.95, -16.6, 177.6]),
  // Hong Kong and Mauritius
  noCars('Cheung Chau', [22.19, 114.01, 22.225, 114.043]),
  noCars('Lamma', [22.175, 114.1, 22.245, 114.162]),
  noCars('Ile aux Cerfs', [-20.282, 57.796, -20.262, 57.812]),
];

type At = { lat: number; lng: number };
const islandAt = ({ lat, lng }: At) => islands.find((row) => lat >= row.south && lat <= row.north && lng >= row.west && lng <= row.east);

/** As far as people walk where there are no taxis. */
const onFoot = 3;

/** How two points are connected: `road`, `foot` where no car drives, or `boat`. */
export function overWhat(from: At, to: At, km: number): 'road' | 'foot' | 'boat' {
  const [a, b] = [islandAt(from), islandAt(to)];
  if (a !== b) return 'boat';
  if (!a?.noCars) return 'road';
  return km <= onFoot ? 'foot' : 'boat';
}

/** Whether the last part from this airport is over water. */
export function boatFromAirport(airport: string, to: At) {
  const there = islandAt(to);
  return !!there && !there.airports.includes(airport);
}
