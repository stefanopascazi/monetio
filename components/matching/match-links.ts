/** "Da abbinare" opened on a matched bank operation, to add expected movements to it (#146). */
export const extendHref = (accountId: string, ref: string) => `/da-abbinare?conto=${encodeURIComponent(accountId)}&operazione=${encodeURIComponent(ref)}`;
