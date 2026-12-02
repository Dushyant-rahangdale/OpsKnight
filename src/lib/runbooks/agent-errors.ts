// ---------------------------------------------------------------------------
// Agent API transport errors (classified by class name, never by message wording)
// ---------------------------------------------------------------------------

/** The agent request could not be authenticated: answered 401 with a generic message. */
export class RunbookAgentAuthenticationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunbookAgentAuthenticationError';
  }
}

/** The agent request is malformed: answered 400 with this message. */
export class RunbookAgentRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RunbookAgentRequestError';
  }
}
