function cleanupCustom(profiles, action) {
  if (!['all', 'duplicates', 'failed'].includes(action)) throw new Error('Invalid cleanup action.');
  const seen = new Set();
  return profiles.filter(profile => {
    if (profile.manualFavorite) return true;
    if (action === 'all') return false;
    if (action === 'failed') return !(profile.latency < 0);
    // Keep copies in separate subscription sources or user folders.
    const key = JSON.stringify([profile.subscriptionId || '', profile.folderId || '', profile.chainIds || profile.original]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
module.exports = { cleanupCustom };
