import type { Application } from './controls.types.js';

let held = new Set<string>();

/** Kept by `ControlsService`, so everything that lists public content can ask without depending on it. */
export const setHeld = (applications: Record<string, Application>) => {
  held = new Set(Object.keys(applications).filter((id) => applications[id].status !== 'approved'));
};

let privateTrips = new Set<string>();

export const setPrivateTrips = (slugs: string[]) => {
  privateTrips = new Set(slugs);
};

/** Made while its owner was only a traveller. It stays theirs alone after they become a creator. */
export const isPrivateTrip = (slug: string) => privateTrips.has(slug);

/** A creator an admin has not approved. They can sign in and prepare, but travellers see nothing of theirs. */
export const isHeld = (userId: string | null | undefined) => !!userId && held.has(userId);
