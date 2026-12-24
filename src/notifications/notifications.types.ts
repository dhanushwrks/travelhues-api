/** Apps show an icon for each; one they do not know gets the bell. */
export type NotificationKind =
  | 'trip_people'
  | 'trip_change'
  | 'trip_reminder'
  | 'trip_review'
  | 'booking_found'
  | 'reel'
  | 'order'
  | 'order_message'
  | 'order_reminder'
  | 'sale'
  | 'review'
  | 'account';

/** One line in someone's inbox. */
export type Notification = {
  id: string;
  userId: string;
  kind: NotificationKind;
  /** What it is about, e.g. `trip:<id>`. Opening that marks it read. */
  topic: string;
  /** A reminder is said once: its rule, what it is about and the date. Empty: may be said again. */
  onceKey: string;
  /** Who did it, when a person did. */
  actorId: string | null;
  title: string;
  body: string;
  /** The page in the app it opens. */
  go: string;
  /** How many things are in it: changes by one person are one line until it is read. */
  count: number;
  readAt: string | null;
  createdAt: string;
  updatedAt: string;
};
