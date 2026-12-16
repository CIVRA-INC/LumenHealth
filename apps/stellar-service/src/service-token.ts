const MIN_LENGTH = 32;
const DEV_DEFAULT = "dev-internal-token";

/** Refuses a default or short internal token in production. Never echoes the value. */
export function assertProductionToken(token: string, nodeEnv: string | undefined): void {
  if (nodeEnv !== "production") return;
  if (token === DEV_DEFAULT || token.length < MIN_LENGTH) {
    throw new Error(
      `[stellar-service] INTERNAL_SERVICE_TOKEN must be a non-default value of at least ${MIN_LENGTH} characters in production`,
    );
  }
}
