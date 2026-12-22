// Sent as the last character when the AI stopped half-way. Aborting the stream instead is not reliable:
// a host may close it cleanly, and the student would take half an answer for a whole one.
export const CUT_MARK = '\u0000'
