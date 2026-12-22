// Monthly ledger periods follow UTC. January is month zero.
export function periodIndex(iso) {
  return new Date(iso).getUTCMonth();
}
