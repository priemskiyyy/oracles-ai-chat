// Ends an if-chain over a union. A variant without a branch fails to compile,
// and a value the types didn't foresee fails loudly at run time.
export const assertUnreachable = (value: never): never => {
  throw new Error(`Unhandled variant: ${JSON.stringify(value)}`);
};
