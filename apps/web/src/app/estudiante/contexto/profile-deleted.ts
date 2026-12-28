/**
 * Whether the profile was deleted in this page. It lives in memory, so an
 * address or a reload cannot claim a deletion that did not happen.
 */
let deleted = false;

export const profileDeleted = {
  mark: () => {
    deleted = true;
  },
  read: () => deleted,
  clear: () => {
    deleted = false;
  },
};
