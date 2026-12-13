/**
 * THE SERVER-WRITTEN OPENING OF A REPLY, APART FROM THE MODEL'S WORDS (V1 closeout, claims; review HIGH-4). A reply's server
 * parts (the operational paragraph, the claims check's statement of what it removed) are recorded on the message as
 * `operationalLead` with `writer: "server"`, word for word as the opening of its text. The conversation renders that
 * opening from the field, set apart and labelled as the Studio's, and the rest as the model's reply; model text never
 * becomes the lead, and model words in the statement's own form are removed before delivery (`FORGED_STATUS`, fact-claims).
 * A message whose recorded lead is not its opening (an older row, the header chat's transcript) is shown whole, as before.
 * Pure; imports nothing.
 */
export interface DirectorServerLeadParts {
  /** The server-written opening, or null when the message records none (or it is not the text's opening). */
  readonly lead: string | null;
  /** The rest of the text: the model's reply, or the whole text when there is no lead. */
  readonly rest: string;
}
export function directorServerLeadParts(message: { readonly text: string; readonly conversation?: { readonly operationalLead?: { readonly text?: string; readonly writer?: string } } | null }): DirectorServerLeadParts {
  const lead = message.conversation?.operationalLead;
  if (!lead?.text || lead.writer !== "server" || !message.text.startsWith(lead.text)) return { lead: null, rest: message.text };
  return { lead: lead.text, rest: message.text.slice(lead.text.length).trim() };
}
