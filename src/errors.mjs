/** An error whose message is safe and useful to show to the person. */
export class SpeakerError extends Error {
  constructor(message, { status } = {}) {
    super(message);
    this.status = status;
  }
}
