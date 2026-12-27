-- Deleting a story takes its spots and its itineraries with it, but the spots
-- went first and the days still pointed at them, so the whole delete failed.
-- The rule is now checked at the end of the transaction. A spot that a day
-- still uses can still not be deleted on its own.
alter table public.itinerary_blocks
  alter constraint itinerary_blocks_story_slug_spot_id_fkey
  deferrable initially deferred;
