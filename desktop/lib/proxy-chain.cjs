function resolveChain(profile, profiles) {
  if (!profile.chainIds) return profile;
  const hops = profile.chainIds.map(id => profiles.find(item => item.id === id));
  if (hops.length < 2 || hops.length > 32 || new Set(profile.chainIds).size !== hops.length ||
      hops.some(hop => !hop || hop.chainIds || hop.transport || hop.requiresCredentials || hop.engine !== profile.engine) ||
      !['mihomo', 'xray'].includes(profile.engine)) {
    throw new Error('Proxy chain needs 2 to 32 compatible profiles from the same engine.');
  }
  return { ...profile, data: hops.at(-1).data, chainHops: hops,
    editLock: profile.editLock || hops.find(hop => hop.editLock)?.editLock };
}

function wireChain(outbounds, attach) {
  return outbounds.toReversed().map((outbound, index, ordered) =>
    attach(structuredClone(outbound), index === 0 ? 'selected' : `chain-${index}`,
      index + 1 < ordered.length ? `chain-${index + 1}` : undefined));
}

module.exports = { resolveChain, wireChain };
