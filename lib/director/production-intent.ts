/** Intent recognition never authorizes a mutation or interprets a model answer. */
export function directorConversationEntry(text:string):{text:string;actor:"human"|"agent";source:"artist"|"agent"} {
  const explicit=/^As the simulated filmmaker,\s+([\s\S]+)$/i.exec(text.trim());
  return {text:explicit?.[1].trim() ?? text.trim(),actor:explicit ? "agent" : "human",source:explicit ? "agent" : "artist"};
}

export function directorProductionRequest(text: string): boolean {
  const action = "(?:create|invent|write|develop|generate|render|draw|revise|rewrite|adopt|start|make|propose|suggest)";
  return new RegExp(`\\b(?:can|could|would|will)\\s+you\\s+(?:please\\s+)?${action}\\b`, "i").test(text)
    || new RegExp(`^\\s*(?:please\\s+)?${action}\\b`, "i").test(text)
    || new RegExp(`\\b(?:I\\s+(?:want|need)|let['’]?s)\\s+(?:you\\s+)?(?:to\\s+)?${action}\\b`, "i").test(text);
}
