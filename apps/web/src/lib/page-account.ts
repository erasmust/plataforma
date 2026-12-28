/**
 * Header in which a page names the account it was drawn for. It never says who
 * is asking, which is up to the session: the server only compares both, so a
 * page left open cannot act for whoever signed in after it.
 */
export const PAGE_ACCOUNT_HEADER = "x-page-account";

/** Status of a write whose page was drawn for another account, or names none. */
export const OTHER_ACCOUNT_STATUS = 412;
