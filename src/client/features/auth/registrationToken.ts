/**
 * The Google access token of an account that signed in but is not registered yet.
 * First-Time Setup sends it with `createUser`, where the server reads the identity from Google
 * instead of trusting what the browser claims. Memory only: it is never written to storage or to
 * history state, so a reload sends the account back to sign-in for a fresh token.
 */
let registrationToken: string | null = null;

export const holdRegistrationToken = (token: string) => {
  registrationToken = token;
};
export const heldRegistrationToken = () => registrationToken;
export const clearRegistrationToken = () => {
  registrationToken = null;
};
