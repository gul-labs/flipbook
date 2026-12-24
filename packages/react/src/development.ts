/** Typed here, which keeps the package free of @types/node. */
declare const process: { env: { NODE_ENV?: string } };

/**
 * OPT-IN dev detection: this asks for an EXPLICIT dev/test NODE_ENV rather than
 * "not production", because a plain-ESM production page must never see a warning.
 *
 * `process.env.NODE_ENV` has to stand here as it is: bundlers replace exactly
 * that. Where none did, a browser has no `process` and this throws. A `typeof`
 * check instead would be false in a bundle, where only the literal is left.
 */
export const isDevelopment = (): boolean => {
  try {
    const nodeEnv = process.env.NODE_ENV;
    return nodeEnv === 'development' || nodeEnv === 'test';
  } catch {
    return false;
  }
};
