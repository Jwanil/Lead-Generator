import {
  cellToLatLng,
  getHexagonEdgeLengthAvg,
  latLngToCell,
  polygonToCells,
  cellToChildren,
  getResolution,
} from 'h3-js';

export interface LatLng {
  lat: number;
  lng: number;
}
export interface CampaignLocation {
  city: string;
  region?: string;
  center?: LatLng;
  radiusM?: number;
  /** ISO */
  resolvedAt?: string;
}
export interface GridCell {
  h3: string;
  center: LatLng;
  radiusM: number;
  resolution: number;
}

export const GRID: { startResolution: 7; maxResolution: 9; saturation: 20 } = {
  startResolution: 7,
  maxResolution: 9,
  saturation: 20,
};

const EARTH_M = 6_371_000;
const CIRCLE_VERTICES = 32;

function toCell(h3: string, resolution: number): GridCell {
  const [lat, lng] = cellToLatLng(h3);
  return {
    h3,
    center: { lat, lng },
    radiusM: Math.ceil(getHexagonEdgeLengthAvg(resolution, 'm') * 1.05),
    resolution,
  };
}

export function planGrid(center: LatLng, radiusM: number): GridCell[] {
  const res = GRID.startResolution;
  const dLat = (radiusM / EARTH_M) * (180 / Math.PI);
  const dLng = dLat / Math.max(Math.cos((center.lat * Math.PI) / 180), 0.01);
  const ring: [number, number][] = [];
  for (let i = 0; i < CIRCLE_VERTICES; i++) {
    const a = (2 * Math.PI * i) / CIRCLE_VERTICES;
    ring.push([center.lat + dLat * Math.sin(a), center.lng + dLng * Math.cos(a)]);
  }
  const ids = new Set(polygonToCells(ring, res));
  ids.add(latLngToCell(center.lat, center.lng, res));
  return [...ids].sort().map((id) => toCell(id, res));
}

export function splitCell(cell: GridCell): GridCell[] {
  if (cell.resolution >= GRID.maxResolution) return [];
  const next = cell.resolution + 1;
  return cellToChildren(cell.h3, next).map((id) => toCell(id, getResolution(id)));
}

