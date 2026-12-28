import type { ExplorerRow } from "./explorer";
import type { SavedItem } from "./saved-board";

/** What a button needs to save a destination, take it out and bring it back. */
export const savedItemOf = (row: ExplorerRow): SavedItem => ({
  id: row.id,
  name: row.name,
  interestId: row.interestId,
  // Undoing a removal brings back what was saved, not the offer on screen.
  offerId: row.inStudy ? row.savedOfferId : row.offerId,
  priority: row.priority,
  notes: row.notes,
});
