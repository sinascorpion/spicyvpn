const os = require('node:os');

function isProxyTestable(profile) {
  return !['ikev2','openconnect','firefox','openvpn','dns'].includes(profile.engine) &&
    !(profile.requiresCredentials && !profile.data?.username);
}

async function testProfiles(profiles, { createTester, resolveProfile, settings, onResult, stopped = () => false, concurrency }) {
  const pending = profiles.filter(isProxyTestable);
  const count = Math.min(pending.length, concurrency ?? 4, Math.max(2, os.availableParallelism()));
  const probeSettings = {
    ...settings, mode:'proxy', systemProxy:false, countries:[], processes:[],
    warpMode:'off', torMode:'off', psiphonMode:'off'
  };
  await Promise.all(Array.from({length:count}, async () => {
    const tester = createTester();
    try {
      while (pending.length && !stopped()) {
        const profile = pending.shift();
        let latency = -1;
        try {
          const result = await tester.connect(resolveProfile(profile), probeSettings, {
            skipSystemProxy:true, latencyTest:true
          });
          latency = result.latency;
        } catch { /* An actual failed request is marked as a timeout. */ }
        finally {
          try { onResult(profile, latency); }
          finally { await tester.disconnect().catch(() => {}); }
        }
      }
    } finally { await tester.close(); }
  }));
}
module.exports = { testProfiles, isProxyTestable };
