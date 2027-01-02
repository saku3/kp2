// How the terminals share the height: a flex-grow for each, 1 unless a divider was dragged. They
// always add up to the number of terminals. With less than 1 in all, CSS would leave space empty.
export type Shares = ReadonlyMap<string, number>;

/** No terminal is dragged smaller than this share of the two that a divider is between. */
const MIN_SHARE = 0.15;

export const shareOf = (shares: Shares, name: string) => shares.get(name) ?? 1;

/** After a drag of the divider between two terminals to `ratio` (0..1) of the height they have together. */
export function dragShares(shares: Shares, above: string, below: string, ratio: number): Shares {
  const both = shareOf(shares, above) + shareOf(shares, below);
  const r = Math.min(1 - MIN_SHARE, Math.max(MIN_SHARE, ratio));
  return new Map(shares).set(above, both * r).set(below, both * (1 - r));
}

/** After one terminal was closed: the others, `rest`, fill its place and keep their proportions. */
export function closeShare(shares: Shares, rest: readonly string[]): Shares {
  const total = rest.reduce((sum, name) => sum + shareOf(shares, name), 0);
  return new Map(rest.map((name) => [name, (shareOf(shares, name) * rest.length) / total]));
}
