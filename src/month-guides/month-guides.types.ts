/** Where a line comes from. Shown under it, and opened with a tap. */
export type GuideSource = { label: string; url: string };

/** `veg`: a dish without meat or fish. */
export type GuideLine = { title: string; text: string; source: GuideSource; veg?: boolean };

export const transportModes = ['Train', 'Metro', 'Bus', 'Shared taxi', 'Taxi', 'Ride app', 'Tuk-tuk', 'Motorbike', 'Car', 'Ferry', 'Boat', 'Bicycle', 'Walking', 'Flight'] as const;
export type TransportMode = (typeof transportModes)[number];

/** `when`: how often or how late it runs, when the source says. */
export type GuideWay = { mode: TransportMode; title: string; text: string; when: string; source: GuideSource };

export const easeLevels = ['Easy', 'Some planning', 'Hard'] as const;
export type Ease = (typeof easeLevels)[number];

export type GuideFestival = { title: string; when: string; text: string; source: GuideSource };

export const pointKinds = ['see', 'do', 'eat'] as const;
export type GuidePoint = { name: string; kind: (typeof pointKinds)[number]; lat: number; lng: number };

/** `growth`: percent more (or fewer) reads of its Wikipedia article in the last four weeks than in the four before. `views`: those of the last four weeks. */
export type GuideTrend = { name: string; kind: GuidePoint['kind']; growth: number; views: number; lat: number | null; lng: number | null; url: string };

/** Twelve months, January first. Rain in mm a day, temperatures in °C. */
export type Climate = { rain: number[]; high: number[]; low: number[] };

export type GuideData = {
  summary: string;
  climate: Climate;
  why: GuideLine[];
  know: GuideLine[];
  ease: { level: Ease; text: string; source: GuideSource } | null;
  arriving: GuideWay[];
  around: GuideWay[];
  festivals: GuideFestival[];
  food: GuideLine[];
  scams: GuideLine[];
  safety: GuideLine[];
  points: GuidePoint[];
  trending: GuideTrend[];
  sources: GuideSource[];
};

/** `writing`: chosen, its text still to come. `review`: too thin to show unasked. */
export type GuideStatus = 'writing' | 'live' | 'review' | 'hidden';

export type MonthGuide = {
  id: string;
  /** YYYY-MM. */
  month: string;
  land: string;
  place: string;
  lat: number;
  lng: number;
  /** Best first. */
  position: number;
  status: GuideStatus;
  /** Why it was chosen, in a few words. */
  reason: string;
  high: number;
  rain: number;
  growth: number | null;
  /** Which versions of the sources it was written from. */
  fingerprint: string;
  data: GuideData | null;
  chosenAt: string;
  writtenAt: string | null;
};