function key(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const IN_ALIASES: Record<string, string> = {
  bangalore: 'bengaluru',
  gurgaon: 'gurugram',
  bombay: 'mumbai',
  calcutta: 'kolkata',
  madras: 'chennai',
  'new delhi': 'delhi',
  mysore: 'mysuru',
  baroda: 'vadodara',
  vizag: 'visakhapatnam',
  poona: 'pune',
  cochin: 'kochi',
};

// 7th CPC HRA X-class
const IN_TIER1 = [
  'ahmedabad',
  'bengaluru',
  'chennai',
  'delhi',
  'hyderabad',
  'kolkata',
  'mumbai',
  'pune',
];
// HRA Y-class (representative, extensible)
const IN_TIER2 = [
  'jaipur',
  'lucknow',
  'surat',
  'indore',
  'nagpur',
  'vadodara',
  'rajkot',
  'coimbatore',
  'kochi',
  'chandigarh',
  'bhopal',
  'visakhapatnam',
  'patna',
  'nashik',
  'gurugram',
  'noida',
  'ludhiana',
  'agra',
  'madurai',
  'mysuru',
  'kanpur',
  'thane',
  'faridabad',
  'ghaziabad',
  'meerut',
  'varanasi',
  'amritsar',
  'allahabad',
  'prayagraj',
  'ranchi',
  'jabalpur',
  'gwalior',
  'vijayawada',
  'jodhpur',
  'raipur',
  'kota',
  'guwahati',
  'thiruvananthapuram',
  'bhubaneswar',
  'dehradun',
  'aurangabad',
  'solapur',
  'hubli',
  'tiruchirappalli',
  'bareilly',
  'moradabad',
  'jalandhar',
  'salem',
  'tiruppur',
  'srinagar',
  'jamshedpur',
  'dhanbad',
  'navi mumbai',
  'pimpri chinchwad',
  'kozhikode',
  'mangaluru',
  'udaipur',
];
// Principal cities of the 50 largest MSAs (Census 2020)
const US_TIER1 = [
  'new york',
  'los angeles',
  'chicago',
  'dallas',
  'houston',
  'washington',
  'philadelphia',
  'miami',
  'atlanta',
  'boston',
  'phoenix',
  'san francisco',
  'riverside',
  'detroit',
  'seattle',
  'minneapolis',
  'san diego',
  'tampa',
  'denver',
  'baltimore',
  'st louis',
  'saint louis',
  'orlando',
  'charlotte',
  'san antonio',
  'portland',
  'sacramento',
  'pittsburgh',
  'austin',
  'las vegas',
  'cincinnati',
  'kansas city',
  'columbus',
  'indianapolis',
  'cleveland',
  'san jose',
  'nashville',
  'virginia beach',
  'providence',
  'jacksonville',
  'milwaukee',
  'oklahoma city',
  'raleigh',
  'memphis',
  'richmond',
  'louisville',
  'new orleans',
  'salt lake city',
  'hartford',
  'buffalo',
  'fort worth',
];

const set = (xs: string[]) => new Set(xs);
const T1_IN = set(IN_TIER1);
const T2_IN = set(IN_TIER2);
const T1_US = set(US_TIER1);

export function cityTier(country: string, city: string): 1 | 2 | 3 | null {
  const c = country.trim().toUpperCase();
  let k = key(city);
  if (c === 'IN') {
    k = IN_ALIASES[k] ?? k;
    if (T1_IN.has(k)) return 1;
    if (T2_IN.has(k)) return 2;
    return 3;
  }
  if (c === 'US') return T1_US.has(k) ? 1 : 2;
  return null;
}

const US_TZ: Record<string, string> = {
  AL: 'America/Chicago',
  AK: 'America/Anchorage',
  AZ: 'America/Phoenix',
  AR: 'America/Chicago',
  CA: 'America/Los_Angeles',
  CO: 'America/Denver',
  CT: 'America/New_York',
  DE: 'America/New_York',
  DC: 'America/New_York',
  FL: 'America/New_York',
  GA: 'America/New_York',
  HI: 'Pacific/Honolulu',
  ID: 'America/Boise',
  IL: 'America/Chicago',
  IN: 'America/Indiana/Indianapolis',
  IA: 'America/Chicago',
  KS: 'America/Chicago',
  KY: 'America/New_York',
  LA: 'America/Chicago',
  ME: 'America/New_York',
  MD: 'America/New_York',
  MA: 'America/New_York',
  MI: 'America/Detroit',
  MN: 'America/Chicago',
  MS: 'America/Chicago',
  MO: 'America/Chicago',
  MT: 'America/Denver',
  NE: 'America/Chicago',
  NV: 'America/Los_Angeles',
  NH: 'America/New_York',
  NJ: 'America/New_York',
  NM: 'America/Denver',
  NY: 'America/New_York',
  NC: 'America/New_York',
  ND: 'America/Chicago',
  OH: 'America/New_York',
  OK: 'America/Chicago',
  OR: 'America/Los_Angeles',
  PA: 'America/New_York',
  RI: 'America/New_York',
  SC: 'America/New_York',
  SD: 'America/Chicago',
  TN: 'America/Chicago',
  TX: 'America/Chicago',
  UT: 'America/Denver',
  VT: 'America/New_York',
  VA: 'America/New_York',
  WA: 'America/Los_Angeles',
  WV: 'America/New_York',
  WI: 'America/Chicago',
  WY: 'America/Denver',
};

const US_STATE_NAMES: Record<string, string> = {
  alabama: 'AL',
  alaska: 'AK',
  arizona: 'AZ',
  arkansas: 'AR',
  california: 'CA',
  colorado: 'CO',
  connecticut: 'CT',
  delaware: 'DE',
  'district of columbia': 'DC',
  florida: 'FL',
  georgia: 'GA',
  hawaii: 'HI',
  idaho: 'ID',
  illinois: 'IL',
  indiana: 'IN',
  iowa: 'IA',
  kansas: 'KS',
  kentucky: 'KY',
  louisiana: 'LA',
  maine: 'ME',
  maryland: 'MD',
  massachusetts: 'MA',
  michigan: 'MI',
  minnesota: 'MN',
  mississippi: 'MS',
  missouri: 'MO',
  montana: 'MT',
  nebraska: 'NE',
  nevada: 'NV',
  'new hampshire': 'NH',
  'new jersey': 'NJ',
  'new mexico': 'NM',
  'new york': 'NY',
  'north carolina': 'NC',
  'north dakota': 'ND',
  ohio: 'OH',
  oklahoma: 'OK',
  oregon: 'OR',
  pennsylvania: 'PA',
  'rhode island': 'RI',
  'south carolina': 'SC',
  'south dakota': 'SD',
  tennessee: 'TN',
  texas: 'TX',
  utah: 'UT',
  vermont: 'VT',
  virginia: 'VA',
  washington: 'WA',
  'west virginia': 'WV',
  wisconsin: 'WI',
  wyoming: 'WY',
};

export function timezoneFor(country: string, region: string | null): string | null {
  switch (country.trim().toUpperCase()) {
    case 'IN':
      return 'Asia/Kolkata';
    case 'GB':
      return 'Europe/London';
    case 'SG':
      return 'Asia/Singapore';
    case 'AE':
      return 'Asia/Dubai';
    case 'US': {
      if (!region) return null;
      const r = region.trim();
      const code = r.length === 2 ? r.toUpperCase() : US_STATE_NAMES[key(r)];
      return (code && US_TZ[code]) || null;
    }
    default:
      return null;
  }
}

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export function needsReResolve(loc: CampaignLocation, now: Date): boolean {
  if (!loc.center || !loc.resolvedAt) return true;
  const t = Date.parse(loc.resolvedAt);
  if (Number.isNaN(t)) return true;
  return now.getTime() - t > THIRTY_DAYS_MS;
}
